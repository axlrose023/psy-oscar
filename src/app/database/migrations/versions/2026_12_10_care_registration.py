"""Address a certificate to its registrar independently of calendar participation."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121006"
down_revision = "pa2026121005"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "care_registration_requests",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("care_visits.event_id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "sender_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "registrar_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "certificate_id",
            sa.Uuid(),
            sa.ForeignKey("care_certificates.id", ondelete="RESTRICT"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("event_id", "revision"),
    )
    op.create_index(
        "ix_care_registration_requests_registrar_id",
        "care_registration_requests",
        ["registrar_id"],
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS(SELECT 1 FROM care_registration_requests)")
    ):
        raise RuntimeError(
            "Addressed registration requests require the compatible schema."
        )
    op.drop_table("care_registration_requests")
