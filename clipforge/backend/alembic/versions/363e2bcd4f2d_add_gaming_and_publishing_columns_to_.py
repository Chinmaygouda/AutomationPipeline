"""add_gaming_and_publishing_columns_to_live_stream_jobs

Revision ID: 363e2bcd4f2d
Revises: 0e5c1875af6a
Create Date: 2026-11-19 17:01:00.598014

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '363e2bcd4f2d'
down_revision: Union[str, None] = '0e5c1875af6a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('live_stream_jobs', sa.Column('reframe_mode', sa.String(50), nullable=False, server_default='blur'))
    op.add_column('live_stream_jobs', sa.Column('gaming_layout', sa.Text(), nullable=True))
    op.add_column('live_stream_jobs', sa.Column('auto_publish', sa.Boolean(), nullable=False, server_default='false'))
    op.add_column('live_stream_jobs', sa.Column('custom_hashtags', sa.Text(), nullable=True))
    op.add_column('live_stream_jobs', sa.Column('publish_privacy', sa.String(50), nullable=False, server_default='public'))


def downgrade() -> None:
    op.drop_column('live_stream_jobs', 'publish_privacy')
    op.drop_column('live_stream_jobs', 'custom_hashtags')
    op.drop_column('live_stream_jobs', 'auto_publish')
    op.drop_column('live_stream_jobs', 'gaming_layout')
    op.drop_column('live_stream_jobs', 'reframe_mode')
