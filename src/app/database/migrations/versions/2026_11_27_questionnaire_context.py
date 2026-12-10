"""Encounter context, timings and Appendix A questionnaire drafts."""

import hashlib
import json
import uuid
from importlib.resources import files

import sqlalchemy as sa
from alembic import op

revision = "aa2026112701"
down_revision = "ac202026e005"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("questionnaire_attempts", "assessments"):
        op.add_column(
            table,
            sa.Column(
                "event_id", sa.Uuid(), sa.ForeignKey("events.id", ondelete="RESTRICT")
            ),
        )
        op.create_index(f"ix_{table}_event_id", table, ["event_id"])
    op.add_column(
        "questionnaire_attempts", sa.Column("deadline_at", sa.DateTime(timezone=True))
    )
    op.create_index(
        "ix_questionnaire_attempts_deadline_at",
        "questionnaire_attempts",
        ["deadline_at"],
    )
    op.add_column("questionnaire_attempts", sa.Column("source_mode", sa.String(16)))
    op.create_table(
        "questionnaire_presentations",
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("questionnaire_attempts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("question_id", sa.String(80), primary_key=True),
        sa.Column("view_id", sa.Uuid(), nullable=False),
        sa.Column("presented_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True)),
        sa.Column("interrupted", sa.Boolean(), nullable=False),
    )
    op.add_column("test_results", sa.Column("scan_type", sa.String(30)))
    op.create_table(
        "paper_scans",
        sa.Column(
            "result_id",
            sa.Uuid(),
            sa.ForeignKey("test_results.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "psychologist_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False
        ),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.UniqueConstraint("psychologist_id", "request_id"),
    )
    connection = op.get_bind()
    versions = sa.Table(
        "questionnaire_versions", sa.MetaData(), autoload_with=connection
    )
    methodics = sa.table(
        "methodics", sa.column("id", sa.Uuid()), sa.column("short_name", sa.String())
    )
    forms = json.loads(
        files("app.api.modules.testing").joinpath("data/annex_a_v1.json").read_text()
    )
    for definition in forms:
        short_name = definition.pop("short_name")
        methodic_id = connection.execute(
            sa.select(methodics.c.id).where(methodics.c.short_name == short_name)
        ).scalar_one()
        payload = dict(definition, methodic_id=str(methodic_id))
        checksum = hashlib.sha256(
            json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        existing = (
            connection.execute(
                sa.select(versions).where(
                    versions.c.code == definition["code"],
                    versions.c.version == definition["version"],
                )
            )
            .mappings()
            .one_or_none()
        )
        if existing:
            if existing["methodic_id"] != methodic_id or any(
                existing[k] != v for k, v in definition.items()
            ):
                raise ValueError(f"Different local revision for {short_name}")
            continue
        connection.execute(
            versions.insert().values(
                **definition,
                methodic_id=methodic_id,
                id=uuid.uuid4(),
                checksum=checksum,
                status="draft",
            )
        )


def downgrade():
    # Retiring editions preserves issued results. A schema downgrade would erase
    # response times and the encounter reference on already assigned attempts.
    connection = op.get_bind()
    if connection.scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM paper_scans) OR EXISTS (SELECT 1 FROM questionnaire_presentations) OR EXISTS (SELECT 1 FROM questionnaire_attempts WHERE event_id IS NOT NULL OR source_mode IS NOT NULL OR deadline_at IS NOT NULL) OR EXISTS (SELECT 1 FROM assessments WHERE event_id IS NOT NULL) OR EXISTS (SELECT 1 FROM questionnaire_attempts a JOIN questionnaire_versions v ON a.version_id=v.id WHERE v.version='annex-a-1')"
        )
    ):
        raise RuntimeError(
            "Existing encounter links or response times require this schema. Retire the editions instead."
        )
    connection.execute(
        sa.text(
            "UPDATE questionnaire_versions SET status='retired' WHERE version='annex-a-1' AND code IN :codes"
        ).bindparams(sa.bindparam("codes", expanding=True)),
        {
            "codes": [
                v["code"]
                for v in json.loads(
                    files("app.api.modules.testing")
                    .joinpath("data/annex_a_v1.json")
                    .read_text()
                )
            ]
        },
    )
    op.drop_table("paper_scans")
    op.drop_column("test_results", "scan_type")
    op.drop_index(
        "ix_questionnaire_attempts_deadline_at", table_name="questionnaire_attempts"
    )
    op.drop_column("questionnaire_attempts", "deadline_at")
    op.drop_column("questionnaire_attempts", "source_mode")
    op.drop_table("questionnaire_presentations")
    for table in ("assessments", "questionnaire_attempts"):
        op.drop_index(f"ix_{table}_event_id", table_name=table)
        op.drop_column(table, "event_id")
