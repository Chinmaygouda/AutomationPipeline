"""add_grace_period_and_caption_style_to_clips

Revision ID: 7962bae8a9c8
Revises: 6305eed1a5c1
Create Date: 2026-11-19 17:38:20.821194

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '7962bae8a9c8'
down_revision: Union[str, None] = '6305eed1a5c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('clips', sa.Column('caption_style', sa.String(length=50), server_default='hormozi', nullable=True))
    op.add_column('clips', sa.Column('grace_period_expires_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('publish_targets', sa.Column('grace_period_expires_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('publish_targets', 'grace_period_expires_at')
    op.drop_column('clips', 'grace_period_expires_at')
    op.drop_column('clips', 'caption_style')
