"""Versioned questionnaires, respondent attempts and immutable automatic results.

Revision ID: f815ad4c2026
Revises: e7b3c81af204
"""

import hashlib
import json
import uuid
from importlib.resources import files

import sqlalchemy as sa
from alembic import op

revision = "f815ad4c2026"
down_revision = "e7b3c81af204"
branch_labels = None
depends_on = None


def identity():
    return [sa.Column("id", sa.UUID(), primary_key=True)]


def timestamps():
    return [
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
    ]


def upgrade():
    op.create_table(
        "questionnaire_versions",
        *identity(),
        sa.Column(
            "methodic_id",
            sa.UUID(),
            sa.ForeignKey("methodics.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("code", sa.String(80), nullable=False),
        sa.Column("version", sa.String(80), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("scoring", sa.JSON(), nullable=False),
        sa.Column("checksum", sa.String(64), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("warnings", sa.JSON(), nullable=False),
        *timestamps(),
        sa.UniqueConstraint("code", "version"),
    )
    op.create_index(
        "questionnaire_versions_methodic_id_idx",
        "questionnaire_versions",
        ["methodic_id"],
    )
    op.create_table(
        "questionnaire_attempts",
        *identity(),
        sa.Column(
            "version_id",
            sa.UUID(),
            sa.ForeignKey("questionnaire_versions.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "respondent_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "assigned_by_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("request_id", sa.UUID(), nullable=False),
        sa.Column("activity_type", sa.String(30), nullable=False),
        sa.Column("norm_group", sa.String(80)),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("calculation", sa.JSON()),
        sa.Column("conclusion", sa.Text()),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("submitted_at", sa.DateTime(timezone=True)),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column(
            "reviewed_by_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="RESTRICT")
        ),
        *timestamps(),
        sa.UniqueConstraint("assigned_by_id", "request_id"),
        sa.CheckConstraint("revision >= 0", name="attempt_revision"),
    )
    for name in ["respondent_id", "assigned_by_id", "status"]:
        op.create_index(
            f"questionnaire_attempts_{name}_idx", "questionnaire_attempts", [name]
        )
    op.create_index(
        "questionnaire_one_active_idx",
        "questionnaire_attempts",
        ["respondent_id", "version_id"],
        unique=True,
        postgresql_where=sa.text("status IN ('assigned', 'in_progress')"),
        sqlite_where=sa.text("status IN ('assigned', 'in_progress')"),
    )
    op.create_table(
        "questionnaire_audit",
        *identity(),
        sa.Column(
            "attempt_id",
            sa.UUID(),
            sa.ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "actor_id",
            sa.UUID(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "questionnaire_audit_attempt_id_idx", "questionnaire_audit", ["attempt_id"]
    )
    op.add_column("test_results", sa.Column("attempt_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "test_results_attempt_id_fkey",
        "test_results",
        "questionnaire_attempts",
        ["attempt_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_unique_constraint(
        "test_results_attempt_id_ukey", "test_results", ["attempt_id"]
    )

    data = json.loads(
        files("app.api.modules.testing").joinpath("data/mbdo.json").read_text()
    )
    methodic_id = uuid.UUID("763b884e-3eed-50a9-b048-672cd5089d43")
    version_id = uuid.UUID("88dc40a2-3dab-5c23-b48b-90ea68e9ecf8")
    methodics = sa.table(
        "methodics",
        sa.column("id", sa.UUID()),
        sa.column("name", sa.String()),
        sa.column("short_name", sa.String()),
        sa.column(
            "category",
            sa.Enum("main", "additional", "other", "custom", name="methodic_category"),
        ),
        sa.column("scales", sa.JSON()),
        sa.column("is_active", sa.Boolean()),
    )
    if not op.get_bind().scalar(
        sa.select(methodics.c.id).where(methodics.c.id == methodic_id)
    ):
        op.bulk_insert(
            methodics,
            [
                {
                    "id": methodic_id,
                    "name": data["title"],
                    "short_name": "МБДО",
                    "category": "other",
                    "scales": [
                        "L",
                        "F",
                        "K",
                        "1",
                        "2",
                        "3",
                        "4",
                        "5",
                        "6",
                        "7",
                        "8",
                        "9",
                        "0",
                    ],
                    "is_active": True,
                }
            ],
        )
    versions = sa.table(
        "questionnaire_versions",
        sa.column("id", sa.UUID()),
        sa.column("methodic_id", sa.UUID()),
        *[
            sa.column(
                k, sa.JSON() if k in ("content", "scoring", "warnings") else sa.String()
            )
            for k in (
                "code",
                "version",
                "title",
                "status",
                "content",
                "scoring",
                "checksum",
                "source",
                "warnings",
            )
        ],
    )
    op.bulk_insert(
        versions,
        [
            {
                "id": version_id,
                "methodic_id": methodic_id,
                "status": "draft",
                "checksum": hashlib.sha256(
                    json.dumps(data, sort_keys=True, ensure_ascii=False).encode()
                ).hexdigest(),
                **{
                    k: data[k]
                    for k in (
                        "code",
                        "version",
                        "title",
                        "content",
                        "scoring",
                        "source",
                        "warnings",
                    )
                },
            }
        ],
    )


def downgrade():
    # PostgreSQL rejects this if attempts are referenced outside these tables.
    op.drop_constraint("test_results_attempt_id_ukey", "test_results", type_="unique")
    op.drop_constraint(
        "test_results_attempt_id_fkey", "test_results", type_="foreignkey"
    )
    op.drop_column("test_results", "attempt_id")
    op.drop_table("questionnaire_audit")
    op.drop_table("questionnaire_attempts")
    op.drop_table("questionnaire_versions")
    # Keep the catalog methodic: manual results may already reference it.
