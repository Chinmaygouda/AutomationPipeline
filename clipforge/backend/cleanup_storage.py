import os
import shutil
import sqlite3
from pathlib import Path

# Paths
BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "clipforge.db"
OUTPUTS_DIR = BASE_DIR / "outputs"
UPLOADS_DIR = BASE_DIR / "uploads"

def cleanup():
    print("=== ClipForge Storage Cleanup ===")
    
    # Connect to db to get list of active/processing jobs
    if not DB_PATH.exists():
        print(f"Database not found at {DB_PATH}")
        return
        
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    # Get active video_ids (status is not 'done' or 'failed')
    cursor.execute("SELECT video_id FROM jobs WHERE status NOT IN ('done', 'failed')")
    active_video_ids = {row[0] for row in cursor.fetchall() if row[0]}
    
    # Get all video_ids that are 'done'
    cursor.execute("SELECT video_id FROM jobs WHERE status = 'done'")
    done_video_ids = {row[0] for row in cursor.fetchall() if row[0]}
    
    conn.close()
    
    print(f"Found {len(active_video_ids)} active jobs and {len(done_video_ids)} completed jobs.")
    
    reclaimed_bytes = 0
    
    # 1. Clean outputs/ folder
    if OUTPUTS_DIR.exists():
        for video_dir in OUTPUTS_DIR.iterdir():
            if not video_dir.is_dir():
                continue
                
            # If the video ID is actively being processed, do not touch it
            if video_dir.name in active_video_ids:
                print(f"Skipping active job directory: {video_dir.name}")
                continue
                
            # Iterate through clip folders
            for clip_dir in video_dir.iterdir():
                if not clip_dir.is_dir():
                    continue
                    
                final_mp4 = clip_dir / "final.mp4"
                raw_mp4 = clip_dir / "raw.mp4"
                vertical_mp4 = clip_dir / "vertical.mp4"
                
                # If final.mp4 exists, raw.mp4 and vertical.mp4 are redundant
                if final_mp4.exists():
                    if raw_mp4.exists():
                        size = raw_mp4.stat().st_size
                        raw_mp4.unlink()
                        reclaimed_bytes += size
                        print(f"Deleted redundant raw clip: {raw_mp4.relative_to(BASE_DIR)} ({size / (1024*1024):.2f} MB)")
                        
                    if vertical_mp4.exists():
                        size = vertical_mp4.stat().st_size
                        vertical_mp4.unlink()
                        reclaimed_bytes += size
                        print(f"Deleted redundant vertical clip: {vertical_mp4.relative_to(BASE_DIR)} ({size / (1024*1024):.2f} MB)")
                        
    # 2. Clean uploads/ folder
    # We delete downloaded source videos for jobs that are 'done' or 'failed' (completed)
    if UPLOADS_DIR.exists():
        for upload_dir in UPLOADS_DIR.iterdir():
            if not upload_dir.is_dir():
                continue
                
            if upload_dir.name in active_video_ids:
                print(f"Skipping active upload directory: {upload_dir.name}")
                continue
                
            # If the job is done or failed (completed), we can delete the whole upload folder
            # as it contains the original full-length video which is no longer needed
            print(f"Removing completed upload folder: {upload_dir.relative_to(BASE_DIR)}")
            
            # Calculate size
            folder_size = 0
            for root, dirs, files in os.walk(upload_dir):
                for f in files:
                    fp = os.path.join(root, f)
                    if os.path.exists(fp):
                        folder_size += os.path.getsize(fp)
            
            try:
                shutil.rmtree(upload_dir)
                reclaimed_bytes += folder_size
                print(f"Deleted source video folder: {upload_dir.name} ({folder_size / (1024*1024):.2f} MB)")
            except Exception as e:
                print(f"Failed to delete {upload_dir.name}: {e}")
                
    print(f"\nStorage cleanup complete! Reclaimed: {reclaimed_bytes / (1024*1024*1024):.2f} GB of disk space.")

if __name__ == "__main__":
    cleanup()
