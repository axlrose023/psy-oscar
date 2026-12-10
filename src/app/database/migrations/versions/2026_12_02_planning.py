from alembic import op
import sqlalchemy as sa

revision = "pl2026120208"
down_revision = "rc2026120207"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "event_schedule_changes",
        sa.Column(
            "history_id",
            sa.Integer(),
            sa.ForeignKey("event_history.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("author_id", sa.Uuid(), nullable=False),
        sa.Column("command_id", sa.Uuid(), nullable=True),
        sa.Column("fingerprint", sa.String(64), nullable=True),
        sa.Column("details", sa.JSON(), nullable=False),
    )
    op.create_index("ix_schedule_command", "event_schedule_changes", ["command_id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM event_schedule_changes")):
        raise RuntimeError("Restore a verified backup to preserve schedule history.")
    op.drop_table("event_schedule_changes")
