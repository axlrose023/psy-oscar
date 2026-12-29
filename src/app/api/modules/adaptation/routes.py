import base64
import calendar
import datetime
from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Date, Integer, case, cast, func, or_, select, text
from sqlalchemy.orm import load_only

from app.api.common.dates import kyiv_day
from app.api.common.scans import decode_scan
from app.api.modules.adaptation.access import period_access, visible_period
from app.api.modules.adaptation.models import (
    AdaptationDocument,
    AdaptationMeeting,
    AdaptationPeriod,
    AdaptationScan,
    AdaptationStage,
)
from app.api.modules.adaptation.schema import (
    Extra,
    Issue,
    PeriodEdit,
    Scan,
    StageEdit,
    StageNotes,
)
from app.api.modules.care.documents import name
from app.api.modules.care.routes import (
    available_registrars,
    commit,
    conflict,
    person_access,
    private_response,
    staff,
)
from app.api.modules.care.schema import Appointment
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event
from app.api.modules.events.schema import CreateEventRequest
from app.api.modules.events.services.event import EventService
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import (
    PersonnelCategoryFact,
    User,
)
from app.api.modules.users.services import mandates
from app.api.modules.workspace.models import discard_submitted_draft
from app.database.uow import UnitOfWork
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])


def enable_writes():
    if not get_config().adaptation_writes_enabled:
        raise HTTPException(409, "Нові записи адаптації призупинено")


write = [Depends(enable_writes)]


def shift(d, months):
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    return d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))


def month_after(db, day, months: int):
    """SQL equivalent of shift(), including the last valid day of short months."""
    if db.get_bind().dialect.name == "postgresql":
        return cast(day + text(f"interval '{months:d} months'"), Date)
    month = func.date(day, "start of month", f"+{months} months")
    last = func.strftime("%d", func.date(month, "+1 month", "-1 day"))
    ordinal = func.min(cast(func.strftime("%d", day), Integer), cast(last, Integer))
    return func.date(month, func.printf("+%d days", ordinal - 1), type_=Date)


def window(period, stage):
    if stage.completed or stage.ordinal > 2:
        return stage.starts, stage.ends
    if not period.first_contract or not period.enrolled:
        return None, None
    return (
        (period.enrolled, shift(period.enrolled, 3))
        if stage.ordinal == 1
        else (shift(period.enrolled, 10), shift(period.enrolled, 12))
    )


def status(start, end, complete, *, standard=True, today=None):
    today = today or kyiv_day()
    if complete:
        return "completed"
    if not start:
        return "unknown"
    if standard and not get_config().adaptation_calendar_confirmed:
        return "provisional"
    if end < today:
        return "overdue"
    if start <= today:
        return "due"
    return "future"


def audit(actor, fields):
    return {
        "author": str(actor.id),
        "at": datetime.datetime.now(datetime.UTC).isoformat(),
        "values": fields,
    }


async def assigned_id(uow, pid):
    current = await uow.assignments.get_all(respondent_id=pid, active_only=True)
    today = kyiv_day()
    ids = {
        a.psychologist_id
        for a in current
        if "pss" in a.scopes
        and a.start_date <= today
        and (not a.end_date or a.end_date >= today)
    }
    if len(ids) != 1:
        raise HTTPException(409, "Потрібне чинне закріплення психолога за ПсС")
    return ids.pop()


async def access(uow, period_id, user, lock=False):
    p = await uow.session.get(AdaptationPeriod, period_id, with_for_update=lock)
    if not p:
        raise HTTPException(404, "Період не знайдено")
    if await uow.session.scalar(
        select(AdaptationPeriod.id)
        .join(User, User.id == AdaptationPeriod.respondent_id)
        .where(AdaptationPeriod.id == p.id, period_access(user, kyiv_day()))
    ):
        return p
    await person_access(uow, p.respondent_id, user)
    raise HTTPException(403, "Етап веде призначений психолог")


@router.get("/periods/{period_id}")
async def read_period(period_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    p = await access(uow, period_id, user)
    return {
        **await detail(uow, p),
        "person": name(await uow.users.get_by_id(p.respondent_id)),
        **(
            await mandates.controls(uow, p, user)
            if not p.closed and get_config().adaptation_writes_enabled
            else {}
        ),
        "registrars": await available_registrars(uow, get_config().care_registrars),
        "can_write": get_config().adaptation_writes_enabled,
    }


async def stages(uow, p, *, include_notes=True):
    return (
        await uow.session.scalars(
            select(AdaptationStage)
            .options(
                load_only(
                    AdaptationStage.id,
                    AdaptationStage.ordinal,
                    AdaptationStage.reason,
                    AdaptationStage.revision,
                    AdaptationStage.starts,
                    AdaptationStage.ends,
                    AdaptationStage.completed,
                    *([AdaptationStage.notes] if include_notes else []),
                )
            )
            .where(AdaptationStage.period_id == p.id)
            .order_by(AdaptationStage.ordinal)
        )
    ).all()


async def detail(uow, p, *, include_notes=False):
    owner = await uow.users.get_by_id(p.psychologist_id)
    result = {
        "responsible": name(owner),
        "id": p.id,
        "respondent_id": p.respondent_id,
        "psychologist_id": p.psychologist_id,
        "enrolled": p.enrolled,
        "basis": p.basis,
        "first_contract": p.first_contract,
        "revision": p.revision,
        "closed": p.closed,
        "stages": [],
    }
    rows = await stages(uow, p, include_notes=include_notes)
    ids = [r.id for r in rows]
    meetings = (
        (
            await uow.session.execute(
                select(
                    AdaptationMeeting.stage_id,
                    Event.id,
                    Event.date,
                    Event.start_time,
                    Event.status,
                )
                .join(Event, Event.id == AdaptationMeeting.event_id)
                .where(AdaptationMeeting.stage_id.in_(ids))
                .order_by(Event.date, Event.start_time, Event.id)
            )
        )
        .mappings()
        .all()
    )
    docs = (
        (
            await uow.session.execute(
                select(
                    AdaptationDocument.stage_id,
                    AdaptationDocument.id,
                    AdaptationDocument.number,
                    AdaptationDocument.issued,
                    AdaptationDocument.recipient,
                )
                .where(AdaptationDocument.stage_id.in_(ids))
                .order_by(AdaptationDocument.issued)
            )
        )
        .mappings()
        .all()
    )
    scans = (
        (
            await uow.session.execute(
                select(
                    AdaptationScan.id, AdaptationScan.stage_id, AdaptationScan.recipient
                )
                .outerjoin(
                    AdaptationDocument, AdaptationDocument.scan_id == AdaptationScan.id
                )
                .where(
                    AdaptationScan.stage_id.in_(ids), AdaptationDocument.id.is_(None)
                )
                .order_by(AdaptationScan.created_at)
            )
        )
        .mappings()
        .all()
    )
    for stage in rows:
        start, end = window(p, stage)
        result["stages"].append(
            {
                "id": stage.id,
                "ordinal": stage.ordinal,
                "reason": stage.reason,
                "revision": stage.revision,
                "starts": start,
                "ends": end,
                "completed": stage.completed,
                "status": status(
                    start, end, stage.completed, standard=stage.ordinal <= 2
                ),
                **({"notes": stage.notes} if include_notes else {}),
                "meetings": [m for m in meetings if m["stage_id"] == stage.id],
                "documents": [d for d in docs if d["stage_id"] == stage.id],
                "pending_scans": [d for d in scans if d["stage_id"] == stage.id],
            }
        )
    return result


@router.get("/people/{pid}")
async def periods(pid: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    await person_access(uow, pid, user)
    q = select(AdaptationPeriod).where(AdaptationPeriod.respondent_id == pid)
    if user.role != UserRole.admin:
        q = q.where(AdaptationPeriod.psychologist_id == user.id)
    rows = (
        await uow.session.scalars(
            q.order_by(AdaptationPeriod.created_at.desc(), AdaptationPeriod.id.desc())
        )
    ).all()
    first = (
        await uow.session.scalar(
            select(PersonnelCategoryFact)
            .where(
                PersonnelCategoryFact.person_id == pid,
                PersonnelCategoryFact.first_contract.is_(True),
            )
            .limit(1)
        )
        if user.role == UserRole.admin
        else None
    )
    return {
        "items": [await detail(uow, p) for p in rows],
        "first_contract": {"enrolled": first.effective, "basis": first.basis}
        if first
        else None,
        "registrars": await available_registrars(uow, get_config().care_registrars),
        "can_create": user.role == UserRole.admin
        and get_config().adaptation_writes_enabled,
        "can_write": get_config().adaptation_writes_enabled,
    }


@router.put("/people/{pid}/periods/{period_id}", dependencies=write)
async def save_period(
    pid: UUID,
    period_id: UUID,
    body: PeriodEdit,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    p = await uow.session.get(AdaptationPeriod, period_id, with_for_update=True)
    if not p:
        await person_access(uow, pid, user, lock=True)
        p = await uow.session.get(AdaptationPeriod, period_id, with_for_update=True)
    data = body.model_dump(mode="json", exclude={"revision"})
    if p:
        if p.respondent_id != pid:
            raise HTTPException(404, "Період не знайдено")
        await access(uow, period_id, user)
        if (p.enrolled, p.basis, p.first_contract, p.closed) == (
            body.enrolled,
            body.basis,
            body.first_contract,
            body.closed,
        ):
            return await detail(uow, p)
        if p.closed or p.revision != body.revision:
            raise HTTPException(409, conflict)
        if body.closed and any(
            not s.completed
            and (p.first_contract or body.first_contract or s.ordinal > 2)
            for s in await stages(uow, p)
        ):
            raise HTTPException(409, "Спочатку завершіть відкриті етапи")
    else:
        if user.role != UserRole.admin:
            raise HTTPException(403, "Відповідального за адаптацію призначає керівник")
        if (
            body.revision
            or body.closed
            or await uow.session.scalar(
                select(AdaptationPeriod.id).where(
                    AdaptationPeriod.respondent_id == pid,
                    AdaptationPeriod.closed.is_(False),
                )
            )
        ):
            raise HTTPException(409, "Відкрийте чинний період")
        owner = await assigned_id(uow, pid)
        p = AdaptationPeriod(
            id=period_id,
            respondent_id=pid,
            psychologist_id=owner,
            history=[],
            revision=0,
        )
        uow.session.add(p)
    new = p.revision == 0
    p.enrolled = body.enrolled
    p.basis = body.basis
    p.first_contract = body.first_contract
    p.closed = body.closed
    p.revision += 1
    p.history = [*p.history, audit(user, data)]
    await uow.flush()
    if new:
        for n in (1, 2):
            uow.session.add(
                AdaptationStage(
                    period_id=p.id,
                    ordinal=n,
                    reason="",
                    revision=0,
                    notes=StageNotes().model_dump(mode="json"),
                    history=[],
                )
            )
    await commit(uow)
    return await detail(uow, p)


async def stage_for(uow, p, sid):
    s = await uow.session.get(AdaptationStage, sid)
    if not s or s.period_id != p.id:
        raise HTTPException(404, "Етап не знайдено")
    return s


@router.get("/{period_id}/stages/{sid}/notes")
async def read_notes(
    period_id: UUID, sid: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    p = await access(uow, period_id, user)
    s = await stage_for(uow, p, sid)
    return {"notes": s.notes, "revision": s.revision}


@router.put("/{period_id}/stages/{sid}", dependencies=write)
async def edit(
    period_id: UUID,
    sid: UUID,
    body: StageEdit,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    p = await access(uow, period_id, user, True)
    s = await stage_for(uow, p, sid)
    data = body.notes.model_dump(mode="json")
    if s.notes == data and bool(s.completed) == body.finish:
        return await detail(uow, p)
    if s.ordinal <= 2 and not p.first_contract:
        raise HTTPException(
            409, "Стандартний етап застосовується для першого контракту"
        )
    if p.closed or s.completed or s.revision != body.revision:
        raise HTTPException(409, conflict)
    if body.finish:
        if (
            not body.notes.verdict
            or not body.notes.first_day
            or not body.notes.last_day
            or body.notes.last_day > kyiv_day()
        ):
            raise HTTPException(422, "Потрібні фактичні дати та висновок психолога")
        s.starts, s.ends = window(p, s)
        s.completed = body.notes.last_day
    await discard_submitted_draft(uow.session, user, sid, "stage")
    s.notes = data
    s.revision += 1
    s.history = [*s.history, audit(user, data)]
    await commit(uow)
    return await detail(uow, p)


@router.put("/{period_id}/extra/{sid}", dependencies=write)
async def extra(
    period_id: UUID,
    sid: UUID,
    body: Extra,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    p = await access(uow, period_id, user, True)
    prior = await uow.session.get(AdaptationStage, sid)
    if (
        prior
        and prior.period_id == p.id
        and prior.ordinal > 2
        and (prior.reason, prior.starts, prior.ends)
        == (body.reason, body.starts, body.ends)
    ):
        return await detail(uow, p)
    if prior or p.closed or p.revision != body.revision:
        raise HTTPException(409, conflict)
    ordinal = max(s.ordinal for s in await stages(uow, p)) + 1
    s = AdaptationStage(
        id=sid,
        period_id=p.id,
        ordinal=ordinal,
        reason=body.reason,
        starts=body.starts,
        ends=body.ends,
        notes=StageNotes().model_dump(mode="json"),
        revision=0,
        history=[],
    )
    uow.session.add(s)
    p.revision += 1
    await commit(uow)
    return await detail(uow, p)


@router.post("/{period_id}/stages/{sid}/meetings", dependencies=write)
async def meeting(
    period_id: UUID,
    sid: UUID,
    body: Appointment,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    p = await access(uow, period_id, user, True)
    s = await stage_for(uow, p, sid)
    data = body.model_dump(mode="json")
    prev = await uow.session.scalar(
        select(AdaptationMeeting).where(AdaptationMeeting.request_id == body.request_id)
    )
    if prev and prev.stage_id == sid and prev.request == data:
        return {"event_id": prev.event_id}
    if (
        prev
        or p.closed
        or s.completed
        or body.previous_id
        or (s.ordinal <= 2 and not p.first_contract)
    ):
        raise HTTPException(409, conflict)
    event = await EventService(uow).prepare_event(
        CreateEventRequest(
            activity_type=ActivityType.ADAPTATION,
            date=body.date,
            start_time=body.start_time,
            end_time=body.end_time,
            status=EventStatus.PLANNED,
            respondent_id=p.respondent_id,
            psychologist_id=p.psychologist_id,
            content="Зустріч з адаптації",
        ),
        user,
    )
    uow.session.add(
        AdaptationMeeting(
            event_id=event.id, stage_id=s.id, request_id=body.request_id, request=data
        )
    )
    await commit(uow)
    return {"event_id": event.id}


@router.get("/queue")
async def queue(
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    view: Literal["all", "due", "overdue", "future", "provisional"] = "all",
    offset: int = Query(0, ge=0),
    overview: Literal["only", "include"] | None = None,
):
    today = kyiv_day()
    db = uow.session
    stage, period = AdaptationStage, AdaptationPeriod
    start = case(
        (stage.ordinal == 1, period.enrolled),
        (stage.ordinal == 2, month_after(db, period.enrolled, 10)),
        else_=stage.starts,
    )
    end = case(
        (stage.ordinal == 1, month_after(db, period.enrolled, 3)),
        (stage.ordinal == 2, month_after(db, period.enrolled, 12)),
        else_=stage.ends,
    )
    state = case(
        (start.is_(None), "unknown"),
        ((stage.ordinal <= 2) & (not get_config().adaptation_calendar_confirmed), "provisional"),
        (end < today, "overdue"),
        (start <= today, "due"),
        else_="future",
    )
    q = (
        select(period.id, stage.id, stage.ordinal, User, start, end, state)
        .options(load_only(User.id, User.username, User.first_name, User.last_name, User.patronymic))
        .select_from(period)
        .join(stage, stage.period_id == period.id)
        .join(User, User.id == period.respondent_id)
        .where(
            period.closed.is_(False), stage.completed.is_(None),
            or_(stage.ordinal > 2, period.first_contract.is_(True)),
            visible_period(user, today),
        )
    )
    summary = {}
    if overview:
        # Count stages before the selected view and offset, with exactly the
        # queue's visibility, calendar and completion rules. No person payload.
        summary["overdue_total"] = await db.scalar(
            q.with_only_columns(func.count(stage.id)).where(state == "overdue")
        )
        if overview == "only":
            return summary
    if view != "all":
        q = q.where(state == view)
    rows = (await db.execute(
        q.order_by(end.asc().nulls_last(), period.id, stage.ordinal).offset(offset).limit(21)
    )).all()
    return {
        "items": [
            {"period_id": pid, "respondent_id": person.id, "person": name(person),
             "stage": ordinal, "status": current, "id": sid, "starts": first, "ends": last}
            for pid, sid, ordinal, person, first, last, current in rows[:20]
        ],
        "more": len(rows) > 20,
        **summary,
    }


@router.get("/meetings/{event_id}")
async def from_event(event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    rel = await uow.session.get(AdaptationMeeting, event_id)
    if not rel:
        return None
    stage = await uow.session.get(AdaptationStage, rel.stage_id)
    p = await access(uow, stage.period_id, user)
    return {"period_id": p.id, "respondent_id": p.respondent_id, "stage_id": stage.id}


async def render_document(uow, p, s, form, user, issue=None):

    from app.api.modules.care.documents import date_label
    from app.api.modules.testing.interactive.service import result_visibility
    from app.api.modules.testing.models import TestResult
    from app.api.modules.testing.result_view import result_labels

    person = await uow.users.get_by_id(p.respondent_id)
    owner = await uow.users.get_by_id(p.psychologist_id)
    details = await detail(uow, p, include_notes=True)
    n = s.notes
    report = {
        "person": name(person),
        "birth": date_label(person.birth_date),
        "enrolled": date_label(p.enrolled),
        "position": person.position or "",
        "responsible": name(owner),
        "date": date_label(issue.issued if issue else s.completed),
        "identifier": "№ " + issue.number if issue else "Проєкт для перевірки",
        "recipient": issue.recipient if issue else "",
        "period": " — ".join(
            filter(None, (date_label(p.enrolled), date_label(s.completed)))
        ),
    }
    covered = [
        t for t in details["stages"] if form == "XII" or t["ordinal"] <= s.ordinal
    ]
    scopes = [(t["id"], m["id"]) for t in covered for m in t["meetings"]]
    mapped = {event: stage for stage, event in scopes}
    results = (
        (
            await uow.session.scalars(
                select(TestResult)
                .where(
                    TestResult.event_id.in_(mapped),
                    TestResult.respondent_id == p.respondent_id,
                    result_visibility(user),
                )
                .order_by(TestResult.test_date, TestResult.id)
            )
        )
        .unique()
        .all()
    )

    def tests(stage):
        return " · ".join(
            " · ".join(
                filter(
                    None,
                    (
                        r.methodic.name,
                        ", ".join(
                            f"{k}: {v}" for k, v in (r.public_scales or {}).items()
                        ),
                        *result_labels(r),
                    ),
                )
            )
            for r in results
            if mapped[r.event_id] == stage and r.record_kind not in ("empty", "note")
        )

    report["tests"] = "; ".join(filter(None, (tests(t["id"]) for t in covered)))
    report.update(
        {
            k: n.get(k, "")
            for k in (
                "manager",
                "evaluation",
                "diagnostics",
                "observation",
                "materials",
                "verdict",
                "recommendation",
            )
        }
    )
    if n.get("manager_date"):
        report["manager"] += " · " + date_label(n["manager_date"])
    for t in details["stages"][:2]:
        k = str(t["ordinal"])
        a = t["notes"]
        report["period_" + k] = " — ".join(
            filter(
                None,
                (
                    date_label(a["first_day"] or t["starts"]),
                    date_label(a["last_day"] or t["ends"]),
                ),
            )
        )
        test_dates = sorted(
            {r.test_date for r in results if mapped[r.event_id] == t["id"]}
        )
        dates = ["Тестування " + date_label(day) for day in test_dates]
        if t["ordinal"] == 2 and a.get("interview_day"):
            dates.insert(0, "Співбесіда " + date_label(a["interview_day"]))
        report["dates_" + k] = "; ".join(dates)
        report["result_" + k] = " · ".join(
            filter(None, (a["diagnostics"], tests(t["id"])))
        )
    extra = details["stages"][2:]
    report["extra_periods"] = "; ".join(
        f"{date_label(t['starts'])} — {date_label(t['ends'])}" for t in extra
    )
    report["extra_dates"] = "; ".join(
        date_label(m["date"])
        for t in extra
        for m in t["meetings"]
        if m["status"] == EventStatus.COMPLETED
    )
    report["extra_results"] = "; ".join(
        record
        for t in extra
        for record in [t["notes"]["diagnostics"], tests(t["id"])]
        if record
    )
    return report


def render_report(form, report):
    from importlib.resources import files

    from app.api.modules.care.documents import render

    return render(
        form,
        report,
        files("app.api.modules.adaptation").joinpath(
            "data", f"adaptation_G_{form}.docx"
        ),
    )


def document(form, content):
    return {
        "filename": f"Адаптація-Г-{form}.docx",
        "data": base64.b64encode(content).decode("ascii"),
    }


@router.get("/{pid}/stages/{sid}/forms/{form}")
async def preview(
    pid: UUID,
    sid: UUID,
    form: Literal["XII", "XIII"],
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    p = await access(uow, pid, user)
    s = await stage_for(uow, p, sid)
    if form == "XIII" and not s.completed:
        raise HTTPException(409, "Спочатку завершіть етап")
    return document(
        form, render_report(form, await render_document(uow, p, s, form, user))
    )


@router.post("/{pid}/stages/{sid}/scans", dependencies=write)
async def prepare_scan(
    pid: UUID, sid: UUID, body: Scan, uow: FromDishka[UnitOfWork], user: User = staff
):
    p = await access(uow, pid, user, True)
    s = await stage_for(uow, p, sid)
    clerk = await uow.users.get_by_id(body.registrar_id)
    if (
        not clerk
        or clerk.id not in get_config().care_registrars
        or clerk.role != UserRole.psychologist
        or not clerk.is_active
        or clerk.is_archived
    ):
        raise HTTPException(422, "Оберіть призначеного психолога-діловода")
    if not s.completed or s.revision != body.revision:
        raise HTTPException(409, conflict)
    content, mime = decode_scan(body.scan)
    old = await uow.session.scalar(
        select(AdaptationScan).where(AdaptationScan.request_id == body.request_id)
    )
    if old:
        if (
            old.stage_id,
            old.author_id,
            old.registrar_id,
            old.recipient,
            old.content,
        ) != (sid, user.id, clerk.id, body.recipient, content):
            raise HTTPException(409, conflict)
        return {"id": old.id}
    row = AdaptationScan(
        request_id=body.request_id,
        stage_id=sid,
        author_id=user.id,
        registrar_id=clerk.id,
        recipient=body.recipient,
        revision=s.revision,
        content=content,
        mime=mime,
        report=await render_document(uow, p, s, "XIII", user),
    )
    uow.session.add(row)
    await commit(uow)
    return {"id": row.id}


def clerk_access(user):
    return (
        user.role == UserRole.psychologist and user.id in get_config().care_registrars
    )


@router.get("/registrations/pending")
async def pending(uow: FromDishka[UnitOfWork], user: User = staff):
    if not clerk_access(user):
        return []
    q = (
        select(
            AdaptationScan.id,
            AdaptationScan.stage_id,
            AdaptationScan.recipient,
            AdaptationScan.revision,
            AdaptationPeriod.id.label("period_id"),
            User.first_name,
            User.last_name,
        )
        .join(AdaptationStage, AdaptationStage.id == AdaptationScan.stage_id)
        .join(AdaptationPeriod, AdaptationPeriod.id == AdaptationStage.period_id)
        .join(User, User.id == AdaptationPeriod.respondent_id)
        .outerjoin(AdaptationDocument, AdaptationDocument.scan_id == AdaptationScan.id)
        .where(AdaptationScan.registrar_id == user.id, AdaptationDocument.id.is_(None))
        .order_by(AdaptationScan.created_at)
    )
    return [
        dict(row) | {"can_register": get_config().adaptation_writes_enabled}
        for row in (await uow.session.execute(q)).mappings()
    ]


@router.get("/registrations/{scan_id}/scan")
async def registration_scan(
    scan_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    if not clerk_access(user):
        raise HTTPException(403, "Реєстрацію веде призначений діловод")
    scan = await uow.session.get(AdaptationScan, scan_id)
    if not scan or scan.registrar_id != user.id:
        raise HTTPException(404, "Скан не знайдено")
    return scan_file(scan)


def scan_file(scan):
    return {
        "filename": "Довідка." + ("pdf" if scan.mime == "application/pdf" else "jpeg"),
        "mime": scan.mime,
        "data": base64.b64encode(scan.content).decode("ascii"),
    }


@router.post("/{pid}/stages/{sid}/issue", dependencies=write)
async def issue_form(
    pid: UUID, sid: UUID, body: Issue, uow: FromDishka[UnitOfWork], user: User = staff
):
    if not clerk_access(user):
        raise HTTPException(403, "Реквізити реєструє призначений психолог-діловод")
    scan = await uow.session.get(AdaptationScan, body.scan_id, with_for_update=True)
    if not scan or scan.registrar_id != user.id or scan.stage_id != sid:
        raise HTTPException(404, "Переданий скан не знайдено")
    stage = await uow.session.get(AdaptationStage, sid)
    if stage.period_id != pid:
        raise HTTPException(404, "Етап не знайдено")
    prior = await uow.session.scalar(
        select(AdaptationDocument).where(AdaptationDocument.scan_id == scan.id)
    )
    if prior and (
        prior.request_id,
        prior.number,
        prior.issued,
        prior.recipient,
        prior.revision,
    ) == (body.request_id, body.number, body.issued, body.recipient, body.revision):
        return {"id": prior.id}
    if (
        prior
        or scan.revision != body.revision
        or body.recipient != scan.recipient
        or not stage.completed <= body.issued <= kyiv_day()
    ):
        raise HTTPException(409, "Перевірте редакцію, отримувача й дату видачі")
    frozen = scan.report | {
        "identifier": "№ " + body.number,
        "date": body.issued.strftime("%d.%m.%Y"),
        "recipient": body.recipient,
    }
    row = AdaptationDocument(
        scan_id=scan.id,
        stage_id=sid,
        request_id=body.request_id,
        issuer_id=user.id,
        revision=body.revision,
        number=body.number,
        issued=body.issued,
        recipient=body.recipient,
        document=render_report("XIII", frozen),
    )
    uow.session.add(row)
    await commit(uow)
    return {"id": row.id}


async def issued_for(uow, pid, sid, doc_id, user):
    p = await access(uow, pid, user)
    await stage_for(uow, p, sid)
    row = await uow.session.get(AdaptationDocument, doc_id)
    if not row or row.stage_id != sid:
        raise HTTPException(404, "Примірник не знайдено")
    return row


@router.get("/{pid}/stages/{sid}/issued/{doc_id}")
async def issued(
    pid: UUID, sid: UUID, doc_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    row = await issued_for(uow, pid, sid, doc_id, user)
    return document("XIII", row.document)


@router.get("/{pid}/stages/{sid}/issued/{doc_id}/scan")
async def signed_copy(
    pid: UUID, sid: UUID, doc_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    row = await issued_for(uow, pid, sid, doc_id, user)
    scan = await uow.session.get(AdaptationScan, row.scan_id)
    if not scan or scan.stage_id != sid:
        raise HTTPException(404, "Скан не знайдено")
    return scan_file(scan)


@router.post("/{pid}/transfer/{revision}", dependencies=write)
async def transfer_owner(
    pid: UUID, revision: int, uow: FromDishka[UnitOfWork], user: User = staff
):
    p = await access(uow, pid, user, True)
    if user.role != UserRole.admin:
        raise HTTPException(403, "Відповідального призначає керівник")
    new = await assigned_id(uow, p.respondent_id)
    if p.psychologist_id == new:
        return await detail(uow, p)
    if p.closed or p.revision != revision:
        raise HTTPException(409, conflict)
    await mandates.transfer_owner(
        uow.session, p, new, user.id, "Передано чинному закріпленому психологу"
    )
    await commit(uow)
    return await detail(uow, p)
