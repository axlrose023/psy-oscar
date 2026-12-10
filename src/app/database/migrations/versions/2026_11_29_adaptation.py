"""Respondent adaptation periods, stages, calendar links and issued certificates."""

import sqlalchemy as sa
from alembic import op

revision = "ad2026112903"
down_revision = "ca2026112902"
branch_labels = None
depends_on = None


def col(name, t, **kw):
    return sa.Column(name, t, nullable=False, **kw)


def ref(name, target, **kw):
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey(target, ondelete="RESTRICT"),
        nullable=False,
        **kw,
    )


def uid():
    return sa.Column(
        "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
    )


def dates():
    return [
        col(k, sa.DateTime(timezone=True), server_default=sa.func.now())
        for k in ("created_at", "updated_at")
    ]


def upgrade():
    op.create_table(
        "adaptation_periods",
        uid(),
        *dates(),
        ref("respondent_id", "users.id", index=True),
        ref("psychologist_id", "users.id", index=True),
        sa.Column("enrolled", sa.Date()),
        col("basis", sa.String()),
        col("first_contract", sa.Boolean()),
        col("revision", sa.Integer()),
        col("closed", sa.Boolean()),
        col("history", sa.JSON()),
    )
    op.create_table(
        "adaptation_stages",
        uid(),
        ref("period_id", "adaptation_periods.id", index=True),
        col("ordinal", sa.Integer()),
        col("reason", sa.String()),
        col("revision", sa.Integer()),
        sa.Column("starts", sa.Date()),
        sa.Column("ends", sa.Date()),
        sa.Column("completed", sa.Date()),
        col("notes", sa.JSON()),
        col("history", sa.JSON()),
        sa.UniqueConstraint("period_id", "ordinal"),
    )
    op.create_table(
        "adaptation_meetings",
        ref("event_id", "events.id", primary_key=True),
        ref("stage_id", "adaptation_stages.id", index=True),
        col("request_id", sa.Uuid(), unique=True),
        col("request", sa.JSON()),
    )
    op.create_table(
        "adaptation_scans",
        uid(),
        *dates(),
        ref("stage_id", "adaptation_stages.id", index=True),
        ref("author_id", "users.id"),
        ref("registrar_id", "users.id", index=True),
        col("revision", sa.Integer()),
        col("recipient", sa.String()),
        col("content", sa.LargeBinary()),
        col("mime", sa.String()),
        col("request_id", sa.Uuid(), unique=True),
        col("report", sa.JSON()),
    )
    op.create_table(
        "adaptation_documents",
        uid(),
        ref("scan_id", "adaptation_scans.id", unique=True),
        *dates(),
        ref("stage_id", "adaptation_stages.id", index=True),
        col("request_id", sa.Uuid(), unique=True),
        ref("issuer_id", "users.id"),
        col("issued", sa.Date()),
        col("number", sa.String(), unique=True),
        col("recipient", sa.String()),
        col("revision", sa.Integer()),
        col("document", sa.LargeBinary()),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM adaptation_periods)")):
        raise RuntimeError("Preserve adaptation records before removing the schema")
    for n in (
        "adaptation_documents",
        "adaptation_scans",
        "adaptation_meetings",
        "adaptation_stages",
        "adaptation_periods",
    ):
        op.drop_table(n)
