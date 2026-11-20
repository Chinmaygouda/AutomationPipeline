"""add_hook_headline_to_clips

Revision ID: e6b08e7ccc8c
Revises: 7962bae8a9c8
Create Date: 2026-11-20 08:24:19.034486

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e6b08e7ccc8c'
down_revision: Union[str, None] = '7962bae8a9c8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('clips', sa.Column('hook_headline', sa.String(length=500), nullable=True))
    op.add_column('clips', sa.Column('hook_style', sa.String(length=50), server_default='white_banner', nullable=True))


def downgrade() -> None:
    op.drop_column('clips', 'hook_style')
    op.drop_column('clips', 'hook_headline')

