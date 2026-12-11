"""Distinguish documented lesson and training counts without classifying past records."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121010"
down_revision = "pa2026121009"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("training_records", sa.Column("session_kind", sa.String(16)))


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS(SELECT 1 FROM training_records WHERE session_kind IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Preserve recorded training categories on the compatible schema."
        )
    op.drop_column("training_records", "session_kind")
