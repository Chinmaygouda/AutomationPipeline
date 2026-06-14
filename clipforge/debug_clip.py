"""Debug script to find a missing clip"""
import asyncio
import sys
from pathlib import Path
from sqlalchemy import select
from backend.models.database import AsyncSessionLocal
from backend.models.models import Clip, Video

async def debug_clip(clip_id: str):
    async with AsyncSessionLocal() as db:
        # Check database
        result = await db.execute(select(Clip).where(Clip.id == clip_id))
        clip = result.scalar_one_or_none()
        
        if not clip:
            print(f"❌ Clip '{clip_id}' NOT found in database")
        else:
            print(f"✅ Clip '{clip_id}' found in database")
            print(f"   Video ID: {clip.video_id}")
            print(f"   Title: {clip.title}")
            print(f"   Status: {clip.publish_status}")
            print(f"   Score: {clip.score}")
            print(f"   Created: {clip.created_at}")
            print(f"   Output Path: {clip.output_path}")
            print(f"   Thumbnail Path: {clip.thumbnail_path}")
            
            # Check if files exist
            if clip.output_path:
                exists = Path(clip.output_path).exists()
                print(f"   Output file exists: {'✅' if exists else '❌'} {clip.output_path}")
            
            if clip.thumbnail_path:
                exists = Path(clip.thumbnail_path).exists()
                print(f"   Thumbnail exists: {'✅' if exists else '❌'} {clip.thumbnail_path}")
        
        # Check disk
        outputs_dir = Path("/outputs") if Path("/outputs").exists() else Path("outputs")
        disk_clip = outputs_dir / clip_id
        if disk_clip.exists():
            print(f"✅ Clip directory found on disk: {disk_clip}")
            mp4_file = disk_clip / "clip.mp4"
            thumb_file = disk_clip / "thumbnail.jpg"
            print(f"   MP4 exists: {'✅' if mp4_file.exists() else '❌'} {mp4_file}")
            print(f"   Thumbnail exists: {'✅' if thumb_file.exists() else '❌'} {thumb_file}")
        else:
            print(f"❌ Clip directory NOT found on disk: {disk_clip}")
        
        # List all clips in DB
        print(f"\n📋 All clips in database:")
        all_clips = await db.execute(select(Clip).order_by(Clip.created_at.desc()).limit(10))
        for c in all_clips.scalars().all():
            print(f"   {c.id[:8]}... | {c.title[:40]:40} | {c.publish_status:10} | Score: {c.score}")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python debug_clip.py <clip_id>")
        print("\nExample: python debug_clip.py 05007ed3-d63a-4b91-b7ac-07e9414e0e3d")
        sys.exit(1)
    
    clip_id = sys.argv[1]
    asyncio.run(debug_clip(clip_id))
