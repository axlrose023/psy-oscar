"""Share the temporary password retry limit across application workers."""

import sqlalchemy as sa
from alembic import op

revision = "auth2026121101"
down_revision = "ws2026121101"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "users",
        sa.Column("login_failures", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("users", sa.Column("login_blocked_until", sa.DateTime(timezone=True)))


def downgrade():
    op.drop_column("users", "login_blocked_until")
    op.drop_column("users", "login_failures")
