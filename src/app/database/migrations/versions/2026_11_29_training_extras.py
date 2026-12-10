"""Topic materials, homework recipients and paper feedback summaries."""

from alembic import op
import sqlalchemy as sa

revision = "tr2026112905"
down_revision = "se2026112904b"
branch_labels = None
depends_on = None


def col(name, type_, **kw):
    return sa.Column(name, type_, nullable=False, **kw)


def ref(name, table, **kw):
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(table, ondelete="RESTRICT"), **kw)


def upgrade():
    op.create_table(
        "training_materials",
        col("id", sa.Uuid(), primary_key=True),
        ref("plan_id", "training_plans.id", index=True, nullable=False),
        ref("author_id", "users.id", nullable=False),
        col("position", sa.Integer()),
        *(col(k, sa.String()) for k in ("kind", "title", "value", "digest", "mime")),
        sa.Column("attachment", sa.LargeBinary()),
    )
    op.create_table(
        "training_homework",
        col("id", sa.Uuid(), primary_key=True),
        ref("event_id", "events.id", index=True, nullable=False),
        ref("author_id", "users.id", nullable=False),
        col("description", sa.String()),
        col("deadline", sa.Date()),
    )
    op.create_table(
        "training_homework_recipients",
        ref("homework_id", "training_homework.id", primary_key=True),
        ref("respondent_id", "users.id", primary_key=True),
        sa.Column("completed", sa.Date()),
        col("revision", sa.Integer()),
        ref("marked_by", "users.id"),
    )
    op.create_table(
        "training_feedback",
        ref("event_id", "training_records.event_id", primary_key=True),
        col("revision", sa.Integer()),
        ref("actor_id", "users.id", nullable=False),
        col("source", sa.String()),
        col("lower", sa.Integer()),
        col("topic", sa.String()),
        col("leader", sa.String()),
        col("topic_counts", sa.JSON()),
        col("leader_counts", sa.JSON()),
    )
    op.add_column("training_records", ref("leader_id", "users.id"))


def downgrade():
    for table in (
        "training_feedback",
        "training_homework_recipients",
        "training_homework",
        "training_materials",
    ):
        if op.get_bind().scalar(sa.text("select exists(select 1 from " + table + ")")):
            raise RuntimeError("Restore a copy to preserve training records.")
    if op.get_bind().scalar(
        sa.text(
            "select exists(select 1 from training_records where leader_id is not null)"
        )
    ):
        raise RuntimeError("Restore a copy to preserve instructor links.")
    op.drop_column("training_records", "leader_id")
    for table in (
        "training_feedback",
        "training_homework_recipients",
        "training_homework",
        "training_materials",
    ):
        op.drop_table(table)
