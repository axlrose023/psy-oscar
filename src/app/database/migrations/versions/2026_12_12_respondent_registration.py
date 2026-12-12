"""Record the actor of a single-step respondent registration."""

import sqlalchemy as sa
from alembic import op

revision = "reg2026121201"
down_revision = "auth2026121101"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("registration_actor_id", sa.Uuid()))
    op.create_foreign_key(
        "users_registration_actor_id_fkey",
        "users",
        "users",
        ["registration_actor_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade():
    op.drop_constraint("users_registration_actor_id_fkey", "users", type_="foreignkey")
    op.drop_column("users", "registration_actor_id")
