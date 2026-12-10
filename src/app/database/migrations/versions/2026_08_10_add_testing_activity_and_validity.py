"""add activity_type to test results / interviews and is_valid to test results

Revision ID: c9a41b7e3d02
Revises: f07cfe675be7
Create Date: 2026-08-10

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c9a41b7e3d02"
down_revision: str | None = "f07cfe675be7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

activity_type = postgresql.ENUM(
    "ppv",
    "ppsp",
    "adaptation",
    "screening",
    "spd",
    "aid",
    "recovery",
    "other",
    name="activity_type",
    create_type=False,
)


def upgrade() -> None:
    op.add_column(
        "test_results",
        sa.Column("activity_type", activity_type, nullable=False, server_default="ppv"),
    )
    op.add_column(
        "test_results",
        sa.Column("is_valid", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column(
        "interview_protocols",
        sa.Column("activity_type", activity_type, nullable=False, server_default="ppv"),
    )


def downgrade() -> None:
    op.drop_column("interview_protocols", "activity_type")
    op.drop_column("test_results", "is_valid")
    op.drop_column("test_results", "activity_type")
