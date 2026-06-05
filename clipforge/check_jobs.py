import sqlite3
import sys

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

conn = sqlite3.connect('clipforge.db')
cur = conn.cursor()

print('=== ALL JOBS ===')
rows = cur.execute(
    "SELECT id, status, current_step, source_title, progress, source_url, updated_at FROM jobs ORDER BY created_at DESC LIMIT 10"
).fetchall()
for r in rows:
    print(r)

conn.close()
