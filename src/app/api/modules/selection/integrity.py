from fastapi import HTTPException
from sqlalchemy import select

from app.api.modules.selection.models import CaseMaterial

IDENTITY = (
    "respondent_id",
    "activity_type",
    "event_id",
    "interview_id",
    "certificate_id",
    "previous_certificate_id",
)


async def protect_inventory(db, kind, row, changes=None):
    if changes is not None and not any(
        k in changes and changes[k] != getattr(row, k, None) for k in IDENTITY
    ):
        return
    # Use the same source-row lock as attaching a material to a file.
    await db.scalar(
        select(type(row).id).where(type(row).id == row.id).with_for_update()
    )
    if await db.scalar(
        select(CaseMaterial.id).where(getattr(CaseMaterial, kind + "_id") == row.id)
    ):
        raise HTTPException(
            409, "Матеріал входить до опису справи. Збережіть його та наявні зв’язки."
        )
