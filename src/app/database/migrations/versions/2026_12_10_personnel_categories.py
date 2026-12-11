"""Extend the shared personnel category before deploying readers or using a new value."""

from alembic import op

revision = "pa2026121007"
down_revision = "pa2026121006"
branch_labels = None
depends_on = None


def upgrade():
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE personnel_category ADD VALUE IF NOT EXISTS 'candidate'")
        op.execute("ALTER TYPE personnel_category ADD VALUE IF NOT EXISTS 'discharged'")


def downgrade():
    # Existing people and historical calendar records may use either value.
    pass
