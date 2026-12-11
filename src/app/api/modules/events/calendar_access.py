"""Administrative calendar access, evaluated separately from clinical event ownership."""

from fastapi import HTTPException
from sqlalchemy import or_, select

from app.api.common.dates import kyiv_day
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import StaffPosting, User
from app.api.modules.users.services.professional_access import (
    subordinate_ids,
    valid_dates,
)
from app.settings import get_config


async def peers(db, user):
    day = kyiv_day()
    posting = StaffPosting
    unit = select(posting.unit_id).where(
        posting.user_id == user.id, *valid_dates(posting, day)
    )
    return set(
        await db.scalars(
            select(posting.user_id).where(
                posting.unit_id.in_(unit), *valid_dates(posting, day)
            )
        )
    )


async def area(db, user):
    if user.role == UserRole.admin:
        return None
    covered = await subordinate_ids(db, user, kyiv_day())
    if covered is None:
        return None
    return covered | await peers(db, user) | {user.id}


def scope(ids):
    if ids is None:
        return True
    return or_(
        Event.psychologist_id.in_(ids),
        Event.assignees.any(EventAssignee.user_id.in_(ids)),
    )


def administrative_entry(user, ids):
    return user.role != UserRole.admin and ids and any(i != user.id for i in ids)


async def may_schedule(db, user, ids, *, initial=False):
    covered = await subordinate_ids(db, user, kyiv_day())
    if covered is None or (covered and set(ids) <= covered):
        return
    if (
        initial
        and user.id in get_config().care_registrars
        and set(ids) <= await peers(db, user)
    ):
        higher = await db.scalar(
            select(StaffPosting.id)
            .where(
                StaffPosting.user_id.in_(ids),
                StaffPosting.authority.in_(("head", "deputy")),
                *valid_dates(StaffPosting, kyiv_day()),
            )
            .limit(1)
        )
        if not higher:
            return
    raise HTTPException(403, "Немає повноважень планувати роботу цього виконавця")


async def schedulable(db, user, *, recipients=False):
    covered = await subordinate_ids(db, user, kyiv_day())
    query = select(User).where(
        User.is_active.is_(True),
        User.is_archived.is_(False),
        User.role.in_((UserRole.admin, UserRole.psychologist)),
    )
    if not recipients and covered is not None and user.role != UserRole.admin:
        permitted = set(covered) | {user.id}
        if user.id in get_config().care_registrars:
            same = await peers(db, user)
            chiefs = set(
                await db.scalars(
                    select(StaffPosting.user_id).where(
                        StaffPosting.user_id.in_(same),
                        StaffPosting.authority.in_(("head", "deputy")),
                        *valid_dates(StaffPosting, kyiv_day()),
                    )
                )
            )
            permitted |= same - chiefs
        query = query.where(User.id.in_(permitted))
    return [
        {
            "id": row.id,
            "first_name": row.first_name,
            "last_name": row.last_name,
            "username": row.username,
        }
        for row in await db.scalars(
            query.order_by(User.last_name, User.first_name, User.id)
        )
    ]


async def validate_recipient(db, key):
    if key and not await db.scalar(
        select(User.id).where(
            User.id == key,
            User.is_active.is_(True),
            User.is_archived.is_(False),
            User.role.in_((UserRole.admin, UserRole.psychologist)),
        )
    ):
        raise HTTPException(422, "Оберіть чинного фахівця для супервізії або навчання")
