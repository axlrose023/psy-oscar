import hashlib
import json
from datetime import UTC, date, datetime

from fastapi import HTTPException
from sqlalchemy import and_, func, select, update

from app.api.common.dates import kyiv_day
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventHistory, ScheduleChange
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import current_assignment
from app.settings import get_config

DUE_STATES = (EventStatus.DRAFT, EventStatus.PLANNED, EventStatus.POSTPONED)


def performer_ids(event):
    return [a.user_id for a in event.assignees] or [event.psychologist_id]


def slot(event):
    return {
        "date": event.date.isoformat(),
        "start": event.start_time.isoformat() if event.start_time else None,
        "end": event.end_time.isoformat() if event.end_time else None,
        "deadline": event.execution_deadline.isoformat()
        if event.execution_deadline
        else None,
        "status": str(event.status),
        "archived": event.is_archived,
        **(
            {
                "additional_work": event.extra_work,
                "recipient": str(event.specialist_recipient_id)
                if event.specialist_recipient_id
                else None,
                "attendance": event.actual_count,
            }
            if event.activity_type == ActivityType.OTHER
            else {}
        ),
        "staff": sorted(str(i) for i in performer_ids(event)),
    }


def signature(action, body):
    if body is None:
        return None
    raw = json.dumps(
        [action, body.model_dump(mode="json", exclude_unset=True)], sort_keys=True
    )
    return hashlib.sha256(raw.encode()).hexdigest()


async def previous_creation(db, actor_id, body):
    if not body.command_id:
        return None
    if db.get_bind().dialect.name == "postgresql":
        lock_key = hashlib.sha256(actor_id.bytes + body.command_id.bytes).digest()
        await db.execute(
            select(
                func.pg_advisory_xact_lock(
                    int.from_bytes(lock_key[:8], "big", signed=True)
                )
            )
        )
    record = (
        await db.execute(
            select(EventHistory.event_id, ScheduleChange.fingerprint)
            .join(ScheduleChange)
            .where(
                ScheduleChange.author_id == actor_id,
                ScheduleChange.command_id == body.command_id,
                EventHistory.event_type == "created",
            )
        )
    ).one_or_none()
    if not record:
        return None
    if record.fingerprint != signature("created", body):
        raise HTTPException(
            409, "Цю команду вже використано для створення іншого заходу"
        )
    return record.event_id


async def checked_command(db, event, user, action, body):
    if body and body.command_id:
        old = await db.scalar(
            select(ScheduleChange)
            .join(EventHistory)
            .where(
                EventHistory.event_id == event.id,
                ScheduleChange.command_id == body.command_id,
            )
        )
        if old:
            if old.author_id == user.id and old.fingerprint == signature(action, body):
                return True
            raise HTTPException(409, "Цю команду вже використано. Оновіть картку")
    if (
        body
        and body.expected_revision is not None
        and body.expected_revision != event.schedule_revision
    ):
        raise HTTPException(
            409,
            f"Запис змінився ({event.date}, {STATE_NAMES[event.status]}). Оновіть картку",
        )
    return False


STATE_NAMES = {
    "draft": "чернетка",
    "planned": "заплановано",
    "completed": "проведено",
    "postponed": "перенесено",
    "cancelled": "скасовано",
    "overdue": "прострочено",
}


def due_condition(instant):
    return and_(
        Event.is_controlled.is_(True),
        Event.is_archived.is_(False),
        Event.execution_deadline <= instant,
        Event.status.in_(DUE_STATES),
    )


async def mark_due(db, instant=None, condition=None):
    stmt = update(Event).where(due_condition(instant or datetime.now(UTC)))
    if condition is not None:
        stmt = stmt.where(condition)
    ids = list(
        (
            await db.scalars(
                stmt.values(status=EventStatus.OVERDUE).returning(Event.id)
            )
        ).all()
    )
    for eid in ids:
        db.add(
            EventHistory(
                event_id=eid,
                changed_by_id=None,
                event_type="overdue",
                description="Автоматично позначено як прострочений",
            )
        )
    return len(ids)


async def date_warnings(db, user, day: date, person_id):
    config = get_config()
    key = day.isoformat()
    notes = []
    if key not in config.planning_workdays:
        if key in config.planning_holidays:
            notes.append(
                {"kind": "holiday", "text": "Неробочий день за календарем організації."}
            )
        elif day.weekday() >= 5:
            notes.append({"kind": "weekend", "text": "Дата припадає на вихідний день."})
    if person_id:
        today = kyiv_day()
        a = RespondentAssignment
        query = select(User.birth_date).where(User.id == person_id)
        if user.id not in config.care_leaders or user.role.value != "admin":
            query = query.where(
                select(a.id)
                .where(
                    a.respondent_id == person_id,
                    a.psychologist_id == user.id,
                    *current_assignment(today),
                )
                .exists()
            )
        birthday = await db.scalar(query)
        if birthday and (birthday.month, birthday.day) == (day.month, day.day):
            notes.append(
                {
                    "kind": "birthday",
                    "text": "На цю дату припадає день народження респондента.",
                }
            )
    return notes
