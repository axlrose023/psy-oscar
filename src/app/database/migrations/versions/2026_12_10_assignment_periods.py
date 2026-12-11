"""Preserve assignment groups and expose one dated interval per direction."""

import sqlalchemy as sa
from alembic import op

revision = "pa2026121001"
down_revision = "qa2026120801"
branch_labels = None
depends_on = None

SCOPES = ("ppv", "ppsp", "pss")


def upgrade():
    conn = op.get_bind()
    # Do not silently drop an unknown direction or choose one of two leaders.
    invalid = (
        conn.execute(
            sa.text("""
        SELECT id FROM respondent_assignments
        WHERE end_date < start_date OR json_typeof(scopes) <> 'array'
           OR json_array_length(scopes) = 0
           OR EXISTS (SELECT 1 FROM json_array_elements_text(scopes) x
                      WHERE x IS NULL OR x NOT IN ('ppv','ppsp','pss'))
        LIMIT 5
    """)
        )
        .scalars()
        .all()
    )
    if invalid:
        raise RuntimeError(f"Перевірте дати та напрями закріплень {invalid}")
    overlap = conn.execute(
        sa.text("""
        SELECT a.id, b.id FROM respondent_assignments a
        JOIN respondent_assignments b ON a.respondent_id = b.respondent_id AND a.id < b.id
        WHERE a.is_active AND b.is_active
          AND daterange(a.start_date, a.end_date, '[]') && daterange(b.start_date, b.end_date, '[]')
          AND EXISTS (SELECT 1 FROM json_array_elements_text(a.scopes) x
                      WHERE b.scopes::jsonb ? x)
        LIMIT 5
    """)
    ).all()
    if overlap:
        raise RuntimeError(f"Перетин чинних закріплень. Перевірте записи {overlap}")

    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.add_column(
        "respondent_assignments",
        sa.Column(
            "source_id",
            sa.Uuid(),
            sa.ForeignKey("respondent_assignments.id", ondelete="RESTRICT"),
        ),
    )
    op.create_check_constraint(
        "assignment_dates",
        "respondent_assignments",
        "end_date IS NULL OR end_date >= start_date",
    )
    for scope in SCOPES:
        op.execute(f"""
            ALTER TABLE respondent_assignments ADD CONSTRAINT assignment_{scope}_no_overlap
            EXCLUDE USING gist (respondent_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
            WHERE (is_active AND scopes::jsonb ? '{scope}')
        """)
    op.execute("""
        CREATE VIEW assignment_scope_periods AS
        SELECT a.id AS assignment_id, coalesce(a.source_id, a.id) AS source_id,
               a.respondent_id, a.psychologist_id, s.scope, a.start_date, a.end_date,
               a.is_active
        FROM respondent_assignments a CROSS JOIN LATERAL
        (SELECT DISTINCT scope FROM json_array_elements_text(a.scopes) scope) s
    """)
    op.create_table(
        "psychology_units",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column(
            "parent_id",
            sa.Uuid(),
            sa.ForeignKey("psychology_units.id", ondelete="RESTRICT"),
        ),
    )
    op.create_table(
        "staff_postings",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "unit_id",
            sa.Uuid(),
            sa.ForeignKey("psychology_units.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("authority", sa.String(16), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date()),
        sa.Column("basis", sa.String(1000), nullable=False),
        sa.CheckConstraint(
            "authority IN ('member','head','deputy')", name="posting_authority"
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= start_date", name="posting_dates"
        ),
    )
    op.execute("""
        ALTER TABLE staff_postings ADD CONSTRAINT staff_postings_no_overlap
        EXCLUDE USING gist (user_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
    """)
    op.create_table(
        "assignment_changes",
        sa.Column(
            "id", sa.Uuid(), primary_key=True, server_default=sa.text("uuidv7()")
        ),
        sa.Column(
            "assignment_id",
            sa.Uuid(),
            sa.ForeignKey("respondent_assignments.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "actor_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("previous", sa.JSON()),
        sa.Column("current", sa.JSON(), nullable=False),
        sa.Column("basis", sa.String(1000)),
    )


def downgrade():
    conn = op.get_bind()
    if conn.scalar(
        sa.text("""
        SELECT EXISTS(SELECT 1 FROM assignment_changes)
            OR EXISTS(SELECT 1 FROM staff_postings) OR EXISTS(SELECT 1 FROM psychology_units)
            OR EXISTS(SELECT 1 FROM respondent_assignments WHERE source_id IS NOT NULL)
    """)
    ):
        raise RuntimeError(
            "Уже є нові записи. Для повернення інтерфейсу залиште сумісну схему."
        )
    op.drop_table("assignment_changes")
    op.drop_table("staff_postings")
    op.drop_table("psychology_units")
    op.execute("DROP VIEW assignment_scope_periods")
    for scope in SCOPES:
        op.execute(
            f"ALTER TABLE respondent_assignments DROP CONSTRAINT assignment_{scope}_no_overlap"
        )
    op.drop_constraint("assignment_dates", "respondent_assignments", type_="check")
    op.drop_column("respondent_assignments", "source_id")
