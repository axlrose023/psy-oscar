"""Record additional activity and civilian attendance on their existing sources."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121009"
down_revision = "pa2026121008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("events", sa.Column("extra_work", sa.JSON()))
    op.add_column(
        "events",
        sa.Column(
            "specialist_recipient_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
        ),
    )
    op.add_column("training_records", sa.Column("civilian_count", sa.Integer()))
    op.create_index(
        "ix_event_specialist_recipient", "events", ["specialist_recipient_id"]
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS(SELECT 1 FROM events WHERE extra_work IS NOT NULL AND CAST(extra_work AS TEXT) <> 'null' OR specialist_recipient_id IS NOT NULL) OR EXISTS(SELECT 1 FROM training_records WHERE civilian_count IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Preserve recorded attendance and additional activity on the compatible schema."
        )
    op.drop_index("ix_event_specialist_recipient", table_name="events")
    op.drop_column("training_records", "civilian_count")
    op.drop_column("events", "specialist_recipient_id")
    op.drop_column("events", "extra_work")
