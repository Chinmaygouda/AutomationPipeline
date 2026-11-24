"""fk_cascade_videos_clips_jobs

Revision ID: f2c3d4e5a6b7
Revises: e6b08e7ccc8c
Create Date: 2026-11-22 06:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f2c3d4e5a6b7'
down_revision: Union[str, None] = 'e6b08e7ccc8c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Pre-migration orphan cleanup to prevent foreign key constraint violations
    op.execute("DELETE FROM clips WHERE video_id NOT IN (SELECT id FROM videos);")
    op.execute("DELETE FROM jobs WHERE video_id IS NOT NULL AND video_id NOT IN (SELECT id FROM videos);")

    # 2. Add foreign key constraints with ON DELETE CASCADE
    op.create_foreign_key(
        'fk_clips_video_id_videos',
        'clips',
        'videos',
        ['video_id'],
        ['id'],
        ondelete='CASCADE'
    )
    op.create_foreign_key(
        'fk_jobs_video_id_videos',
        'jobs',
        'videos',
        ['video_id'],
        ['id'],
        ondelete='CASCADE'
    )


def downgrade() -> None:
    # Drop foreign key constraints
    op.drop_constraint('fk_jobs_video_id_videos', 'jobs', type_='foreignkey')
    op.drop_constraint('fk_clips_video_id_videos', 'clips', type_='foreignkey')
