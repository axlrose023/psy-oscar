"""Organizer data shared by both psychologist desktops."""

from datetime import timedelta
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.modules.care.routes import staff
from app.api.modules.events.enums import EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import StaffPosting, User
from app.api.modules.users.services.professional_access import (
    subordinate_ids,
    valid_dates,
)
from app.api.modules.workspace.models import PersonalNote
from app.database.uow import UnitOfWork

router = APIRouter(route_class=DishkaRoute)


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=0, le=2_147_483_647)
    text: str = Field(max_length=5_000_000)


def require_author(user, author_id):
    if user.is_archived or user.id != author_id:
        raise HTTPException(403, "Цей органайзер доступний лише його власнику")


@router.get("/organizer/{author_id}/note", response_model=Note)
async def read_note(author_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    require_author(user, author_id)
    row = await uow.session.get(PersonalNote, user.id)
    return row or Note(version=0, text="")


@router.put("/organizer/{author_id}/note", response_model=Note)
async def save_note(
    author_id: UUID, body: Note, uow: FromDishka[UnitOfWork], user: User = staff
):
    require_author(user, author_id)
    db = uow.session
    if "\x00" in body.text:
        raise HTTPException(422, "Вилучіть нульовий символ із тексту нотаток")
    # Keep the key even when clearing a note, so an old browser cannot recreate it.
    if body.version:
        version = await db.scalar(
            update(PersonalNote)
            .where(
                PersonalNote.author_id == author_id,
                PersonalNote.version == body.version,
            )
            .values(text=body.text, version=PersonalNote.version + 1)
            .returning(PersonalNote.version)
        )
        if version:
            await db.commit()
            return Note(text=body.text, version=version)
    else:
        db.add(PersonalNote(author_id=author_id, version=1, text=body.text))
        try:
            await db.commit()
            return Note(text=body.text, version=1)
        except IntegrityError:
            await db.rollback()
    current = await db.get(PersonalNote, author_id)
    if current and current.version == body.version + 1 and current.text == body.text:
        return current
    raise HTTPException(409, "Нотатки змінилися в іншому вікні. Звірте обидва тексти.")


@router.get("/organizer/{author_id}/activity")
async def activity(author_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    require_author(user, author_id)
    db = uow.session
    day = kyiv_day()
    week = day - timedelta(days=day.weekday())
    month = day.replace(day=1)
    year = month.replace(month=1)
    scope = await subordinate_ids(db, user, day)
    team = scope is None or bool(scope)
    # An event may name the same person as both primary and additional performer.
    completed = (
        Event.status == EventStatus.COMPLETED,
        Event.date.between(min(week, year), day),
    )
    primary = select(
        Event.id, Event.psychologist_id.label("staff_id"), Event.date
    ).where(*completed)
    additional = (
        select(Event.id, EventAssignee.user_id, Event.date)
        .join(EventAssignee, EventAssignee.event_id == Event.id)
        .where(*completed)
    )
    if scope is not None:
        scope = scope | {author_id}
        primary = primary.where(Event.psychologist_id.in_(scope))
        additional = additional.where(EventAssignee.user_id.in_(scope))
    work = primary.union(additional).subquery()
    name = func.coalesce(func.nullif(User.last_name, ""), User.username)
    query = (
        select(
            User.id,
            User.last_name,
            User.first_name,
            User.patronymic,
            User.username,
            func.count(work.c.id).filter(work.c.date == day).label("day"),
            func.count(work.c.id).filter(work.c.date >= week).label("week"),
            func.count(work.c.id).filter(work.c.date >= month).label("month"),
            func.count(work.c.id).filter(work.c.date >= year).label("year"),
        )
        .outerjoin(work, work.c.staff_id == User.id)
        .where(
            User.is_active.is_(True),
            User.is_archived.is_(False),
            User.role.in_((UserRole.psychologist, UserRole.admin)),
        )
        .group_by(User.id)
        .order_by(name, User.first_name, User.id)
    )
    if scope is not None:
        query = query.where(User.id.in_(scope))
    else:
        query = query.where(
            or_(
                User.role == UserRole.psychologist,
                User.id == author_id,
                User.id.in_(
                    select(StaffPosting.user_id).where(*valid_dates(StaffPosting, day))
                ),
                work.c.id.is_not(None),
            )
        )
    items = [
        {
            "id": row.id,
            "name": " ".join(
                filter(None, (row.last_name, row.first_name, row.patronymic))
            )
            or row.username,
            "day": row.day,
            "week": row.week,
            "month": row.month,
            "year": row.year,
        }
        for row in await db.execute(query)
    ]
    return {"as_of": day, "items": items, "team": team}
