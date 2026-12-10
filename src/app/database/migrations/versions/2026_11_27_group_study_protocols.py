"""Group protocols recorded from a paper study."""

import sqlalchemy as sa
from alembic import op

revision = "aa2026112702"
down_revision = "aa2026112701"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "group_study_protocols",
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="RESTRICT"),
            primary_key=True,
        ),
        sa.Column("method", sa.String(), primary_key=True),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("recorded", sa.JSON(), nullable=False),
        sa.Column("finalized_at", sa.DateTime(timezone=True)),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM group_study_protocols)")
    ):
        raise RuntimeError(
            "Archive existing group protocols before removing the schema"
        )
    op.drop_table("group_study_protocols")
