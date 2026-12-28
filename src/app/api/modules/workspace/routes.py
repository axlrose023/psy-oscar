"""The psychologist's day and current caseload are projections of professional records."""

import base64
import hashlib
import json
from datetime import UTC, datetime, timedelta
from datetime import date as Date
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import String, case, cast, func, or_, select, true, tuple_
from sqlalchemy.orm import aliased

from app.api.common.dates import kyiv_day
from app.api.modules.care.models import CareVisit
from app.api.modules.care.routes import private_response, staff
from app.api.modules.events.calendar_access import peers
from app.api.modules.events.enums import EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.events.schedule import due_condition
from app.api.modules.tasks.models import Task, TaskAssignee
from app.api.modules.users.gateway import matches_person
from app.api.modules.users.models import (
    ProfessionalMandate,
    RespondentAssignment,
    StaffPosting,
    User,
)
from app.api.modules.users.services.professional_access import (
    current_assignment,
    process_workspace,
    subordinate_ids,
    valid_dates,
)
from app.api.modules.workspace.drafts import router as drafts_router
from app.api.modules.workspace.organizer import router as organizer_router
from app.database.uow import UnitOfWork

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])


router.include_router(drafts_router)
router.include_router(organizer_router)


class Card(BaseModel):
    id: UUID
    label: str


class Caseload(BaseModel):
    as_of: Date
    scope: Literal["mine", "unit", "centre"]
    coverage_status: Literal[
        "confirmed", "personal_only", "confirmed_postings", "current_only"
    ]
    total: int | None
    items: list[Card]
    next_cursor: str | None
    previous_cursor: str | None = None


class DayRow(BaseModel):
    kind: Literal["event", "visit", "task", "basis"]
    id: UUID
    label: str
    state: str
    due_on: Date | None = None
    start: str | None = None
    source: str
    control: bool = False


class Day(BaseModel):
    date: Date
    items: list[DayRow]
    total: int
    page: int
    can_register_basis: bool
    overdue_total: int


async def permitted(uow, user):
    if not await process_workspace(uow.session, user):
        raise HTTPException(403, "Робочий простір недоступний")


def cursor_for(key, last):
    return base64.urlsafe_b64encode(json.dumps([key, *last]).encode()).decode()


def read_cursor(key, token):
    try:
        fingerprint, name, person = json.loads(base64.urlsafe_b64decode(token))
        if fingerprint != key or not isinstance(name, str):
            raise ValueError
        return name, UUID(person)
    except (ValueError, TypeError, UnicodeError) as err:
        raise HTTPException(
            422, "Поверніться до першої сторінки вибраного списку"
        ) from err


@router.get("/caseload", response_model=Caseload)
async def caseload(
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    as_of: Date | None = None,
    mine: bool = False,
    cursor: str | None = Query(None, max_length=1500),
    limit: int = Query(50, ge=1, le=100),
    search: str = Query("", max_length=160),
):
    await permitted(uow, user)
    db = uow.session
    today = kyiv_day()
    day = as_of or today
    if day > today:
        raise HTTPException(422, "Оберіть сьогоднішню або попередню дату")
    leaders = await subordinate_ids(db, user, today)
    colleagues = await peers(db, user)
    scope = (
        "mine"
        if mine or leaders is not None and not colleagues and not leaders
        else "centre"
        if leaders is None
        else "unit"
    )
    status = (
        "personal_only"
        if scope == "mine" and not mine
        else "confirmed_postings"
        if scope == "centre"
        else "confirmed"
    )
    result = Caseload(
        as_of=day,
        scope=scope,
        coverage_status=status,
        total=None,
        items=[],
        next_cursor=None,
    )
    if day != today:
        result.coverage_status = "current_only"
        return result
    a = RespondentAssignment
    roster = select(a.respondent_id).where(
        *current_assignment(day), cast(a.scopes, String).contains('"pss"')
    )
    if scope == "mine":
        roster = roster.where(a.psychologist_id == user.id)
    elif scope == "centre":
        roster = roster.where(
            a.psychologist_id.in_(
                select(StaffPosting.user_id).where(*valid_dates(StaffPosting, today))
            )
        )
    else:
        roster = roster.where(a.psychologist_id.in_(leaders | colleagues))
    name = func.coalesce(func.nullif(User.last_name, ""), User.username)
    criteria = [User.id.in_(roster), User.is_archived.is_(False)]
    term = " ".join(search.split())
    if term:
        criteria.append(matches_person(term))
    key = hashlib.sha256(f"{user.id}|{day}|{scope}|{term}".encode()).hexdigest()[:20]
    eligible = (
        select(
            User.id,
            User.username,
            User.last_name,
            User.first_name,
            User.patronymic,
            name.label("sort_name"),
        )
        .where(*criteria)
        .cte("eligible")
    )
    size = select(func.count().label("size")).select_from(eligible).subquery()
    listing = select(eligible)
    backward = bool(cursor and cursor.startswith("before."))
    if cursor:
        anchor = read_cursor(key, cursor.removeprefix("before."))
        position = tuple_(eligible.c.sort_name, eligible.c.id)
        listing = listing.where(position < anchor if backward else position > anchor)
    def order(columns):
        return (columns.sort_name.desc(), columns.id.desc()) if backward else (columns.sort_name, columns.id)
    part = listing.order_by(*order(eligible.c)).limit(limit + 1).subquery()
    rows = (await db.execute(
        select(part, size.c.size)
        .select_from(size.outerjoin(part, true()))
        .order_by(*order(part.c))
    )).all()
    result.total = rows[0].size
    people = [row for row in rows if row.id is not None]
    more = len(people) > limit
    people = people[:limit]
    if backward:
        people.reverse()
    result.items = [
        Card(
            id=row.id,
            label=" ".join(
                filter(None, [row.last_name, row.first_name, row.patronymic])
            )
            or row.username,
        )
        for row in people
    ]
    if people and (more if backward else cursor):
        first = people[0]
        result.previous_cursor = "before." + cursor_for(key, [first.sort_name, str(first.id)])
    if people and (backward or more):
        last = people[-1]
        result.next_cursor = cursor_for(key, [last.sort_name, str(last.id)])
    return result


@router.get("/day", response_model=Day)
async def workday(
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    date: Date | None = None,
    view: Literal["day", "week", "overdue", "tasks", "basis"] = "day",
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
):
    await permitted(uow, user)
    db = uow.session
    day = date or kyiv_day()
    covered = await subordinate_ids(db, user, kyiv_day())
    can_register = covered is None or bool(covered - {user.id})
    own_event = or_(
        Event.psychologist_id == user.id,
        Event.assignees.any(EventAssignee.user_id == user.id),
    )
    # The same cutoff as the scheduler, including events it hasn't processed yet.
    # Reading a dashboard must never write history or commit a status change.
    due = due_condition(datetime.now(UTC))
    overdue = or_(Event.status == EventStatus.OVERDUE, due)
    result = Day(
        date=day,
        page=page,
        total=0,
        items=[],
        can_register_basis=can_register,
        overdue_total=await db.scalar(
            select(func.count(Event.id)).where(
                own_event, Event.is_archived.is_(False), overdue
            )
        ),
    )
    if view == "tasks":
        visibility = [
            Task.created_by_id == user.id,
            Task.assignees.any(TaskAssignee.user_id == user.id),
        ]
        if covered is None:
            visibility.append(Task.status == "under_review")
        elif can_register:
            visibility.append(
                (Task.status == "under_review")
                & Task.assignees.any(TaskAssignee.user_id.in_(covered - {user.id}))
                & ~Task.assignees.any(TaskAssignee.user_id.not_in(covered))
            )
        queued = (
            select(Task.id, Task.title, Task.status, Task.deadline, Task.parent_task_id)
            .where(or_(*visibility), Task.status != "completed")
            .cte("queued_tasks")
        )
        parent = queued.alias("queued_parent")
        q = select(queued.c.id, queued.c.title, queued.c.status, queued.c.deadline).where(
            ~select(parent.c.id).where(parent.c.id == queued.c.parent_task_id).exists()
        )
        result.total = await db.scalar(select(func.count()).select_from(q.subquery()))
        if result.total <= (page - 1) * limit:
            return result
        for key, title, status, deadline in await db.execute(
            q.order_by(queued.c.deadline.asc().nulls_last(), queued.c.id)
            .offset((page - 1) * limit)
            .limit(limit)
        ):
            if deadline and deadline.tzinfo is None:
                deadline = deadline.replace(tzinfo=UTC)
            result.items.append(
                DayRow(
                    kind="task",
                    id=key,
                    label=title,
                    state=status,
                    due_on=deadline.astimezone(ZoneInfo("Europe/Kyiv")).date() if deadline else None,
                    source="task",
                )
            )
        return result
    a = RespondentAssignment
    own_people = select(a.respondent_id).where(
        a.psychologist_id == user.id,
        *current_assignment(),
        cast(a.scopes, String).contains('"pss"'),
    )
    g = ProfessionalMandate
    grant_plans = select(g.plan_id).where(
        g.recipient_id == user.id,
        g.revoked_at.is_(None),
        g.applied_at.is_not(None),
        *valid_dates(g, kyiv_day()),
    )
    visit_access = (
        or_(
            Event.respondent_id.in_(own_people),
            (Event.psychologist_id == user.id) & CareVisit.plan_id.in_(grant_plans),
        )
        if covered is not None
        else True
    )
    visit_key = case((visit_access, CareVisit.event_id), else_=None)
    person = aliased(User)
    q = (
        select(
            Event.id,
            Event.date,
            Event.start_time,
            Event.activity_type,
            Event.status,
            due,
            Event.content,
            person.last_name,
            person.first_name,
            person.username,
            visit_key,
            case(
                (visit_access, CareVisit.initial_request["control_reason"].as_string().is_not(None)),
                else_=False,
            ),
        )
        .outerjoin(CareVisit, CareVisit.event_id == Event.id)
        .outerjoin(person, person.id == Event.respondent_id)
        .where(Event.is_archived.is_(False))
    )
    if view == "basis":
        if not can_register:
            raise HTTPException(403, "Підстави реєструє керівник підрозділу")
        q = q.where(
            CareVisit.occurred <= day,
            Event.status == EventStatus.COMPLETED,
            func.coalesce(CareVisit.details["basis"].as_string(), "") == "",
            person.is_archived.is_(False),
        )
        if covered is not None:
            q = q.where(Event.psychologist_id.in_(covered - {user.id}))
    else:
        q = q.where(own_event)
        if view == "overdue":
            q = q.where(overdue)
        else:
            q = q.where(
                Event.date.between(
                    day, day + timedelta(days=6) if view == "week" else day
                )
            )
    result.total = (
        result.overdue_total
        if view == "overdue"
        else await db.scalar(select(func.count()).select_from(q.subquery()))
    )
    if result.total <= (page - 1) * limit:
        return result
    for (
        key,
        when,
        start,
        activity,
        status,
        is_due,
        content,
        last,
        first,
        username,
        visit,
        control,
    ) in await db.execute(
        q.order_by(Event.date, Event.start_time.asc().nulls_last(), Event.id)
        .offset((page - 1) * limit)
        .limit(limit)
    ):
        kind = "basis" if view == "basis" else "visit" if visit else "event"
        title = (
            (" ".join(filter(None, [last, first])) or username)
            if kind in ("basis", "visit")
            else content
        )
        result.items.append(
            DayRow(
                kind=kind,
                id=key,
                label=title or "",
                state=EventStatus.OVERDUE if is_due else status,
                due_on=when,
                start=start.strftime("%H:%M") if start else None,
                source=activity,
                control=kind == "visit" and bool(control),
            )
        )
    return result
