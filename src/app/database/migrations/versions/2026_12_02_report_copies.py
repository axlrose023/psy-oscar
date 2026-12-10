"""Preserve the exact report issued to the recipient."""

from alembic import op
import sqlalchemy as sa

revision = "rp2026120206"
down_revision = "tr2026112905c"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "report_copies",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "author_id",
            sa.Uuid(),
            sa.ForeignKey("users.id"),
            nullable=False,
            index=True,
        ),
        sa.Column(
            "previous_id", sa.Uuid(), sa.ForeignKey("report_copies.id"), unique=True
        ),
        sa.Column("number", sa.String(100), unique=True, nullable=False),
        *(
            sa.Column(k, sa.String(), nullable=False)
            for k in ("recipient", "reason", "fingerprint")
        ),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        *(
            sa.Column(k, sa.LargeBinary(), nullable=False)
            for k in ("word", "doc", "pdf")
        ),
        *(
            sa.Column(
                k,
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            )
            for k in ("created_at", "updated_at")
        ),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("select exists(select 1 from report_copies)")):
        raise RuntimeError("Restore the backup to preserve registered report copies.")
    op.drop_table("report_copies")
