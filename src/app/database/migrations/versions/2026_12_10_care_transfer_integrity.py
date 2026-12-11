"""One active care plan per owner and one future handover per subject."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121003"
down_revision = "pa2026121002"
branch_labels = None
depends_on = None


def _exclusion(column, applied_only):
    extra = " AND applied_at IS NOT NULL" if applied_only else ""
    op.execute(f"""
        ALTER TABLE professional_mandates ADD CONSTRAINT mandate_{column}_no_overlap
        EXCLUDE USING gist ({column} WITH =, daterange(start_date, end_date, '[]') WITH &&)
        WHERE ({column} IS NOT NULL AND revoked_at IS NULL AND review_reason IS NULL{extra})
    """)


def upgrade():
    duplicates = (
        op.get_bind()
        .execute(
            sa.text("""
        SELECT respondent_id, primary_id FROM care_plans WHERE state = 'active'
        GROUP BY respondent_id, primary_id HAVING count(*) > 1 LIMIT 5
    """)
        )
        .all()
    )
    if duplicates:
        raise RuntimeError(f"Перевірте одночасні активні плани {duplicates}")
    op.create_index(
        "care_active_owner",
        "care_plans",
        ["respondent_id", "primary_id"],
        unique=True,
        postgresql_where=sa.text("state = 'active'"),
    )
    for column in ("plan_id", "period_id"):
        op.drop_constraint(f"mandate_{column}_no_overlap", "professional_mandates")
        _exclusion(column, True)
        op.create_index(
            f"pending_mandate_{column}",
            "professional_mandates",
            [column],
            unique=True,
            postgresql_where=sa.text(
                f"{column} IS NOT NULL AND revoked_at IS NULL AND applied_at IS NULL AND review_reason IS NULL"
            ),
        )


def downgrade():
    for column in ("plan_id", "period_id"):
        op.drop_index(f"pending_mandate_{column}", table_name="professional_mandates")
        op.drop_constraint(f"mandate_{column}_no_overlap", "professional_mandates")
        _exclusion(column, False)
    op.drop_index("care_active_owner", table_name="care_plans")
