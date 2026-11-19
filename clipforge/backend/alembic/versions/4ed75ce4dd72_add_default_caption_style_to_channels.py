"""add_default_caption_style_to_channels

Revision ID: 4ed75ce4dd72
Revises: 363e2bcd4f2d
Create Date: 2026-11-19 17:22:01.447327

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '4ed75ce4dd72'
down_revision: Union[str, None] = '363e2bcd4f2d'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('channels', sa.Column('default_caption_style', sa.String(50), nullable=True, server_default='hormozi'))


def downgrade() -> None:
    op.drop_column('channels', 'default_caption_style')
