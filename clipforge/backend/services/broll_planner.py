import json
import hashlib
import uuid
import asyncio
from datetime import datetime, timezone
from sqlalchemy.future import select
from sqlalchemy.ext.asyncio import AsyncSession
from backend.models.models import VisualAsset, ClipVisualPlan, ArtifactType
from backend.models.broll import (
    VisualOpportunity, 
    VisualAssetRef, 
    BrollPlacement, 
    BrollPlan,
    DisplayMode
)
from backend.services.artifact_manager import artifact_manager
from backend.services.contextual_visual_analyzer import ContextualVisualAnalyzer
from backend.core.storage import storage_service

class BrollPlanner:
    """
    Plans contextual B-roll placement based on transcript and visual assets.
    """
    
    @staticmethod
    def hash_plan(plan: BrollPlan) -> str:
        s = plan.model_dump_json()
        return hashlib.sha256(s.encode()).hexdigest()

    @staticmethod
    async def match_assets(db: AsyncSession, opportunities: list[VisualOpportunity], clip_id: str) -> list[BrollPlacement]:
        """
        Matches opportunities to available VisualAssets or generates a mock.
        Returns a list of placements.
        """
        placements = []
        for opp in opportunities:
            # First, check for an existing VisualAsset that matches the concept
            # We'll just do a very basic ILIKE search here
            res = await db.execute(
                select(VisualAsset).where(
                    VisualAsset.is_enabled == True,
                    VisualAsset.keyword.ilike(f"%{opp.concept.split(',')[0].strip()}%")
                ).limit(1)
            )
            asset = res.scalar_one_or_none()
            
            if not asset:
                # Mock generation of an asset
                asset = await BrollPlanner._mock_generate_asset(db, opp.concept, opp.preferred_visual_type, clip_id)
            
            if asset:
                placement = BrollPlacement(
                    asset_id=asset.id,
                    opportunity_id=opp.id,
                    start_time=opp.start_time,
                    end_time=opp.end_time,
                    display_mode=DisplayMode.FULL_CUTAWAY if opp.preferred_visual_type == "video" else DisplayMode.PIP_BOTTOM,
                    scale_mode="crop",
                    fade_duration=0.5, # Smooth half-second fade
                    confidence=opp.confidence
                )
                # If PIP, give it dimensions (e.g. 500x500 at bottom center)
                if placement.display_mode == DisplayMode.PIP_BOTTOM:
                    placement.w = 600
                    placement.h = 600
                    placement.x = 240 # (1080 - 600) / 2
                    placement.y = 1000 # Put it towards the bottom
                    
                placements.append(placement)
                
        return placements

    @staticmethod
    async def _mock_generate_asset(db: AsyncSession, concept: str, visual_type: str, clip_id: str) -> VisualAsset:
        """
        Mocks the generation of an AI asset (image or video) and registers it with artifact_manager.
        Must clearly mark it as mock/generated_placeholder.
        """
        import tempfile
        import os
        from backend.core.config import settings
        
        # Create a dummy file (1x1 red pixel or simple ffmpeg generated video)
        fd, temp_path = tempfile.mkstemp(suffix=".mp4" if visual_type == "video" else ".png")
        os.close(fd)
        
        try:
            if visual_type == "video":
                # Create a 2s dummy video with text using ffmpeg
                cmd = [
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", f"color=c=gray:s=1080x1920:d=2",
                    "-vf", f"drawtext=text='Mock AI Video\\nConcept\\: {concept}':fontcolor=white:fontsize=48:x=(w-text_w)/2:y=(h-text_h)/2",
                    "-c:v", "libx264", temp_path
                ]
            else:
                # Create a dummy image
                cmd = [
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", f"color=c=gray:s=1080x1080:d=1",
                    "-vf", f"drawtext=text='Mock AI Image\\nConcept\\: {concept}':fontcolor=white:fontsize=48:x=(w-text_w)/2:y=(h-text_h)/2",
                    "-vframes", "1", temp_path
                ]
            
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
            )
            await proc.communicate()
            
            # Register it via managed_upload to ensure tracking and physical persistence
            asset_id = str(uuid.uuid4())
            storage_key = f"mock_assets/{asset_id}.{'mp4' if visual_type == 'video' else 'png'}"
            
            async with artifact_manager.managed_upload(
                db=db,
                owner_type="clip", # We attach the mock generation loosely to the clip requesting it for tracking
                owner_id=clip_id,
                artifact_type=ArtifactType.BROLL_ASSET,
                storage_key=storage_key,
                retention_policy="persistent", # Keep visual assets persistently
                processing_version="mock_1.0"
            ) as upload_path:
                import shutil
                shutil.copy2(temp_path, upload_path)
            
            # Create VisualAsset DB record
            record = await artifact_manager.get_artifact(db, storage_key)
            new_asset = VisualAsset(
                id=asset_id,
                artifact_id=record.id,
                asset_type="generated_visual",
                keyword=concept.split(",")[0].strip()
            )
            db.add(new_asset)
            await db.commit()
            await db.refresh(new_asset)
            return new_asset
            
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @staticmethod
    async def create_plan(db: AsyncSession, clip_id: str, transcript: list[dict], clip_start_time: float, clip_end_time: float) -> BrollPlan:
        """
        Creates and stores a BrollPlan in the database.
        """
        opportunities = ContextualVisualAnalyzer.extract_opportunities(transcript, clip_start_time, clip_end_time)
        placements = await BrollPlanner.match_assets(db, opportunities, clip_id)
        
        plan = BrollPlan(
            clip_id=clip_id,
            placements=placements,
            generated_timestamp=datetime.now(timezone.utc).timestamp()
        )
        plan.plan_hash = BrollPlanner.hash_plan(plan)
        
        # Save to DB
        db_plan = ClipVisualPlan(
            clip_id=clip_id,
            plan_json=plan.model_dump_json(),
            plan_hash=plan.plan_hash
        )
        
        # Upsert
        existing = await db.execute(select(ClipVisualPlan).where(ClipVisualPlan.clip_id == clip_id))
        existing_plan = existing.scalar_one_or_none()
        if existing_plan:
            existing_plan.plan_json = db_plan.plan_json
            existing_plan.plan_hash = db_plan.plan_hash
        else:
            db.add(db_plan)
        
        await db.commit()
        return plan
