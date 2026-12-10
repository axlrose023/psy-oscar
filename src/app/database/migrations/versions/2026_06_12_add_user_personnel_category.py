"""add personnel_category to users

Revision ID: b1c2d3e4f5a6
Revises: a9b8c7d6e5f4
Create Date: 2026-06-12

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "fce57c6dc228"
down_revision: str | None = "a9b8c7d6e5f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    personnel_category = sa.Enum(
        "officer", "contract", "employee", "family",
        name="personnel_category",
        create_type=False,
    )
    op.add_column(
        "users",
        sa.Column("personnel_category", personnel_category, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "personnel_category")
