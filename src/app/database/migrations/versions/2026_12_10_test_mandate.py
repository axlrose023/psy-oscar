"""Bind a delegated test to the authorization used at assignment."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121005"
down_revision = "pa2026121004"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "questionnaire_attempts",
        sa.Column(
            "mandate_id",
            sa.Uuid(),
            sa.ForeignKey("professional_mandates.id", ondelete="RESTRICT"),
        ),
    )


def downgrade():
    db = op.get_bind()
    if db.scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM questionnaire_attempts WHERE mandate_id IS NOT NULL)"
        )
    ):
        raise RuntimeError("Delegated test records require the compatible schema.")
    op.drop_column("questionnaire_attempts", "mandate_id")
