"""Retain the form's collection protocol and instructor at the time of entry."""

import sqlalchemy as sa
from alembic import op

revision = "tr2026112905b"
down_revision = "tr2026112905"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("training_feedback", sa.Column("collection", sa.String()))
    op.add_column(
        "training_feedback",
        sa.Column("leader_id", sa.Uuid(), sa.ForeignKey("users.id")),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM training_feedback WHERE collection IS NOT NULL OR leader_id IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Export feedback provenance or restore the verified backup before downgrade."
        )
    op.drop_column("training_feedback", "leader_id")
    op.drop_column("training_feedback", "collection")
