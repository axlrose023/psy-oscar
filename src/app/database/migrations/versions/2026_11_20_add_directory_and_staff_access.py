"""Add optional respondent departments and staff inactivity controls."""

import sqlalchemy as sa
from alembic import op

revision = "ac202026e005"
down_revision = "fc162026d004"
branch_labels = None
depends_on = None

ACTIVITY_FIELDS = (
    "last_activity_at",
    "inactivity_suspended_at",
    "inactivity_restored_at",
    "inactivity_warned_at",
)


def upgrade():
    op.add_column("users", sa.Column("department", sa.String(160)))
    op.add_column("users", sa.Column("department_key", sa.String(480)))
    op.create_index("users_department_key_idx", "users", ["department_key"])
    for field in ACTIVITY_FIELDS:
        op.add_column("users", sa.Column(field, sa.DateTime(timezone=True)))
    op.add_column(
        "users",
        sa.Column("session_version", sa.Integer(), server_default="0", nullable=False),
    )
    op.create_table(
        "staff_access_events",
        sa.Column(
            "id", sa.UUID(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "user_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "actor_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL")
        ),
        sa.Column("action", sa.String(30), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("inactivity_days", sa.Integer()),
    )
    op.create_index(
        "staff_access_events_user_id_idx", "staff_access_events", ["user_id"]
    )


def downgrade():
    db = op.get_bind()
    if db.scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM staff_access_events)")
    ) or db.scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM users WHERE department IS NOT NULL "
            "OR last_activity_at IS NOT NULL OR inactivity_warned_at IS NOT NULL "
            "OR session_version <> 0)"
        )
    ):
        raise RuntimeError(
            "Keep the additive columns to preserve departments and account access history."
        )
    op.drop_table("staff_access_events")
    op.drop_index("users_department_key_idx", "users")
    for field in (*ACTIVITY_FIELDS, "session_version", "department_key", "department"):
        op.drop_column("users", field)
