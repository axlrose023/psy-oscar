"""Keep the scale inventory used to assess a manual result."""

import sqlalchemy as sa
from alembic import op

revision = "test2026122802"
down_revision = "test2026122801"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("test_results", sa.Column("manual_scale_basis", sa.JSON(), nullable=True))


def downgrade():
    connection = op.get_bind()
    connection.execute(sa.text("LOCK TABLE test_results IN ACCESS EXCLUSIVE MODE"))
    if connection.scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM test_results WHERE manual_scale_basis IS NOT NULL)")
    ):
        raise RuntimeError("Restore a backup under a separate database name to preserve recorded scale inventories.")
    op.drop_column("test_results", "manual_scale_basis")
