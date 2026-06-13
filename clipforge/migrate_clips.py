import sqlite3
conn = sqlite3.connect('/app/clipforge.db')
cursor = conn.cursor()

columns_to_add = [
    ("privacy", "VARCHAR(50) DEFAULT 'public'"),
    ("made_for_kids", "BOOLEAN DEFAULT 0"),
    ("age_restricted", "BOOLEAN DEFAULT 0"),
    ("tags", "TEXT"),
    ("category", "VARCHAR(100) DEFAULT '22'"),
    ("license", "VARCHAR(100) DEFAULT 'youtube'"),
]

for col, dtype in columns_to_add:
    try:
        cursor.execute(f"ALTER TABLE clips ADD COLUMN {col} {dtype}")
        print(f"Added column: {col}")
    except Exception as e:
        print(f"Column {col} already exists: {e}")

conn.commit()
conn.close()
print("Migration complete.")
