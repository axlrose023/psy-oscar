"""Keep a dated source and author for personnel facts, including first contract."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121008"
down_revision = "pa2026121007"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("family_relation", sa.String(200)))
    op.add_column(
        "users",
        sa.Column(
            "category_revision", sa.Integer(), server_default="0", nullable=False
        ),
    )
    op.create_table(
        "personnel_category_facts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "person_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "author_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("previous", sa.String(24)),
        sa.Column("category", sa.String(24)),
        sa.Column("effective", sa.Date(), nullable=False),
        sa.Column("basis", sa.String(300), nullable=False),
        sa.Column("relation", sa.String(200)),
        sa.Column("first_contract", sa.Boolean(), nullable=False),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("person_id", "revision"),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS(SELECT 1 FROM personnel_category_facts)")
    ):
        raise RuntimeError(
            "Preserve recorded personnel facts on the compatible schema."
        )
    op.drop_table("personnel_category_facts")
    op.drop_column("users", "category_revision")
    op.drop_column("users", "family_relation")
