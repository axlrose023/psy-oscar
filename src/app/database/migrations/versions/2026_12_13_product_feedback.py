"""Create the private Oscar pilot feedback inbox."""

import sqlalchemy as sa
from alembic import op

revision = "feedback20261213"
down_revision = "reg2026121202"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "product_feedback",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column("recipient_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_key", sa.String(64), nullable=False, unique=True),
        sa.Column("module", sa.String(16)),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_product_feedback_inbox",
        "product_feedback",
        ["recipient_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )


def downgrade():
    connection = op.get_bind()
    connection.execute(sa.text("LOCK TABLE product_feedback IN ACCESS EXCLUSIVE MODE"))
    if connection.scalar(sa.text("SELECT EXISTS (SELECT 1 FROM product_feedback)")):
        raise RuntimeError(
            "Disable the feedback pilot through configuration to preserve inbox messages."
        )
    op.drop_table("product_feedback")
