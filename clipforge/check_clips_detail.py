import sqlite3

conn = sqlite3.connect('clipforge.db')
conn.row_factory = sqlite3.Row
cursor = conn.cursor()

cursor.execute('''
    SELECT id, title, video_id, output_path, thumbnail_path, publish_status, score, created_at
    FROM clips 
    ORDER BY created_at DESC
''')

for row in cursor.fetchall():
    print(f"ID: {row['id']}")
    print(f"  Title: {row['title']}")
    print(f"  Video ID: {row['video_id']}")
    print(f"  Output Path: {row['output_path']}")
    print(f"  Thumbnail Path: {row['thumbnail_path']}")
    print(f"  Status: {row['publish_status']}")
    print(f"  Score: {row['score']}")
    print(f"  Created: {row['created_at']}")
    print()

conn.close()
