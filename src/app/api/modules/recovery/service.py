from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import lazyload

from app.api.modules.care.routes import person_access
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventParticipant
from app.api.modules.recovery.models import RecoveryRecord
from app.api.modules.selection.routes import leader
from app.api.modules.users.enums import UserRole
from app.settings import get_config


async def access(uow, event, user):
    if event.activity_type != ActivityType.RECOVERY:
        raise HTTPException(409, "Оберіть захід відновлення")
    if not leader(user) and (
        user.role != UserRole.psychologist
        or (user.id != event.psychologist_id and not event.is_assigned_to(user.id))
    ):
        raise HTTPException(403, "Немає професійного доступу до цієї зустрічі")
    if event.respondent_id:
        await person_access(uow, event.respondent_id, user)


def view(record, event):
    data = record.data if record else {}
    return {
        "revision": record.revision if record else 0,
        "data": data,
        "history": record.changes if record else [],
        "actual_count": event.actual_count,
        "full_roster": event.actual_count is not None
        and len(data.get("confirmed", [])) == event.actual_count,
        "can_write": get_config().recovery_writes_enabled
        and not event.is_archived
        and event.status != EventStatus.CANCELLED,
    }


async def store(uow, event, user, body, *, complete=False, actual=None):
    await access(uow, event, user)
    if (
        not get_config().recovery_writes_enabled
        or event.is_archived
        or event.status == EventStatus.CANCELLED
    ):
        raise HTTPException(409, "Профіль доступний для перегляду")
    record = await uow.session.get(RecoveryRecord, event.id)
    data = body.model_dump(mode="json", exclude={"revision", "reason", "actual_count"})
    data["confirmed"] = sorted(data["confirmed"])
    invited = {str(p.user_id) for p in event.participants}
    if event.respondent_id:
        invited.add(str(event.respondent_id))
    if not set(data["confirmed"]).issubset(invited):
        raise HTTPException(422, "Оберіть присутніх зі списку заходу")
    if data["confirmed"] and not complete and event.status != EventStatus.COMPLETED:
        raise HTTPException(422, "Підтвердьте присутність під час завершення зустрічі")
    if (
        event.respondent_id
        and not event.participants
        and actual is not None
        and (complete or event.status == EventStatus.COMPLETED)
    ):
        if actual > 1:
            raise HTTPException(422, "Для індивідуальної зустрічі вкажіть 0 або 1")
        data["confirmed"] = [str(event.respondent_id)] if actual else []
    if (actual is not None and len(data["confirmed"]) > actual) or (
        data["confirmed"] and actual is None
    ):
        raise HTTPException(
            422, "Вкажіть фактичну кількість з урахуванням підтверджених осіб"
        )
    if (
        record
        and data == record.data
        and actual == event.actual_count
        and (not complete or record.changes[-1].get("actual_count") == actual)
    ):
        return record
    if body.revision != (record.revision if record else 0):
        raise HTTPException(409, "Профіль змінився. Оновіть дані")
    if event.status == EventStatus.COMPLETED and not complete and not body.reason:
        raise HTTPException(422, "Вкажіть підставу уточнення після завершення")
    if not record:
        record = RecoveryRecord(event_id=event.id, revision=0, data={}, changes=[])
        uow.session.add(record)
    record.revision += 1
    record.data = data
    record.changes = [
        *record.changes,
        {
            "revision": record.revision,
            "date": datetime.now(UTC).isoformat(),
            "author": str(user.id),
            "reason": body.reason,
            "snapshot": data,
            "actual_count": actual,
        },
    ]
    return record


def attended(event, data):
    """Named facts for this meeting; invitations alone do not establish attendance."""
    if event.actual_count == 0:
        return set()
    if data is not None:
        return {UUID(value) for value in data.get("confirmed", [])}
    return {event.respondent_id} if event.respondent_id else set()


def completed_meetings():
    return (
        select(Event, RecoveryRecord.data)
        .options(lazyload("*"))
        .outerjoin(RecoveryRecord, RecoveryRecord.event_id == Event.id)
        .where(
            Event.activity_type == ActivityType.RECOVERY,
            Event.status == EventStatus.COMPLETED,
        )
    )


def involving(query, person_id):
    return query.where(
        or_(
            Event.respondent_id == person_id,
            Event.participants.any(EventParticipant.user_id == person_id),
        )
    )
