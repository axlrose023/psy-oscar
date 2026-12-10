"""add test_result_history and interview_protocol_history tables

Revision ID: d7f7033380dc
Revises: a7d336b29b0a
Create Date: 2026-06-15

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d7f7033380dc"
down_revision: str | None = "a7d336b29b0a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "test_result_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("test_result_id", sa.UUID(), sa.ForeignKey("test_results.id", ondelete="CASCADE"), nullable=False),
        sa.Column("changed_by_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("event_type", sa.String(50), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("test_result_history_test_result_id_idx", "test_result_history", ["test_result_id"])

    op.create_table(
        "interview_protocol_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("interview_id", sa.UUID(), sa.ForeignKey("interview_protocols.id", ondelete="CASCADE"), nullable=False),
        sa.Column("changed_by_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("event_type", sa.String(50), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("interview_protocol_history_interview_id_idx", "interview_protocol_history", ["interview_id"])


def downgrade() -> None:
    op.drop_index("interview_protocol_history_interview_id_idx", table_name="interview_protocol_history")
    op.drop_table("interview_protocol_history")

    op.drop_index("test_result_history_test_result_id_idx", table_name="test_result_history")
    op.drop_table("test_result_history")
