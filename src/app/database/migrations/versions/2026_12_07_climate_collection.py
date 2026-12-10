import sqlalchemy as sa
from alembic import op

revision = "cl2026120701"
down_revision = "pl2026120208"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "climate_collections",
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="RESTRICT"),
            primary_key=True,
        ),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("edition", sa.String(80), nullable=False),
        sa.Column("totals", sa.JSON(), nullable=False),
        sa.Column("received", sa.Integer(), nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "climate_passes",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("climate_collections.event_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("spent", sa.Boolean(), nullable=False),
    )
    op.create_index("ix_climate_passes_event_id", "climate_passes", ["event_id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM climate_collections")):
        raise RuntimeError("Restore a verified backup to preserve climate collections.")
    op.drop_table("climate_passes")
    op.drop_table("climate_collections")
