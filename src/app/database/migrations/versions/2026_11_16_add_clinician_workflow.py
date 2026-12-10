"""Add assessment sets and linked ППсП records; keep all existing clinical data."""

import sqlalchemy as sa
from alembic import op

revision = "fc162026d004"
down_revision = "fb152026c003"
branch_labels = None
depends_on = None

TABLES = [
    "assessment_templates",
    "assessments",
    "assessment_items",
    "assessment_history",
    "training_plans",
    "training_records",
    "training_history",
]


def ident():
    return sa.Column("id", sa.UUID(), primary_key=True)


def ref(name, target, **kwargs):
    return sa.Column(
        name, sa.UUID(), sa.ForeignKey(target, ondelete="RESTRICT"), **kwargs
    )


def stamps():
    return [
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    ]


def upgrade():
    op.create_table(
        "assessment_templates",
        ident(),
        ref("owner_id", "users.id", nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("version_ids", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *stamps(),
    )
    op.create_index(
        "assessment_templates_owner_id_idx", "assessment_templates", ["owner_id"]
    )
    op.create_table(
        "assessments",
        ident(),
        ref("owner_id", "users.id", nullable=False),
        ref("respondent_id", "users.id", nullable=False),
        sa.Column("request_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("activity_type", sa.String(30), nullable=False),
        sa.Column("specification", sa.JSON(), nullable=False),
        sa.Column("conclusion", sa.Text()),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("materials", sa.JSON(), nullable=False),
        sa.UniqueConstraint("owner_id", "request_id"),
        *stamps(),
    )
    op.create_index("assessments_owner_id_idx", "assessments", ["owner_id"])
    op.create_index("assessments_respondent_id_idx", "assessments", ["respondent_id"])
    op.create_table(
        "assessment_items",
        ref("assessment_id", "assessments.id", primary_key=True),
        sa.Column("position", sa.Integer(), primary_key=True),
        ref("attempt_id", "questionnaire_attempts.id", nullable=False),
        sa.UniqueConstraint("attempt_id"),
    )
    op.create_table(
        "assessment_history",
        ident(),
        ref("assessment_id", "assessments.id", nullable=False),
        ref("actor_id", "users.id", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("changes", sa.JSON(), nullable=False),
    )
    op.create_index(
        "assessment_history_assessment_id_idx", "assessment_history", ["assessment_id"]
    )
    op.create_table(
        "training_plans",
        ident(),
        ref("owner_id", "users.id", nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("unit", sa.String(200), nullable=False),
        sa.Column("topic", sa.String(300), nullable=False),
        sa.Column("unit_minutes", sa.Integer()),
        sa.Column("planned_units", sa.Numeric(10, 2), nullable=False),
        sa.Column("plan_key", sa.String(64), nullable=False, unique=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        *stamps(),
    )
    op.create_index("training_plans_year_idx", "training_plans", ["year"])
    op.create_table(
        "training_records",
        ref("event_id", "events.id", primary_key=True),
        ref("plan_id", "training_plans.id"),
        sa.Column("session_date", sa.Date(), nullable=False),
        sa.Column("unit", sa.String(200), nullable=False),
        sa.Column("topic", sa.String(300), nullable=False),
        sa.Column("method", sa.String(200), nullable=False),
        sa.Column("location", sa.String(200), nullable=False),
        sa.Column("leader_name", sa.String(200), nullable=False),
        sa.Column("unit_minutes", sa.Integer()),
        sa.Column("planned_units", sa.Numeric(10, 2), nullable=False),
        sa.Column("actual_units", sa.Numeric(10, 2)),
        sa.Column("attendance", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        *stamps(),
    )
    op.create_index("training_records_plan_id_idx", "training_records", ["plan_id"])
    op.create_index(
        "training_records_session_date_idx", "training_records", ["session_date"]
    )
    op.create_table(
        "training_history",
        ident(),
        ref("event_id", "events.id"),
        ref("plan_id", "training_plans.id"),
        ref("actor_id", "users.id", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("changes", sa.JSON(), nullable=False),
    )
    op.create_index("training_history_event_id_idx", "training_history", ["event_id"])
    op.create_index("training_history_plan_id_idx", "training_history", ["plan_id"])


def downgrade():
    bind = op.get_bind()
    for name in TABLES:
        if bind.execute(sa.text(f"SELECT count(*) FROM {name}")).scalar():
            raise RuntimeError(
                "Workflow data exists. Use the UI rollback, which preserves assessments and attendance."
            )
    for name in reversed(TABLES):
        op.drop_table(name)
