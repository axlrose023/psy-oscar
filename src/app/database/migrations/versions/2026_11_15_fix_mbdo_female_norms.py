"""Correct MBDO female-table extraction in a new immutable version.

Already stored attempts and calculation snapshots are retained.
"""

import hashlib
import json
import uuid
from importlib.resources import files

import sqlalchemy as sa
from alembic import op

revision = "fa152026b002"
down_revision = "f815ad4c2026"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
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
    old = bind.execute(
        sa.select(versions.c.methodic_id).where(
            versions.c.code == "mbdo", versions.c.version == "source-2026-10-draft-1"
        )
    ).scalar_one_or_none()
    bind.execute(
        versions.update()
        .where(
            versions.c.code == "mbdo", versions.c.version == "source-2026-10-draft-1"
        )
        .values(status="retired")
    )
    if (
        old is None
        or bind.execute(
            sa.select(versions.c.id).where(
                versions.c.code == "mbdo",
                versions.c.version == "source-2026-10-draft-2",
            )
        ).scalar_one_or_none()
    ):
        return
    data = json.loads(
        files("app.api.modules.testing").joinpath("data/mbdo.json").read_text()
    )
    assert data["version"] == "source-2026-10-draft-2"
    op.bulk_insert(
        versions,
        [
            {
                "id": uuid.UUID("5c2fb5ad-5da6-4c94-9e32-322d6eab1526"),
                "methodic_id": old,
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
                        "source",
                        "content",
                        "scoring",
                        "warnings",
                    )
                },
            }
        ],
    )


def downgrade():
    # Deliberately retain corrected data and do not reactivate the erroneous version.
    pass
