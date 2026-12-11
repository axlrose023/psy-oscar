"""Private unfinished work, kept outside signed records and reporting."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121011"
down_revision = "pa2026121010"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "professional_drafts",
        sa.Column(
            "author_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(24), primary_key=True),
        sa.Column("subject_id", sa.Uuid(), primary_key=True),
        sa.Column("source_revision", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("fields", sa.JSON(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS(SELECT 1 FROM professional_drafts)")
    ):
        raise RuntimeError("Preserve saved drafts on the compatible schema.")
    op.drop_table("professional_drafts")
