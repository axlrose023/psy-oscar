from alembic import op
import sqlalchemy as sa

revision = "rc2026120207"
down_revision = "rp2026120206"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "recovery_records",
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="RESTRICT"),
            primary_key=True,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("changes", sa.JSON(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("select exists(select 1 from recovery_records)")):
        raise RuntimeError("Restore a verified backup to preserve recovery records.")
    op.drop_table("recovery_records")
