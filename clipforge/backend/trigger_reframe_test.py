from celery import Celery
import uuid
import time
import sqlite3
from datetime import datetime

# Define Celery app connecting to redis inside docker network
app = Celery(
    "clipforge",
    broker="redis://redis:6379/0",
    backend="redis://redis:6379/1"
)

def trigger_job(mode):
    job_id = str(uuid.uuid4())
    print(f"\nTriggering task with mode '{mode}' (job_id: {job_id})")

    db_path = "/app/clipforge.db"
    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()
    now_str = datetime.utcnow().isoformat()
    cursor.execute(
        "INSERT INTO jobs (id, status, progress, current_step, source_url, source_title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (job_id, "PENDING", 0, "Queued", f"rick_{mode}.mp4", f"Rick Astley Test ({mode})", now_str, now_str)
    )
    conn.commit()
    conn.close()

    # Send the task
    res = app.send_task(
        "process_video",
        kwargs={
            "local_path": f"/app/uploads/rick_{mode}.mp4",
            "job_id": job_id,
            "num_clips": 1,
            "caption_style": "dynamic",
            "reframe_mode": mode
        },
        task_id=job_id
    )

    print(f"Task sent! Task ID: {res.id}")

    # Poll status
    while True:
        time.sleep(5)
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        cursor.execute("SELECT status, progress, current_step, error_message FROM jobs WHERE id=?", (job_id,))
        row = cursor.fetchone()
        conn.close()
        if row:
            status, progress, current_step, error_message = row
            print(f"[{mode}] Status: {status} | Progress: {progress}% | Step: {current_step} | Error: {error_message}")
            if status in ["done", "failed"]:
                return job_id, status
        else:
            print("Job row not found yet...")

# Trigger both crop and blur modes
trigger_job("blur")
trigger_job("crop")
