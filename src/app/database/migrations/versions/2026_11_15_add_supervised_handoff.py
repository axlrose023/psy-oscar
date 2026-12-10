"""Restricted respondent screen launched from the psychologist's session."""

import sqlalchemy as sa
from alembic import op

revision = "fb152026c003"
down_revision = "fa152026b002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "questionnaire_handoffs",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "attempt_id",
            sa.UUID(),
            sa.ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "owner_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("owner_session_id", sa.UUID(), nullable=False, unique=True),
        sa.Column("secret_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
        sa.Column("return_failures", sa.Integer(), nullable=False),
        sa.Column("blocked_until", sa.DateTime(timezone=True)),
    )
    op.create_index(
        "questionnaire_handoffs_attempt_id_idx",
        "questionnaire_handoffs",
        ["attempt_id"],
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM questionnaire_handoffs")):
        raise RuntimeError(
            "Cannot discard session revocations after handoff use; expire/rekey staff tokens before rollback"
        )
    op.drop_table("questionnaire_handoffs")
