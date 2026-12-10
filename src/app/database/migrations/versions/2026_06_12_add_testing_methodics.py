"""add methodics and test_results tables

Revision ID: a9b8c7d6e5f4
Revises: f7a8b9c0d1e2
Create Date: 2026-06-12

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a9b8c7d6e5f4"
down_revision: str | None = "f7a8b9c0d1e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


SEED_METHODICS = [
    ("Короткий орієнтувальний тест (КОТ)", "КОТ", "main"),
    ("Багатофакторний особистісний опитувальник Р. Кеттелла (16PF)", "16PF", "main"),
    ("Методика прогресивних матриць Дж. Равена", "Равен", "main"),
    ("Індивідуально-типологічний опитувальник (ІТО)", "ІТО", "additional"),
    (
        "Опитувальник «Велика тривимірна шкала перфекціонізму» (BTPS)",
        "BTPS",
        "other",
    ),
]


def upgrade() -> None:
    methodic_category_col = sa.Enum(
        "main", "additional", "other", "custom",
        name="methodic_category",
    )

    op.create_table(
        "methodics",
        sa.Column("id", sa.UUID(), server_default=sa.text("uuidv7()"), primary_key=True),
        sa.Column("name", sa.String(300), nullable=False),
        sa.Column("short_name", sa.String(50), nullable=True),
        sa.Column("category", methodic_category_col, nullable=False),
        sa.Column("scales", sa.JSON(), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )

    op.create_table(
        "test_results",
        sa.Column("id", sa.UUID(), server_default=sa.text("uuidv7()"), primary_key=True),
        sa.Column("respondent_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("psychologist_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("event_id", sa.UUID(), sa.ForeignKey("events.id", ondelete="SET NULL"), nullable=True),
        sa.Column("methodic_id", sa.UUID(), sa.ForeignKey("methodics.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("test_date", sa.Date(), nullable=False),
        sa.Column("scale_results", sa.JSON(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp()),
    )
    op.create_index("test_results_respondent_id_idx", "test_results", ["respondent_id"])
    op.create_index("test_results_psychologist_id_idx", "test_results", ["psychologist_id"])
    op.create_index("test_results_event_id_idx", "test_results", ["event_id"])
    op.create_index("test_results_methodic_id_idx", "test_results", ["methodic_id"])

    methodics_table = sa.table(
        "methodics",
        sa.column("name", sa.String),
        sa.column("short_name", sa.String),
        sa.column("category", methodic_category_col),
    )
    op.bulk_insert(
        methodics_table,
        [
            {"name": name, "short_name": short_name, "category": category}
            for name, short_name, category in SEED_METHODICS
        ],
    )


def downgrade() -> None:
    op.drop_index("test_results_methodic_id_idx", table_name="test_results")
    op.drop_index("test_results_event_id_idx", table_name="test_results")
    op.drop_index("test_results_psychologist_id_idx", table_name="test_results")
    op.drop_index("test_results_respondent_id_idx", table_name="test_results")
    op.drop_table("test_results")

    op.drop_table("methodics")

    sa.Enum(name="methodic_category").drop(op.get_bind(), checkfirst=True)
