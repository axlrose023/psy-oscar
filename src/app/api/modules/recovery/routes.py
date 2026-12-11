from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select

from app.api.modules.care.routes import person_access, private_response, staff
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.manager import EventManager
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.recovery.models import RecoveryRecord
from app.api.modules.recovery.schema import RecoveryCorrection
from app.api.modules.recovery.service import (
    access,
    addresses,
    attended,
    completed_meetings,
    involving,
    store,
    view,
)
from app.api.modules.selection.routes import leader
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])


@router.get("/options")
async def options(
    uow: FromDishka[UnitOfWork], person: UUID | None = None, user: User = staff
):
    if person:
        await person_access(uow, person, user)
    allowed = user.role == UserRole.psychologist or leader(user)
    return {"can_write": allowed and get_config().recovery_writes_enabled}


@router.get("/{event_id}")
async def detail(event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    e = await EventManager(uow)._get_event_or_404(event_id)
    await access(uow, e, user)
    return view(await uow.session.get(RecoveryRecord, event_id), e)


@router.put("/{event_id}")
async def update(
    event_id: UUID,
    body: RecoveryCorrection,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    e = await EventManager(uow)._get_event_for_update(event_id)
    actual = e.actual_count
    if "actual_count" in body.model_fields_set and body.actual_count != actual:
        if e.status != EventStatus.COMPLETED or body.actual_count is None:
            raise HTTPException(422, "Фактичну кількість уточнюють після завершення")
        actual = body.actual_count
    record = await store(uow, e, user, body, actual=actual)
    e.actual_count = actual
    await uow.commit()
    return view(record, e)


@router.get("/people/{person_id}")
async def history(person_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    await person_access(uow, person_id, user)
    query = involving(completed_meetings(), person_id)
    planned = select(Event.id, Event.date, Event.content, Event.status).where(
        Event.activity_type == ActivityType.RECOVERY,
        Event.status.in_(
            [
                EventStatus.DRAFT,
                EventStatus.PLANNED,
                EventStatus.POSTPONED,
                EventStatus.OVERDUE,
            ]
        ),
        Event.is_archived.is_(False),
        addresses(person_id),
    )
    if not leader(user):
        responsible = or_(
            Event.psychologist_id == user.id,
            Event.assignees.any(EventAssignee.user_id == user.id),
        )
        query = query.where(responsible)
        planned = planned.where(responsible)
    upcoming = await uow.session.execute(planned.order_by(Event.date, Event.id))
    rows = (
        await uow.session.execute(query.order_by(Event.date.desc(), Event.id))
    ).all()
    return {
        "can_create": get_config().recovery_writes_enabled,
        "upcoming": [
            {
                "id": key,
                "date": day,
                "label": title or "Зустріч відновлення",
                "status": state,
            }
            for key, day, title, state in upcoming
        ],
        "items": [
            {
                "id": event.id,
                "date": event.date,
                "label": (data or {}).get("method")
                or event.content
                or "Зустріч відновлення",
            }
            for event, data in rows
            if person_id in attended(event, data)
        ],
    }
