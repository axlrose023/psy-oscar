"""Create administrative referral files without changing existing records."""

import sqlalchemy as sa
from alembic import op

revision = "se2026112904"
down_revision = "ad2026112903"
branch_labels = None
depends_on = None


def ref(name, table, **kwargs):
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(table + ".id", ondelete="RESTRICT"), **kwargs
    )


def columns():
    return (
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        *(
            sa.Column(
                k,
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            )
            for k in ("created_at", "updated_at")
        ),
    )


def upgrade():
    op.create_table(
        "selection_cases",
        *columns(),
        ref("respondent_id", "users", nullable=False, index=True),
        ref("owner_id", "users", nullable=False, index=True),
        ref("previous_id", "selection_cases"),
        sa.Column("opened", sa.Date(), nullable=False, index=True),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("stage", sa.Integer(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("referral", sa.JSON(), nullable=False),
        sa.Column("consent", sa.JSON(), nullable=False),
    )
    op.create_table(
        "selection_entries",
        *columns(),
        ref("case_id", "selection_cases", nullable=False, index=True),
        ref("author_id", "users", nullable=False),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("occurred", sa.Date(), nullable=False),
        sa.Column("request_data", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
    )
    kinds = {
        "event": "events",
        "interview": "interview_protocols",
        "result": "test_results",
        "assessment": "assessments",
        "attempt": "questionnaire_attempts",
        "certificate": "ppv_certificates",
        "protocol": "ppv_protocols",
    }
    count = " + ".join(
        f"(CASE WHEN {kind}_id IS NULL THEN 0 ELSE 1 END)" for kind in kinds
    )
    op.create_table(
        "selection_materials",
        *columns(),
        ref("case_id", "selection_cases", nullable=False, index=True),
        *(ref(kind + "_id", table, unique=True) for kind, table in kinds.items()),
        sa.CheckConstraint(count + " = 1", name="selection_single_material"),
    )
    op.create_table(
        "selection_files",
        *columns(),
        ref("case_id", "selection_cases", nullable=False, index=True),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("number", sa.String()),
        sa.Column("pages", sa.Integer(), nullable=False),
        sa.Column("issued", sa.Date(), nullable=False),
        sa.Column("recipient", sa.String(), nullable=False),
        sa.Column("mime", sa.String(), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.UniqueConstraint("case_id", "kind", "number"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("select exists(select 1 from selection_cases)")):
        raise RuntimeError(
            "Restore a verified pre-upgrade copy to retain the recorded cases."
        )
    for table in (
        "selection_files",
        "selection_materials",
        "selection_entries",
        "selection_cases",
    ):
        op.drop_table(table)
