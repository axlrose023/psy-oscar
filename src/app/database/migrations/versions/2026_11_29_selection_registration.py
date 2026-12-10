"""Keep clerk work separate from clinical case access."""

import sqlalchemy as sa
from alembic import op

revision = "se2026112904b"
down_revision = "se2026112904"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "selection_registrations",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "file_id",
            sa.Uuid(),
            sa.ForeignKey("selection_files.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column(
            "registrar_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
            index=True,
        ),
        sa.Column("number", sa.String(), unique=True),
        sa.Column("registered", sa.Date()),
        sa.Column("request_id", sa.Uuid(), unique=True),
        *(
            sa.Column(
                k,
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            )
            for k in ("created_at", "updated_at")
        ),
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("select exists(select 1 from selection_registrations)")
    ):
        raise RuntimeError(
            "Restore a pre-upgrade copy to preserve signed document registrations."
        )
    op.drop_table("selection_registrations")
