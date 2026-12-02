"""add_audiobooks

Revision ID: o2p3q4r5s6t7
Revises: n1o2p3q4r5s6
Create Date: 2026-12-02 12:00:00.000000

Adds the dedicated audiobook library (spec 016): ``audiobooks`` rows with
playback/ASIN metadata and ``audiobook_chapters`` markers extracted from M4B
``chpl`` atoms or MP3 ID3 ``CHAP`` frames.
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "o2p3q4r5s6t7"
down_revision: str | Sequence[str] | None = "n1o2p3q4r5s6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the audiobook tables and indexes."""
    op.create_table(
        "audiobooks",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("title", sa.String(length=500), nullable=False),
        sa.Column("author", sa.String(length=300), nullable=True),
        sa.Column("narrator", sa.String(length=300), nullable=True),
        sa.Column("path", sa.String(length=1000), nullable=False, unique=True),
        sa.Column("cover_path", sa.String(length=1000), nullable=True),
        sa.Column("format", sa.String(length=20), nullable=False, server_default="M4B"),
        sa.Column("duration_seconds", sa.Float(), nullable=False, server_default="0"),
        sa.Column("file_size", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_chapters", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("asin", sa.String(length=20), nullable=True),
        sa.Column("publisher", sa.String(length=300), nullable=True),
        sa.Column("publish_date", sa.String(length=50), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("language", sa.String(length=30), nullable=True),
        sa.Column("series", sa.String(length=255), nullable=True),
        sa.Column("series_index", sa.Float(), nullable=True),
        sa.Column("drm_protected", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("progress", sa.Float(), nullable=False, server_default="0"),
        sa.Column("last_position_seconds", sa.Float(), nullable=False, server_default="0"),
        sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("added_date", sa.DateTime(), nullable=False),
        sa.Column("last_played_date", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_audiobooks_title", "audiobooks", ["title"])
    op.create_index("ix_audiobooks_author", "audiobooks", ["author"])
    op.create_index("ix_audiobooks_asin", "audiobooks", ["asin"])
    op.create_index("ix_audiobooks_series", "audiobooks", ["series"])
    op.create_index("ix_audiobooks_drm_protected", "audiobooks", ["drm_protected"])
    op.create_index("ix_audiobooks_progress", "audiobooks", ["progress"])
    op.create_index("ix_audiobooks_is_favorite", "audiobooks", ["is_favorite"])
    op.create_index("ix_audiobooks_is_deleted", "audiobooks", ["is_deleted"])
    op.create_index("ix_audiobooks_added_date", "audiobooks", ["added_date"])
    op.create_index("ix_audiobooks_last_played_date", "audiobooks", ["last_played_date"])
    op.create_index(
        "ix_audiobooks_favorite_deleted", "audiobooks", ["is_favorite", "is_deleted"]
    )
    op.create_index(
        "ix_audiobooks_deleted_added", "audiobooks", ["is_deleted", "added_date"]
    )
    op.create_index("ix_audiobooks_deleted_title", "audiobooks", ["is_deleted", "title"])

    op.create_table(
        "audiobook_chapters",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "audiobook_id",
            sa.Integer(),
            sa.ForeignKey("audiobooks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("chapter_index", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=500), nullable=False),
        sa.Column("start_seconds", sa.Float(), nullable=False, server_default="0"),
        sa.Column("end_seconds", sa.Float(), nullable=True),
    )
    op.create_index(
        "ix_audiobook_chapters_audiobook_id", "audiobook_chapters", ["audiobook_id"]
    )
    op.create_index(
        "ix_audiobook_chapters_book_chapter",
        "audiobook_chapters",
        ["audiobook_id", "chapter_index"],
        unique=True,
    )


def downgrade() -> None:
    """Drop the audiobook tables and indexes."""
    op.drop_index(
        "ix_audiobook_chapters_book_chapter", table_name="audiobook_chapters"
    )
    op.drop_index(
        "ix_audiobook_chapters_audiobook_id", table_name="audiobook_chapters"
    )
    op.drop_table("audiobook_chapters")
    op.drop_index("ix_audiobooks_deleted_title", table_name="audiobooks")
    op.drop_index("ix_audiobooks_deleted_added", table_name="audiobooks")
    op.drop_index("ix_audiobooks_favorite_deleted", table_name="audiobooks")
    op.drop_index("ix_audiobooks_last_played_date", table_name="audiobooks")
    op.drop_index("ix_audiobooks_added_date", table_name="audiobooks")
    op.drop_index("ix_audiobooks_is_deleted", table_name="audiobooks")
    op.drop_index("ix_audiobooks_is_favorite", table_name="audiobooks")
    op.drop_index("ix_audiobooks_progress", table_name="audiobooks")
    op.drop_index("ix_audiobooks_drm_protected", table_name="audiobooks")
    op.drop_index("ix_audiobooks_series", table_name="audiobooks")
    op.drop_index("ix_audiobooks_asin", table_name="audiobooks")
    op.drop_index("ix_audiobooks_author", table_name="audiobooks")
    op.drop_index("ix_audiobooks_title", table_name="audiobooks")
    op.drop_table("audiobooks")
