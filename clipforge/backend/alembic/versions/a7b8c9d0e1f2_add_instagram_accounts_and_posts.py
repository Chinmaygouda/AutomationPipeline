"""add_instagram_accounts_and_posts

Revision ID: a7b8c9d0e1f2
Revises: f2c3d4e5a6b7
Create Date: 2026-11-22 15:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7b8c9d0e1f2'
down_revision: Union[str, None] = 'f2c3d4e5a6b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Create instagram_accounts table
    op.create_table(
        'instagram_accounts',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('ig_user_id', sa.String(length=64), nullable=False),
        sa.Column('fb_page_id', sa.String(length=64), nullable=False),
        sa.Column('username', sa.String(length=255), nullable=False),
        sa.Column('account_name', sa.String(length=255), nullable=True),
        sa.Column('profile_picture_url', sa.String(length=1024), nullable=True),
        sa.Column('encrypted_access_token', sa.Text(), nullable=False),
        sa.Column('token_expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('is_test', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index('ix_instagram_accounts_ig_user_id', 'instagram_accounts', ['ig_user_id'], unique=True)
    op.create_index('ix_instagram_accounts_is_active', 'instagram_accounts', ['is_active'])
    op.create_index('ix_instagram_accounts_is_test', 'instagram_accounts', ['is_test'])

    # 2. Create instagram_posts table
    op.create_table(
        'instagram_posts',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('clip_id', sa.String(length=36), sa.ForeignKey('clips.id', ondelete='CASCADE'), nullable=False),
        sa.Column('account_id', sa.String(length=36), sa.ForeignKey('instagram_accounts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False, server_default='queued'),
        sa.Column('creation_id', sa.String(length=64), nullable=True),
        sa.Column('instagram_media_id', sa.String(length=64), nullable=True),
        sa.Column('permalink', sa.String(length=1024), nullable=True),
        sa.Column('caption', sa.Text(), nullable=False),
        sa.Column('share_to_feed', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('media_bridge_url', sa.String(length=1024), nullable=True),
        sa.Column('error_message', sa.Text(), nullable=True),
        sa.Column('retry_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index('ix_instagram_posts_clip_id', 'instagram_posts', ['clip_id'])
    op.create_index('ix_instagram_posts_account_id', 'instagram_posts', ['account_id'])
    op.create_index('ix_instagram_posts_status', 'instagram_posts', ['status'])


def downgrade() -> None:
    op.drop_index('ix_instagram_posts_status', table_name='instagram_posts')
    op.drop_index('ix_instagram_posts_account_id', table_name='instagram_posts')
    op.drop_index('ix_instagram_posts_clip_id', table_name='instagram_posts')
    op.drop_table('instagram_posts')

    op.drop_index('ix_instagram_accounts_is_test', table_name='instagram_accounts')
    op.drop_index('ix_instagram_accounts_is_active', table_name='instagram_accounts')
    op.drop_index('ix_instagram_accounts_ig_user_id', table_name='instagram_accounts')
    op.drop_table('instagram_accounts')
