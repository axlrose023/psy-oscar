import hashlib
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.events.services.event import EventService
from app.api.modules.testing.training.models import (
    ScheduledTopic,
    TrainingFeedback,
    TrainingHistory,
    TrainingPlan,
    TrainingRecord,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import current_assignment
from app.settings import get_config


def event_visibility(user):
    if user.role == UserRole.admin:
        return True
    return or_(
        Event.psychologist_id == user.id,
        exists(
            select(EventAssignee.event_id).where(
                EventAssignee.event_id == Event.id, EventAssignee.user_id == user.id
            )
        ),
    )


def visible_plan_ids(user):
    def ids(model):
        return (
            select(model.plan_id)
            .join(Event, Event.id == model.event_id)
            .where(Event.activity_type == ActivityType.PPSP, event_visibility(user))
        )

    scheduled = ids(ScheduledTopic).where(
        ~exists(
            select(TrainingRecord.event_id).where(
                TrainingRecord.event_id == ScheduledTopic.event_id
            )
        )
    )
    return ids(TrainingRecord).union(scheduled)


def label(person):
    return (
        " ".join(filter(None, [person.last_name, person.first_name, person.patronymic]))
        or person.username
    )


def plan_in_use(plan_id):
    return or_(
        exists().where(ScheduledTopic.plan_id == plan_id),
        exists().where(TrainingRecord.plan_id == plan_id),
    )


class TrainingService:
    def __init__(self, questionnaires):
        self.q = questionnaires
        self.db = questionnaires.db

    async def event(self, id, user):
        event = await EventService(self.q.uow).get_event(id, user)
        if event.activity_type != ActivityType.PPSP:
            raise HTTPException(
                400, "Облік ППсП доступний лише для відповідного напряму заходу"
            )
        return event

    async def units(self, user: User) -> list[str]:
        sessions = (
            select(func.coalesce(TrainingRecord.unit, Event.target_unit).label("name"))
            .select_from(Event)
            .outerjoin(TrainingRecord, TrainingRecord.event_id == Event.id)
            .where(Event.activity_type == ActivityType.PPSP, event_visibility(user))
        )
        plans = select(TrainingPlan.unit)
        people = select(User.department).where(
            User.role == UserRole.respondent, User.is_archived.is_(False)
        )
        if user.role != UserRole.admin:
            plans = plans.where(
                or_(
                    TrainingPlan.owner_id == user.id,
                    TrainingPlan.id.in_(visible_plan_ids(user)),
                )
            )
            people = people.where(
                User.id.in_(
                    select(RespondentAssignment.respondent_id).where(
                        RespondentAssignment.psychologist_id == user.id,
                        *current_assignment(),
                    )
                )
            )
        units = sessions.union(plans, people).subquery()
        return list(
            await self.db.scalars(
                select(units.c.name)
                .where(func.trim(units.c.name) != "")
                .order_by(units.c.name)
            )
        )

    async def plans(self, year, user):
        rows = (
            await self.db.execute(
                select(TrainingPlan, plan_in_use(TrainingPlan.id))
                .where(TrainingPlan.year == year)
                .order_by(TrainingPlan.unit, TrainingPlan.topic)
            )
        ).all()
        assigned_plans = set(await self.db.scalars(visible_plan_ids(user)))
        return [
            {
                "id": r.id,
                "year": r.year,
                "unit": r.unit,
                "topic": r.topic,
                "planned_units": r.planned_units,
                "unit_minutes": r.unit_minutes,
                "revision": r.revision,
                "can_schedule": get_config().training_extras_enabled,
                "details_locked": bool(used),
                "can_read_materials": user.role == UserRole.admin
                or r.owner_id == user.id
                or r.id in assigned_plans,
                "can_edit": user.role == UserRole.admin or r.owner_id == user.id,
            }
            for r, used in rows
        ]

    async def create_plan(self, body, user):
        spec = body.model_dump()
        key = hashlib.sha256(
            f"{body.year}/{body.unit.casefold()}/{body.topic.casefold()}/{body.unit_minutes}".encode()
        ).hexdigest()
        row = TrainingPlan(**spec, owner_id=user.id, plan_key=key)
        self.db.add(row)
        try:
            await self.db.flush()
            self.db.add(
                TrainingHistory(
                    plan_id=row.id,
                    actor_id=user.id,
                    changes={
                        "action": "created",
                        "planned_units": str(row.planned_units),
                    },
                )
            )
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(
                409, "План для цього року, підрозділу, теми та одиниці вже існує"
            ) from None
        return {"id": row.id}

    async def detail(self, id, user):
        event = await self.event(id, user)
        record = await self.db.get(TrainingRecord, id)
        scheduled = (
            await self.db.scalar(
                select(TrainingPlan)
                .join(ScheduledTopic, ScheduledTopic.plan_id == TrainingPlan.id)
                .where(ScheduledTopic.event_id == id)
            )
            if not record
            else None
        )
        matches = bool(
            scheduled
            and (scheduled.year, scheduled.topic, scheduled.unit)
            == (event.date.year, event.content, event.target_unit)
        )
        ids = [p.user_id for p in event.participants]
        if event.respondent_id:
            ids.append(event.respondent_id)
        people = (
            (await self.db.scalars(select(User).where(User.id.in_(ids)))).all()
            if ids
            else []
        )
        stored = record.attendance if record else []
        attendance = {a["respondent_id"]: a for a in stored}
        for p in people:
            attendance.setdefault(
                str(p.id),
                {
                    "respondent_id": str(p.id),
                    "name": label(p),
                    "rank": p.military_rank,
                    "status": "planned",
                    "credited_units": None,
                    "result": None,
                },
            )
        invited = {str(i) for i in ids}
        return {
            "event_id": event.id,
            "date": event.date,
            "start_time": event.start_time,
            "end_time": event.end_time,
            "event_status": event.status,
            "can_write": not event.is_archived
            and event.status != EventStatus.CANCELLED,
            "planned_count": event.planned_count,
            "actual_count": event.actual_count,
            "needs_update": bool(record and record.session_date != event.date),
            "revision": record.revision if record else 0,
            "recorded": record is not None,
            "plan_review": bool(scheduled and not matches)
            or bool(
                record
                and record.plan_id
                and record.session_date.year != event.date.year
            ),
            "plan_id": record.plan_id if record else scheduled.id if matches else None,
            "unit": record.unit if record else event.target_unit or "",
            "topic": record.topic if record else event.content or "",
            "method": record.method if record else "",
            "location": record.location if record else "",
            "leaders": [
                {"id": p.id, "name": label(p)}
                for p in {
                    p.id: p
                    for p in [event.psychologist, *[a.user for a in event.assignees]]
                }.values()
                if p.is_active and not p.is_archived
            ],
            "leader_id": record.leader_id if record else event.psychologist_id,
            "leader_name": record.leader_name if record else label(event.psychologist),
            "unit_minutes": record.unit_minutes
            if record
            else scheduled.unit_minutes
            if matches
            else None,
            "planned_units": record.planned_units if record else None,
            "actual_units": record.actual_units if record else None,
            "session_kind": record.session_kind if record else None,
            "civilian_count": record.civilian_count if record else None,
            "attendance": [
                {**a, "invited": a["respondent_id"] in invited}
                for a in attendance.values()
            ],
        }

    async def save(self, id, body, user):
        await self.db.scalar(select(Event.id).where(Event.id == id).with_for_update())
        event = await self.event(id, user)
        if event.is_archived:
            raise HTTPException(409, "Архівне заняття доступне для перегляду")
        if event.status == EventStatus.CANCELLED:
            raise HTTPException(
                409, "Облік скасованого заняття доступний для перегляду"
            )
        record = await self.db.get(TrainingRecord, id)
        if body.plan_id:
            plan = await self.db.get(TrainingPlan, body.plan_id, with_for_update=True)
            if not plan or (
                plan.year,
                plan.unit.casefold(),
                plan.topic.casefold(),
                plan.unit_minutes,
            ) != (
                event.date.year,
                body.unit.casefold(),
                body.topic.casefold(),
                body.unit_minutes,
            ):
                raise HTTPException(
                    400, "Оберіть план відповідного року, підрозділу, теми та одиниці"
                )
        old_rows = {a["respondent_id"]: a for a in record.attendance} if record else {}
        invited = {p.user_id for p in event.participants} | (
            {event.respondent_id} if event.respondent_id else set()
        )
        attendance = []
        for item in body.attendance:
            old = old_rows.get(str(item.respondent_id))
            if item.respondent_id not in invited and not old:
                raise HTTPException(400, "Спочатку додайте учасника до заходу")
            p = await self.db.get(User, item.respondent_id)
            if not p or p.role != UserRole.respondent:
                raise HTTPException(400, "Учасника не знайдено")
            attendance.append(
                {
                    **item.model_dump(mode="json"),
                    "name": old["name"] if old else label(p),
                    "rank": old.get("rank") if old else p.military_rank,
                }
            )
        # Removed invitees with a recorded outcome remain part of the historical attendance.
        supplied = {a["respondent_id"] for a in attendance}
        attendance.extend(a for key, a in old_rows.items() if key not in supplied)
        values = body.model_dump(exclude={"revision", "attendance"})
        if record and "session_kind" not in body.model_fields_set:
            values["session_kind"] = record.session_kind
        if record and "civilian_count" not in body.model_fields_set:
            values["civilian_count"] = record.civilian_count
        if body.leader_id:
            if record and record.leader_id == body.leader_id:
                values["leader_name"] = record.leader_name
            else:
                allowed = [event.psychologist, *[a.user for a in event.assignees]]
                leader = next(
                    (
                        p
                        for p in allowed
                        if p.id == body.leader_id and p.is_active and not p.is_archived
                    ),
                    None,
                )
                if not leader:
                    raise HTTPException(
                        422, "Оберіть відповідального або виконавця цього заняття"
                    )
                values["leader_name"] = label(leader)
        elif (
            record
            and "leader_id" not in body.model_fields_set
            and record.leader_name == body.leader_name
        ):
            values["leader_id"] = record.leader_id
        values.update(
            attendance=attendance, session_date=event.date, revision=body.revision + 1
        )
        if (
            event.status == EventStatus.COMPLETED
            and event.actual_count is not None
            and sum(a["status"] == "present" for a in attendance)
            + (values.get("civilian_count") or 0)
            > event.actual_count
        ):
            raise HTTPException(422, "Перевірте фактичну кількість учасників у заході")
        feedback = await self.db.get(TrainingFeedback, id) if record else None
        if feedback:
            present = sum(a["status"] == "present" for a in attendance)
            if (
                max(
                    sum(feedback.topic_counts.values()),
                    sum(feedback.leader_counts.values()),
                )
                > present
            ):
                raise HTTPException(
                    409, "Кількість присутніх менша за кількість уже зібраних оцінок"
                )
        before = {key: getattr(record, key) for key in values} if record else None
        if record:
            result = await self.db.execute(
                update(TrainingRecord)
                .where(
                    TrainingRecord.event_id == id,
                    TrainingRecord.revision == body.revision,
                )
                .values(**values)
                .execution_options(synchronize_session=False)
            )
            if result.rowcount != 1:
                await self.db.rollback()
                raise HTTPException(
                    409, "Облік змінено. Оновіть дані перед збереженням"
                )
        else:
            if body.revision != 0:
                raise HTTPException(409, "Оновіть облік заняття")
            self.db.add(TrainingRecord(event_id=id, **values))
        from fastapi.encoders import jsonable_encoder

        self.db.add(
            TrainingHistory(
                event_id=id,
                actor_id=user.id,
                changes=jsonable_encoder({"before": before, "after": values}),
            )
        )
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, "Облік уже створено. Оновіть дані") from None
        if record:
            await self.db.refresh(record)
        return await self.detail(id, user)

    async def sessions(self, date_from, date_to, page, page_size, user, unit=None):
        if date_to < date_from:
            raise HTTPException(400, "Кінець періоду має бути після початку")
        clauses = [
            event_visibility(user),
            Event.activity_type == ActivityType.PPSP,
            Event.is_archived.is_(False),
            Event.date >= date_from,
            Event.date <= date_to,
        ]
        if unit:
            clauses.append(
                func.coalesce(TrainingRecord.unit, Event.target_unit) == unit
            )
        total = await self.db.scalar(
            select(func.count())
            .select_from(Event)
            .outerjoin(TrainingRecord, TrainingRecord.event_id == Event.id)
            .where(*clauses)
        )
        rows = (
            (
                await self.db.execute(
                    select(Event, TrainingRecord)
                    .outerjoin(TrainingRecord, TrainingRecord.event_id == Event.id)
                    .where(*clauses)
                    .order_by(Event.date.desc(), Event.id.desc())
                    .limit(page_size)
                    .offset((page - 1) * page_size)
                )
            )
            .unique()
            .all()
        )
        return {
            "total": total,
            "page": page,
            "page_size": page_size,
            "items": [
                {
                    "id": e.id,
                    "date": e.date,
                    "start_time": e.start_time,
                    "end_time": e.end_time,
                    "status": e.status,
                    "title": r.topic if r else e.content,
                    "unit": r.unit if r else e.target_unit,
                    "recorded": r is not None,
                    "actual_units": r.actual_units if r else None,
                    "unit_minutes": r.unit_minutes if r else None,
                }
                for e, r in rows
            ],
        }

    async def edit_plan(self, id, body, user):
        row = await self.db.get(TrainingPlan, id, with_for_update=True)
        if not row:
            raise HTTPException(404, "План не знайдено")
        if user.role != UserRole.admin and row.owner_id != user.id:
            raise HTTPException(403, "План змінює його автор або адміністратор")
        if await self.db.scalar(select(plan_in_use(id))) and (
            row.year,
            row.unit,
            row.topic,
            row.unit_minutes,
        ) != (
            body.year,
            body.unit,
            body.topic,
            body.unit_minutes,
        ):
            raise HTTPException(
                409, "За планом уже ведеться облік. Можна змінити лише планові години"
            )
        key = hashlib.sha256(
            f"{body.year}/{body.unit.casefold()}/{body.topic.casefold()}/{body.unit_minutes}".encode()
        ).hexdigest()
        values = body.model_dump(exclude={"revision"})
        values.update(revision=body.revision + 1, plan_key=key)
        from fastapi.encoders import jsonable_encoder

        before = jsonable_encoder({k: getattr(row, k) for k in values})
        try:
            result = await self.db.execute(
                update(TrainingPlan)
                .where(TrainingPlan.id == id, TrainingPlan.revision == body.revision)
                .values(**values)
                .execution_options(synchronize_session=False)
            )
            if result.rowcount != 1:
                await self.db.rollback()
                raise HTTPException(409, "План змінено. Оновіть дані")
            self.db.add(
                TrainingHistory(
                    plan_id=id,
                    actor_id=user.id,
                    changes={"before": before, "after": jsonable_encoder(values)},
                )
            )
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, "План з такими реквізитами вже існує") from None
        return {"id": id}

    async def report(self, year, user, date_from=None, date_to=None):
        date_from = date_from or date(year, 1, 1)
        date_to = date_to or date(year, 12, 31)
        if date_from > date_to or date_from.year != year or date_to.year != year:
            raise HTTPException(400, "Оберіть період у межах вибраного року")
        rows = (
            (
                await self.db.execute(
                    select(TrainingRecord, Event)
                    .join(Event, TrainingRecord.event_id == Event.id)
                    .where(
                        event_visibility(user),
                        TrainingRecord.session_date >= date(year, 1, 1),
                        TrainingRecord.session_date < date(year + 1, 1, 1),
                        Event.status == EventStatus.COMPLETED,
                    )
                )
            )
            .unique()
            .all()
        )
        plans = (
            await self.db.scalars(
                select(TrainingPlan)
                .where(TrainingPlan.year == year)
                .order_by(TrainingPlan.unit, TrainingPlan.topic)
            )
        ).all()
        plan_rows = []
        for p in plans:
            visible_records = [r for r, _ in rows if r.plan_id == p.id]
            records = [r for r in visible_records if r.actual_units is not None]
            missing = sum(r.actual_units is None for r in visible_records)
            actual = sum((r.actual_units for r in records), Decimal(0))
            all_count = await self.db.scalar(
                select(func.count())
                .select_from(TrainingRecord)
                .join(Event, TrainingRecord.event_id == Event.id)
                .where(
                    TrainingRecord.plan_id == p.id,
                    Event.status == EventStatus.COMPLETED,
                    TrainingRecord.session_date >= date(year, 1, 1),
                    TrainingRecord.session_date < date(year + 1, 1, 1),
                )
            )
            visible = all_count == len(visible_records)
            complete = visible and not missing
            plan_rows.append(
                {
                    "id": p.id,
                    "unit": p.unit,
                    "topic": p.topic,
                    "unit_minutes": p.unit_minutes,
                    "planned": p.planned_units,
                    "actual": None if missing and not records else actual,
                    "limited": not visible,
                    "missing_hours": missing,
                    "remaining": max(Decimal(0), p.planned_units - actual)
                    if complete
                    else None,
                    "excess": max(Decimal(0), actual - p.planned_units)
                    if complete
                    else None,
                    "people": len(
                        {
                            a["respondent_id"]
                            for r in visible_records
                            for a in r.attendance
                            if a["status"] == "present"
                        }
                    ),
                }
            )
        individual = {}
        plan_map = {p.id: p for p in plans}
        limited = {str(p["id"]): p["limited"] for p in plan_rows}
        for r, _event in rows:
            for person in r.attendance:
                key = (
                    r.plan_id or (r.unit, r.topic),
                    person["respondent_id"],
                    r.unit_minutes,
                )
                p = plan_map.get(r.plan_id)
                entry = individual.setdefault(
                    key,
                    {
                        "respondent_id": person["respondent_id"],
                        "name": person["name"],
                        "unit": r.unit,
                        "topic": r.topic,
                        "unit_minutes": r.unit_minutes,
                        "planned": p.planned_units if p else None,
                        "credited": None,
                        "missing": False,
                        "limited": limited.get(str(r.plan_id), False),
                    },
                )
                if person["status"] == "planned":
                    entry["missing"] = True
                elif person["status"] == "absent" and entry["credited"] is None:
                    entry["credited"] = Decimal(0)
                elif person["status"] == "present":
                    if person["credited_units"] is None:
                        entry["missing"] = True
                    else:
                        entry["credited"] = (entry["credited"] or Decimal(0)) + Decimal(
                            str(person["credited_units"])
                        )
        for entry in individual.values():
            entry["remaining"] = (
                max(Decimal(0), entry["planned"] - entry["credited"])
                if entry["planned"] is not None
                and not entry["limited"]
                and not entry["missing"]
                else None
            )
        period = [(r, e) for r, e in rows if date_from <= r.session_date <= date_to]
        event_clauses = [
            event_visibility(user),
            Event.activity_type == ActivityType.PPSP,
            Event.status == EventStatus.COMPLETED,
            Event.date >= date_from,
            Event.date <= date_to,
        ]
        total_sessions = await self.db.scalar(
            select(func.count()).select_from(Event).where(*event_clauses)
        )
        unrecorded_sessions = await self.db.scalar(
            select(func.count())
            .select_from(Event)
            .where(
                *event_clauses,
                ~exists(
                    select(TrainingRecord.event_id).where(
                        TrainingRecord.event_id == Event.id
                    )
                ),
            )
        )

        def workload(records, attribute):
            groups = {}
            for record, _ in records:
                name = getattr(record, attribute)
                identity = (
                    (record.leader_id or name) if attribute == "leader_name" else name
                )
                if attribute == "topic":
                    identity = (record.unit, name)
                item = groups.setdefault(
                    (identity, record.unit_minutes),
                    {
                        "name": name,
                        **({"unit": record.unit} if attribute == "topic" else {}),
                        "unit_minutes": record.unit_minutes,
                        "sessions": 0,
                        "hours": Decimal(0),
                        "people": set(),
                        "missing_hours": 0,
                    },
                )
                item["sessions"] += 1
                if record.actual_units is None:
                    item["missing_hours"] += 1
                else:
                    item["hours"] += record.actual_units
                item["people"].update(
                    a["respondent_id"]
                    for a in record.attendance
                    if a["status"] == "present"
                )
            return [
                {
                    **v,
                    "people": len(v["people"]),
                    "hours": None
                    if v["missing_hours"] == v["sessions"]
                    else v["hours"],
                }
                for v in groups.values()
            ]

        location_coverage = {}
        for r, _ in rows:
            people = location_coverage.setdefault(r.location, set())
            people.update(
                p["respondent_id"] for p in r.attendance if p["status"] == "present"
            )
        locations = workload(rows, "location")
        for location in locations:
            location["annual_people"] = len(location_coverage[location["name"]])
        feedback_groups = {}
        visible_ids = [r.event_id for r, _ in period]
        for f in await self.db.scalars(
            select(TrainingFeedback).where(TrainingFeedback.event_id.in_(visible_ids))
        ):
            for aspect in ("topic", "leader"):
                name = getattr(f, aspect)
                key = (
                    aspect,
                    f.leader_id or name if aspect == "leader" else name,
                    f.source,
                    f.lower,
                    f.collection,
                )
                item = feedback_groups.setdefault(
                    key,
                    {
                        "aspect": aspect,
                        "name": name,
                        "source": f.source,
                        "lower": f.lower,
                        "sum": 0,
                        "count": 0,
                    },
                )
                counts = getattr(f, aspect + "_counts")
                item["sum"] += sum(
                    int(score) * count for score, count in counts.items()
                )
                item["count"] += sum(counts.values())
        for item in feedback_groups.values():
            item["mean"] = (
                round(item["sum"] / item["count"], 2) if item["count"] else None
            )
        return {
            "year": year,
            "sessions": total_sessions,
            "unrecorded_sessions": unrecorded_sessions,
            "plans": plan_rows,
            "individuals": list(individual.values()),
            "instructors": workload(period, "leader_name"),
            "locations": locations,
            "period_topics": workload(period, "topic"),
            "feedback": list(feedback_groups.values()),
            "unplanned_sessions": sum(r.plan_id is None for r, _ in period),
            "missing_hours": sum(r.actual_units is None for r, _ in period),
        }
