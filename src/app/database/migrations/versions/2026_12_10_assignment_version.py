"""Optimistic updates, command replay and restricted object mandates."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121002"
down_revision = "pa2026121001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "respondent_assignments",
        sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "respondent_assignments", sa.Column("request_id", sa.Uuid(), unique=True)
    )
    op.add_column("respondent_assignments", sa.Column("request_payload", sa.JSON()))
    op.create_table(
        "professional_mandates",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "plan_id", sa.Uuid(), sa.ForeignKey("care_plans.id", ondelete="RESTRICT")
        ),
        sa.Column(
            "period_id",
            sa.Uuid(),
            sa.ForeignKey("adaptation_periods.id", ondelete="RESTRICT"),
        ),
        sa.Column(
            "recipient_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "issuer_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("basis", sa.String(1000), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False, unique=True),
        sa.Column("expected_revision", sa.Integer(), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("review_reason", sa.String(250)),
        sa.CheckConstraint(
            "(plan_id IS NULL) <> (period_id IS NULL)", name="mandate_subject"
        ),
        sa.CheckConstraint("end_date >= start_date", name="mandate_dates"),
    )
    for column in ("plan_id", "period_id"):
        op.execute(f"""
            ALTER TABLE professional_mandates ADD CONSTRAINT mandate_{column}_no_overlap
            EXCLUDE USING gist ({column} WITH =, daterange(start_date, end_date, '[]') WITH &&)
            WHERE ({column} IS NOT NULL AND revoked_at IS NULL AND review_reason IS NULL)
        """)


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS(SELECT 1 FROM professional_mandates) OR EXISTS(SELECT 1 FROM respondent_assignments WHERE request_id IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Уже є нові команди. Залиште сумісний сервер для історії та повторів."
        )
    op.drop_table("professional_mandates")
    for col in ("request_payload", "request_id", "revision"):
        op.drop_column("respondent_assignments", col)
