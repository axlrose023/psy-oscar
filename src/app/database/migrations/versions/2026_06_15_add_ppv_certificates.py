"""add ppv_certificates and ppv_certificate_history tables

Revision ID: f07cfe675be7
Revises: d7f7033380dc
Create Date: 2026-06-15

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f07cfe675be7"
down_revision: str | None = "d7f7033380dc"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ppv_verdict_enum = sa.Enum(
    "recommended",
    "recommended_with_conditions",
    "not_recommended",
    name="ppv_verdict",
)


def upgrade() -> None:
    op.create_table(
        "ppv_certificates",
        sa.Column("id", sa.UUID(), server_default=sa.text("uuidv7()"), primary_key=True),
        sa.Column("respondent_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("psychologist_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("event_id", sa.UUID(), sa.ForeignKey("events.id", ondelete="SET NULL"), nullable=True),
        sa.Column(
            "interview_id", sa.UUID(), sa.ForeignKey("interview_protocols.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column("certificate_date", sa.Date(), nullable=False),
        sa.Column("basis_and_purpose", sa.Text(), nullable=True),
        sa.Column("psychological_portrait", sa.Text(), nullable=True),
        sa.Column("contraindications", sa.Text(), nullable=True),
        sa.Column("verdict", ppv_verdict_enum, nullable=False),
        sa.Column("recommended_activity", sa.String(300), nullable=True),
        sa.Column("legal_reference", sa.Text(), nullable=True),
        sa.Column("recommendations", sa.Text(), nullable=True),
        sa.Column("is_repeat", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "previous_certificate_id",
            sa.UUID(),
            sa.ForeignKey("ppv_certificates.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("commission_decision", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("ppv_certificates_respondent_id_idx", "ppv_certificates", ["respondent_id"])
    op.create_index("ppv_certificates_psychologist_id_idx", "ppv_certificates", ["psychologist_id"])
    op.create_index("ppv_certificates_event_id_idx", "ppv_certificates", ["event_id"])

    op.create_table(
        "ppv_certificate_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "certificate_id", sa.UUID(), sa.ForeignKey("ppv_certificates.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("changed_by_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("event_type", sa.String(50), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("ppv_certificate_history_certificate_id_idx", "ppv_certificate_history", ["certificate_id"])


def downgrade() -> None:
    op.drop_index("ppv_certificate_history_certificate_id_idx", table_name="ppv_certificate_history")
    op.drop_table("ppv_certificate_history")

    op.drop_index("ppv_certificates_event_id_idx", table_name="ppv_certificates")
    op.drop_index("ppv_certificates_psychologist_id_idx", table_name="ppv_certificates")
    op.drop_index("ppv_certificates_respondent_id_idx", table_name="ppv_certificates")
    op.drop_table("ppv_certificates")

    ppv_verdict_enum.drop(op.get_bind(), checkfirst=False)
