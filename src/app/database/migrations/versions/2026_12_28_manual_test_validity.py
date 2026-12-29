"""Record the explicit validity assessment of future manual entries."""

import sqlalchemy as sa
from alembic import op

revision = "test2026122801"
down_revision = "feedback20261213"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("test_results", sa.Column("manual_validity", sa.String(20)))


def downgrade():
    connection = op.get_bind()
    connection.execute(sa.text("LOCK TABLE test_results IN ACCESS EXCLUSIVE MODE"))
    if connection.scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM test_results WHERE manual_validity IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Use the previous application version with this column in place."
        )
    op.drop_column("test_results", "manual_validity")
