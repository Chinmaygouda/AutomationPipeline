import sys
from pathlib import Path
sys.path.insert(0, 'clipforge')
sys.path.insert(0, '.')
from backend.models.database import SyncSessionLocal
from backend.models.models import Video, Job, Clip

s = SyncSessionLocal()
job_id = '9b16ebd5-f76e-44d2-ab26-12404cb973e9'
j = s.query(Job).filter_by(id=job_id).first()
print("=== JOB ===")
print("Status:", j.status, "Progress:", j.progress, "Step:", j.current_step)
print("Error:", j.error_message)

v = s.query(Video).filter_by(id=j.video_id).first()
print("\n=== VIDEO ===")
print("ID:", v.id)
print("Title:", v.title)
print("File Path:", v.file_path, "Exists:", Path(v.file_path).exists() if v.file_path else False)
print("Audio Path:", v.audio_path, "Exists:", Path(v.audio_path).exists() if v.audio_path else False)
print("Transcript present:", bool(v.transcript))
if v.transcript:
    print("Transcript segment count:", len(v.transcript.get("segments", [])))
print("Video metadata keys:", list(v.video_metadata.keys()) if v.video_metadata else [])
if v.video_metadata and "scenes" in v.video_metadata:
    print("Scenes count:", len(v.video_metadata["scenes"]))
