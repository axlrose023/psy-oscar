"""respondent assignments, event participants + hr officer, ppv protocols

Revision ID: e7b3c81af204
Revises: c9a41b7e3d02
Create Date: 2026-08-10

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e7b3c81af204"
down_revision: str | None = "c9a41b7e3d02"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # --- закріплення психолога за респондентом ---
    op.create_table(
        "respondent_assignments",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "respondent_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "psychologist_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "assigned_by_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("scopes", sa.JSON(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index(
        "ix_respondent_assignments_respondent_id",
        "respondent_assignments",
        ["respondent_id"],
    )
    op.create_index(
        "ix_respondent_assignments_psychologist_id",
        "respondent_assignments",
        ["psychologist_id"],
    )

    # --- учасники заходу + кадровик ---
    op.create_table(
        "event_participants",
        sa.Column(
            "event_id",
            sa.UUID(),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("added_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.add_column("events", sa.Column("hr_officer_name", sa.String(100), nullable=True))

    # --- протокол ППВ (додаток 10) ---
    op.create_table(
        "ppv_protocols",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "respondent_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "psychologist_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "certificate_id",
            sa.UUID(),
            sa.ForeignKey("ppv_certificates.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("protocol_date", sa.Date(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=True),
        sa.Column("media_file_name", sa.String(300), nullable=True),
        sa.Column("media_computer_number", sa.String(100), nullable=True),
        sa.Column("additional_info", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_ppv_protocols_respondent_id", "ppv_protocols", ["respondent_id"])

    op.create_table(
        "ppv_protocol_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "protocol_id",
            sa.UUID(),
            sa.ForeignKey("ppv_protocols.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "changed_by_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("event_type", sa.String(50), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("ppv_protocol_history")
    op.drop_index("ix_ppv_protocols_respondent_id", table_name="ppv_protocols")
    op.drop_table("ppv_protocols")
    op.drop_column("events", "hr_officer_name")
    op.drop_table("event_participants")
    op.drop_index(
        "ix_respondent_assignments_psychologist_id", table_name="respondent_assignments"
    )
    op.drop_index(
        "ix_respondent_assignments_respondent_id", table_name="respondent_assignments"
    )
    op.drop_table("respondent_assignments")
