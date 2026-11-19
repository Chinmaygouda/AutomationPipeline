"""add_destination_channel_ids_to_live_stream_jobs

Revision ID: 6305eed1a5c1
Revises: 4ed75ce4dd72
Create Date: 2026-11-19 17:26:43.334982

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '6305eed1a5c1'
down_revision: Union[str, None] = '4ed75ce4dd72'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('live_stream_jobs', sa.Column('destination_channel_ids', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('live_stream_jobs', 'destination_channel_ids')
