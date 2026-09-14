import json
import hashlib
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from backend.models.models import SFXAsset, ClipRetention, ClipSFXPlan
from backend.models.sfx import SFXPlacement, SFXPlan

class SFXPlanner:
    def __init__(self, 
                 ducking_target_gain: float = -15.0, 
                 default_gain: float = -10.0,
                 max_concurrent_sfx: int = 2):
        self.ducking_target_gain = ducking_target_gain
        self.default_gain = default_gain
        self.max_concurrent_sfx = max_concurrent_sfx

    async def generate_plan(self, clip_id: str, db: AsyncSession) -> SFXPlan:
        # 1. Fetch Retention Data
        result = await db.execute(select(ClipRetention).where(ClipRetention.clip_id == clip_id))
        retention = result.scalar_one_or_none()
        if not retention:
            raise ValueError(f"Retention data not found for clip {clip_id}")

        risks = json.loads(retention.analysis_json)
        
        # 2. Fetch active SFX Assets
        assets_result = await db.execute(select(SFXAsset).where(SFXAsset.is_enabled == True))
        all_assets = assets_result.scalars().all()

        placements = []
        # Sort risks chronologically
        risks = sorted(risks, key=lambda x: x.get("start_time", 0))

        for risk in risks:
            if "sfx_opportunity" not in risk.get("suggested_intervention_types", []):
                continue

            reason = risk.get("reason", "").lower()
            start = risk.get("start_time", 0)
            end = risk.get("end_time", 0)
            
            # Map risk reason to category
            category = "impact"
            ducking = False
            
            if "silence" in reason or "low_audio" in reason:
                category = "ambience"
            elif "low_visual_motion" in reason or "static" in reason:
                category = "whoosh"
            elif "hook" in reason or "dropoff" in reason:
                category = "impact"
                ducking = True  # Ducking makes impact more pronounced

            # Find matching asset
            matching_assets = [a for a in all_assets if a.category == category]
            if not matching_assets:
                # fallback
                matching_assets = all_assets
                
            if matching_assets:
                # Deterministic selection based on timestamp
                asset_index = int(start * 100) % len(matching_assets)
                selected_asset = matching_assets[asset_index]
                
                # Check concurrency density limits
                concurrent_count = sum(1 for p in placements if max(0, min(end, p.end_time) - max(start, p.start_time)) > 0)
                if concurrent_count < self.max_concurrent_sfx:
                    # Determine duration (clamp to asset duration)
                    p_duration = min(end - start, selected_asset.duration)
                    if p_duration < 0.5:
                        p_duration = selected_asset.duration # minimum duration
                        
                    placement = SFXPlacement(
                        asset_id=selected_asset.id,
                        category=selected_asset.category,
                        start_time=start,
                        end_time=start + p_duration,
                        gain=self.default_gain,
                        ducking_enabled=ducking,
                        ducking_target_gain=self.ducking_target_gain if ducking else 0,
                        confidence=risk.get("risk_score", 1.0),
                        reason=category + " for " + reason
                    )
                    placements.append(placement)

        plan = SFXPlan(
            clip_id=clip_id,
            placements=placements
        )
        
        # 3. Store Plan
        plan_json = plan.model_dump_json()
        plan_hash = hashlib.sha256(plan_json.encode()).hexdigest()
        
        # Check if identical plan exists
        existing_result = await db.execute(select(ClipSFXPlan).where(ClipSFXPlan.clip_id == clip_id))
        existing_plan = existing_result.scalar_one_or_none()
        
        if existing_plan:
            existing_plan.plan_json = plan_json
            existing_plan.plan_hash = plan_hash
        else:
            new_plan = ClipSFXPlan(
                clip_id=clip_id,
                plan_json=plan_json,
                plan_hash=plan_hash
            )
            db.add(new_plan)
        
        await db.commit()
        return plan
