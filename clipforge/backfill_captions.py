"""Backfill captions for existing clips in the database"""
import asyncio
import sqlite3
from pathlib import Path

async def backfill_captions():
    """Generate and save captions for all clips that don't have them"""
    from backend.services.captions_manager import get_caption_for_clip
    
    conn = sqlite3.connect('clipforge.db')
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # Get all clips without captions
    cursor.execute("""
        SELECT id, title, description, transcript_segment
        FROM clips 
        WHERE caption IS NULL
        LIMIT 100
    """)
    clips = cursor.fetchall()
    
    print(f"Found {len(clips)} clips without captions")
    
    for clip in clips:
        try:
            print(f"\n⏳ Generating caption for: {clip['title'][:50]}...")
            caption = await get_caption_for_clip(
                title=clip['title'],
                description=clip['description'],
                transcript=clip['transcript_segment'],
            )
            print(f"✅ Caption: {caption}")
            
            # Update database
            cursor.execute("""
                UPDATE clips 
                SET caption = ?
                WHERE id = ?
            """, (caption, clip['id']))
            conn.commit()
            print(f"   Saved to database")
        except Exception as e:
            print(f"❌ Failed to generate caption: {e}")
    
    conn.close()
    print("\n✅ Done!")

if __name__ == "__main__":
    asyncio.run(backfill_captions())
