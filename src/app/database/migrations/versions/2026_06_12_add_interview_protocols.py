"""add interview_protocols table

Revision ID: a7d336b29b0a
Revises: ec11b03e06da
Create Date: 2026-06-12

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a7d336b29b0a"
down_revision: str | None = "ec11b03e06da"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "interview_protocols",
        sa.Column("id", sa.UUID(), server_default=sa.text("uuidv7()"), primary_key=True),
        sa.Column("respondent_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("psychologist_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("event_id", sa.UUID(), sa.ForeignKey("events.id", ondelete="SET NULL"), nullable=True),
        sa.Column("interview_date", sa.Date(), nullable=False),
        sa.Column("questions", sa.Text(), nullable=True),
        sa.Column("observations", sa.Text(), nullable=True),
        sa.Column("conclusion", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("interview_protocols_respondent_id_idx", "interview_protocols", ["respondent_id"])
    op.create_index("interview_protocols_psychologist_id_idx", "interview_protocols", ["psychologist_id"])
    op.create_index("interview_protocols_event_id_idx", "interview_protocols", ["event_id"])


def downgrade() -> None:
    op.drop_index("interview_protocols_event_id_idx", table_name="interview_protocols")
    op.drop_index("interview_protocols_psychologist_id_idx", table_name="interview_protocols")
    op.drop_index("interview_protocols_respondent_id_idx", table_name="interview_protocols")
    op.drop_table("interview_protocols")
