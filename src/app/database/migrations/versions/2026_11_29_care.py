"""Private longitudinal care and event-specific visit notes."""

import sqlalchemy as sa
from alembic import op

revision = "ca2026112902"
down_revision = "aa2026112702"
branch_labels = None
depends_on = None


def ref(name, target, **args):
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(target, ondelete="RESTRICT"), **args
    )


def dated():
    return [
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        *[
            sa.Column(
                n,
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            )
            for n in ("created_at", "updated_at")
        ],
    ]


def upgrade():
    op.create_table(
        "care_plans",
        *dated(),
        ref("respondent_id", "users.id", nullable=False, index=True),
        ref("primary_id", "users.id", nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("details", sa.JSON(), nullable=False),
    )
    op.create_table(
        "care_visits",
        ref("event_id", "events.id", primary_key=True),
        sa.Column("request_id", sa.Uuid(), unique=True),
        ref("created_by", "users.id", nullable=False),
        ref("respondent_id", "users.id", nullable=False, index=True),
        ref("previous_id", "care_visits.event_id", unique=True),
        ref("plan_id", "care_plans.id", index=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("occurred", sa.Date()),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("initial_request", sa.JSON()),
    )
    op.create_table(
        "care_changes",
        *dated(),
        ref("event_id", "care_visits.event_id"),
        ref("plan_id", "care_plans.id"),
        ref("author_id", "users.id", nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column("reason", sa.String(500), nullable=False),
        sa.UniqueConstraint("event_id", "revision"),
        sa.UniqueConstraint("plan_id", "revision"),
    )

    op.create_table(
        "care_certificates",
        *dated(),
        sa.Column("request_id", sa.Uuid(), nullable=False, unique=True),
        ref("event_id", "care_visits.event_id", nullable=False, index=True),
        ref("registrar_id", "users.id", nullable=False),
        sa.Column("registered_on", sa.Date(), nullable=False),
        sa.Column("register_number", sa.String(100), nullable=False, unique=True),
        sa.Column("recipient", sa.String(200), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column("scan", sa.LargeBinary(), nullable=False),
        sa.Column("mime", sa.String(40), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM care_visits) OR EXISTS (SELECT 1 FROM care_plans)"
        )
    ):
        raise RuntimeError("Preserve care records before removing the schema.")
    for name in ("care_certificates", "care_changes", "care_visits", "care_plans"):
        op.drop_table(name)
