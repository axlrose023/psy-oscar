"""Keep the planning context even when the journal has not yet been filled."""

from alembic import op
import sqlalchemy as sa

revision = "tr2026112905c"
down_revision = "tr2026112905b"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "training_scheduled_topics",
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "plan_id",
            sa.Uuid(),
            sa.ForeignKey("training_plans.id", ondelete="RESTRICT"),
            nullable=False,
            index=True,
        ),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("select exists(select 1 from training_scheduled_topics)")
    ):
        raise RuntimeError(
            "Restore the backup to preserve scheduled topics during rollback."
        )
    op.drop_table("training_scheduled_topics")
