"""Persist a verifier of the accepted respondent registration request."""

import sqlalchemy as sa
from alembic import op

revision = "reg2026121202"
down_revision = "reg2026121201"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("registration_fingerprint", sa.String(128)))


def downgrade():
    op.drop_column("users", "registration_fingerprint")
