"""Preserve the commission record for an exceptional deletion of card data."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121004"
down_revision = "pa2026121003"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "card_deletion_records",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "person_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "actor_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("collection", sa.String(30), nullable=False),
        sa.Column("entry_id", sa.Uuid(), nullable=False),
        sa.Column("number", sa.String(100), nullable=False),
        sa.Column("signed_on", sa.Date(), nullable=False),
        sa.Column("commission", sa.Text(), nullable=False),
        sa.Column("mime", sa.String(30), nullable=False),
        sa.Column("scan", sa.LargeBinary(), nullable=False),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("collection", "entry_id"),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS(SELECT 1 FROM card_deletion_records)")
    ):
        raise RuntimeError(
            "Збережено підписані протоколи комісії. Залиште сумісну схему."
        )
    op.drop_table("card_deletion_records")
