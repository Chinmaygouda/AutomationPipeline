"""Direct SQLite query to diagnose clip database status"""
import sqlite3
from pathlib import Path

db_path = Path("clipforge.db")
if not db_path.exists():
    print(f"❌ Database not found at {db_path.absolute()}")
    exit(1)

conn = sqlite3.connect(db_path)
conn.row_factory = sqlite3.Row
cursor = conn.cursor()

# Check if clips table exists
cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='clips'")
if not cursor.fetchone():
    print("❌ 'clips' table does not exist in database")
    exit(1)

# Count clips
cursor.execute("SELECT COUNT(*) as cnt FROM clips")
count = cursor.fetchone()["cnt"]
print(f"📊 Total clips in database: {count}")

if count == 0:
    print("⚠️  No clips in database! This explains why the UI is empty.")
    print("\nChecking if there are any other tables...")
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
    tables = cursor.fetchall()
    for table in tables:
        cursor.execute(f"SELECT COUNT(*) as cnt FROM {table[0]}")
        cnt = cursor.fetchone()["cnt"]
        print(f"   {table[0]}: {cnt} rows")
else:
    print(f"✅ Clips found in database\n")
    cursor.execute("""
        SELECT id, title, publish_status, output_path, created_at 
        FROM clips 
        ORDER BY created_at DESC 
        LIMIT 10
    """)
    for row in cursor.fetchall():
        print(f"   {row['id'][:8]}... | {row['title'][:40]:40} | {row['publish_status']:10} | Output: {row['output_path'] is not None}")

conn.close()
