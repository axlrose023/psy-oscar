"""Support manual questionnaire drafts and their edition audit."""

import sqlalchemy as sa
from alembic import op

revision = "qa2026120801"
down_revision = "cl2026120701"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "methodics", sa.Column("manual_test_restriction", sa.String(300), nullable=True)
    )
    op.add_column("questionnaire_versions", sa.Column("authoring", sa.JSON()))
    op.create_table(
        "questionnaire_edition_audit",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("uuidv7()"), primary_key=True
        ),
        sa.Column(
            "version_id",
            sa.Uuid(),
            sa.ForeignKey("questionnaire_versions.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("checksum", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "questionnaire_edition_audit_version_id_idx",
        "questionnaire_edition_audit",
        ["version_id"],
    )
    op.execute(
        sa.text(
            "UPDATE methodics SET manual_test_restriction = "
            "'Електронні редакції цієї методики готують за перевіреним оригіналом.' "
            "WHERE EXISTS (SELECT 1 FROM questionnaire_versions v "
            "WHERE v.methodic_id = methodics.id "
            "AND (v.version = 'annex-a-1' OR v.code = 'mbdo'))"
        )
    )
    methodics = sa.table(
        "methodics",
        sa.column("short_name", sa.String()),
        sa.column("manual_test_restriction", sa.String()),
    )
    for name, reason in (
        ("Сонді", "Потрібні оригінальні портрети й порядок вибору."),
        ("Люшер", "Потрібні погоджені кольорові стимули й порядок повторного вибору."),
        ("ШАР", "Потрібно підтвердити ключ пунктів 2 і 7."),
        ("Готовність до ризику", "Доступне внесення готових показників."),
    ):
        op.execute(
            methodics.update()
            .where(methodics.c.short_name == op.inline_literal(name))
            .values(manual_test_restriction=op.inline_literal(reason))
        )


def downgrade():
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM questionnaire_versions WHERE authoring IS NOT NULL)"
        )
    ):
        raise RuntimeError(
            "Disable manual authoring or restore a backup under a separate database name."
        )
    op.drop_table("questionnaire_edition_audit")
    op.drop_column("questionnaire_versions", "authoring")
    op.drop_column("methodics", "manual_test_restriction")
