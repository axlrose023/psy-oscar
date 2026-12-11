"""Store author-owned organizer notes independently of professional records."""

import sqlalchemy as sa
from alembic import op

revision = "ws2026121101"
down_revision = "pa2026121011"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_personal_notes",
        sa.Column(
            "author_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS(SELECT 1 FROM workspace_personal_notes)")
    ):
        raise RuntimeError("Preserve personal notes on the compatible schema.")
    op.drop_table("workspace_personal_notes")
