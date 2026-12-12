"""Individual consultations share the calendar event, but keep private notes apart."""

import base64
import hashlib
import json
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import defer

from app.api.common.dates import kyiv_day
from app.api.common.scans import decode_scan
from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.care import plan_document
from app.api.modules.care.access import has_care_scope
from app.api.modules.care.documents import download, name, snapshot
from app.api.modules.care.models import (
    CareCertificate,
    CareChange,
    CarePlan,
    CareRegistrationRequest,
    CareVisit,
)
from app.api.modules.care.schema import (
    CareAppointment,
    PlanUpdate,
    PrepareHandover,
    RegisterBasis,
    Registration,
    SendCertificate,
    VisitNotes,
    VisitUpdate,
)
from app.api.modules.events.enums import ActivityType, EventStatus, PersonnelCategory
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.events.schema import CreateEventRequest
from app.api.modules.events.services.event import EventService
from app.api.modules.testing.workflow.service import visit_tests
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services import mandates
from app.api.modules.users.services.professional_access import may_manage_staff
from app.api.modules.workspace.models import discard_submitted_draft
from app.database.uow import UnitOfWork
from app.settings import get_config


def require_writes():
    if not get_config().care_writes_enabled:
        raise HTTPException(409, "Нові записи супроводу призупинено")


def private_response(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])
staff = Depends(AuthenticatePsychologist())
BASIS_FIELDS = ("basis", "basis_detail", "referral_date", "referral_number")
conflict = "Запис змінився. Перегляньте поточну редакцію перед збереженням."


async def person_access(uow, person_id, user, lock=False):
    query = select(User.id).where(
        User.id == person_id, User.role == UserRole.respondent
    )
    if lock:
        query = query.with_for_update()
    if await uow.session.scalar(query) is None:
        raise HTTPException(404, "Картку не знайдено")
    if not await has_care_scope(uow, person_id, user):
        detail = (
            "Для керівника потрібен підтверджений клінічний доступ"
            if user.role == UserRole.admin
            else "Потрібне чинне закріплення за напрямом ПсС"
        )
        raise HTTPException(403, detail)


async def plan_access(uow, plan, person_id, user):
    if not plan or plan.respondent_id != person_id:
        raise HTTPException(404, "План не знайдено")
    if await mandates.active_grant(uow.session, plan, user):
        person = await uow.session.get(User, person_id)
        if person and not person.is_archived:
            return
    await person_access(uow, person_id, user)
    if user.role != UserRole.admin and plan.primary_id != user.id:
        raise HTTPException(403, "План веде інший психолог")


@router.get("/plans/{plan_id}")
async def read_plan(plan_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    plan = await uow.session.get(CarePlan, plan_id)
    if plan is None:
        raise HTTPException(404, "План не знайдено")
    await plan_access(uow, plan, plan.respondent_id, user)
    person = await uow.session.get(User, plan.respondent_id)
    history = await plan_document.changes_for(uow.session, plan)
    schedule = await plan_document.actual_contacts(uow.session, plan, user, history)
    openable = await openable_plan_visits(uow, plan, person, user, schedule)
    results = await plan_document.results_for(uow.session, plan, user)
    result_ids = {row["id"] for row in results}.intersection(
        plan.details.get("result_ids", [])
    )
    notes = pack_plan(plan)["notes"]
    if result_ids:
        notes = {
            **notes,
            "diagnostics_status": "selected",
            "result_ids": sorted(result_ids),
        }
    may_prepare = (
        plan.state == "active"
        and plan.primary_id == user.id
        and not person.is_archived
        and get_config().care_writes_enabled
    )
    return {
        **pack_plan(plan),
        "notes": notes,
        "schedule": [
            {**row, "can_open_visit": row["event_id"] in openable} for row in schedule
        ],
        "results": results,
        "handover_options": (
            await mandates.candidates(uow, plan, user, preparing=True)
            if may_prepare and any(
                not row["released"] and row["staff_id"] == str(user.id)
                for row in schedule
            )
            else []
        ),
        **(
            await mandates.controls(uow, plan, user)
            if (
                plan.state == "active"
                and not person.is_archived
                and get_config().care_writes_enabled
            )
            else {}
        ),
        "respondent_id": plan.respondent_id,
        "person": name(person),
        "can_write": get_config().care_writes_enabled and not person.is_archived,
    }


@router.get("/plans/{plan_id}/documents/VIII")
async def plan_form(plan_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    plan = await uow.session.get(CarePlan, plan_id)
    if not plan:
        raise HTTPException(404, "План не знайдено")
    await plan_access(uow, plan, plan.respondent_id, user)
    data, gaps = await plan_document.assemble(uow, plan, user)
    return {**download("VIII", data), "incomplete": gaps}


@router.post("/plans/{plan_id}/transfer", dependencies=[Depends(require_writes)])
async def transfer_plan(
    plan_id: UUID,
    body: mandates.MandateRequest,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    if not get_config().assignment_writes_enabled:
        raise HTTPException(409, "Зміни закріплень призупинено")
    return await mandates.issue(uow, "plans", plan_id, body, user)


@router.post("/plans/{plan_id}/handover", dependencies=[Depends(require_writes)])
async def prepare_handover(
    plan_id: UUID,
    body: PrepareHandover,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    plan = await mandates.subject(uow.session, "plans", plan_id)
    await plan_access(uow, plan, plan.respondent_id, user)
    if plan.primary_id != user.id:
        raise HTTPException(403, "Пакет готує відповідальний психолог")
    history = await plan_document.changes_for(uow.session, plan)
    command = body.model_dump(mode="json")
    for row in command["contacts"]:
        row["fields"].sort()
    for change in reversed(history):
        packet = change.snapshot.get("prepared_contacts")
        if packet and packet["command"]["request_id"] == str(body.request_id):
            if change.author_id != user.id or packet["command"] != command:
                raise HTTPException(409, conflict)
            return {"revision": change.revision}
    if plan.state != "active" or plan.revision != body.revision:
        raise HTTPException(409, conflict)
    recipient = await uow.session.get(User, body.recipient_id)
    if (
        not recipient
        or recipient.id == user.id
        or recipient.role != UserRole.psychologist
        or not recipient.is_active
        or recipient.is_archived
    ):
        raise HTTPException(422, "Оберіть іншого активного психолога")
    contacts = {
        row["event_id"]: row
        for row in await plan_document.actual_contacts(uow.session, plan, user, history)
    }
    released = []
    seen = set()
    for selection in body.contacts:
        row = contacts.get(str(selection.event_id))
        if (
            not row
            or row.get("released")
            or row["staff_id"] != str(user.id)
            or row["revision"] != selection.revision
            or selection.event_id in seen
        ):
            raise HTTPException(409, "Перевірте склад та редакції власних прийомів")
        seen.add(selection.event_id)
        released.append(plan_document.release_contact(row, selection.fields))
    plan.revision += 1
    uow.session.add(
        CareChange(
            plan_id=plan.id,
            revision=plan.revision,
            author_id=user.id,
            reason="Підготовлено матеріали передачі",
            snapshot={
                "notes": plan.details,
                "primary_id": str(plan.primary_id),
                "prepared_contacts": {
                    "command": command,
                    "recipient_id": str(recipient.id),
                    "contacts": released,
                },
            },
        )
    )
    await commit(uow)
    return {"revision": plan.revision}


def check_visit_event(service, event, user):
    service._ensure_can_modify(event, user)
    if event.activity_type != ActivityType.AID or not event.respondent_id:
        raise HTTPException(409, "Оберіть індивідуальний захід психологічної допомоги")


def matches_visit_grant(event, plan, user):
    return (
        plan is not None
        and plan.respondent_id == event.respondent_id
        and event.psychologist_id == user.id
    )


async def openable_plan_visits(uow, plan, person, user, schedule):
    if not schedule or person.role != UserRole.respondent:
        return set()
    scoped = await has_care_scope(uow, person.id, user)
    granted = (
        not scoped
        and not person.is_archived
        and await mandates.active_grant(uow.session, plan, user)
    )
    if not scoped and not granted:
        return set()
    events = await uow.session.scalars(
        select(Event)
        .join(CareVisit, CareVisit.event_id == Event.id)
        .where(
            CareVisit.plan_id == plan.id,
            Event.respondent_id == plan.respondent_id,
            Event.id.in_(UUID(row["event_id"]) for row in schedule),
        )
    )
    service = EventService(uow)
    allowed = set()
    for event in events.unique():
        try:
            check_visit_event(service, event, user)
        except HTTPException:
            continue
        if scoped or matches_visit_grant(event, plan, user):
            allowed.add(str(event.id))
    return allowed


async def visit_context(uow, event_id, user, lock=False):
    service = EventService(uow)
    event = await (
        service._get_event_for_update(event_id)
        if lock
        else service._get_event_or_404(event_id)
    )
    check_visit_event(service, event, user)
    visit = await uow.session.get(CareVisit, event_id)
    if visit and visit.plan_id and event.psychologist_id == user.id:
        plan = await uow.session.get(CarePlan, visit.plan_id)
        if (
            matches_visit_grant(event, plan, user)
            and await mandates.active_grant(uow.session, plan, user)
        ):
            await plan_access(uow, plan, event.respondent_id, user)
            return event, visit
    await person_access(uow, event.respondent_id, user)
    return event, visit


def pack_plan(plan):
    return (
        {
            "id": plan.id,
            "primary_id": plan.primary_id,
            "revision": plan.revision,
            "notes": {
                k: v
                for k, v in plan.details.items()
                if k != "result_ids"
                and not (k == "diagnostics_status" and v == "selected")
            },
        }
        if plan
        else None
    )


def pack_visit(event, visit):
    return {
        "event_id": event.id,
        "respondent_id": event.respondent_id,
        "date": event.date,
        "start_time": event.start_time,
        "end_time": event.end_time,
        "status": event.status,
        "archived": event.is_archived,
        "revision": visit.revision if visit else 0,
        "occurred": visit.occurred if visit else None,
        "notes": visit.details if visit else VisitNotes().model_dump(mode="json"),
        "previous_id": visit.previous_id if visit else None,
        "plan_id": visit.plan_id if visit else None,
        "control_reason": (visit.initial_request or {}).get("control_reason")
        if visit
        else None,
    }


async def linked_plan(uow, visit, user, *, read_only=False):
    plan = (
        await uow.session.get(CarePlan, visit.plan_id)
        if visit and visit.plan_id
        else None
    )
    if plan and user.role != UserRole.admin and plan.primary_id != user.id:
        if read_only:
            return None
        raise HTTPException(403, "План веде інший психолог")
    return plan


def add_change(uow, row, user, reason, *, contact_goals=None):
    is_plan = isinstance(row, CarePlan)
    uow.session.add(
        CareChange(
            plan_id=row.id if is_plan else None,
            event_id=None if is_plan else row.event_id,
            revision=row.revision,
            author_id=user.id,
            snapshot=(
                {"notes": row.details, "primary_id": str(row.primary_id)}
                if is_plan
                else {
                    **({"contact_goals": contact_goals} if contact_goals else {}),
                    "notes": row.details,
                    "plan_id": str(row.plan_id) if row.plan_id else None,
                    "occurred": row.occurred.isoformat() if row.occurred else None,
                }
            ),
            reason=reason,
        )
    )


async def commit(uow):
    try:
        await uow.commit()
    except IntegrityError:
        await uow.rollback()
        raise HTTPException(409, conflict) from None


@router.get("/people/{person_id}")
async def care_history(
    person_id: UUID,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
):
    await person_access(uow, person_id, user)
    terms = [Event.respondent_id == person_id, Event.activity_type == ActivityType.AID]
    if user.role != UserRole.admin:
        terms.append(
            or_(
                Event.psychologist_id == user.id,
                Event.assignees.any(EventAssignee.user_id == user.id),
            )
        )
    query = (
        select(
            Event.id,
            Event.date,
            Event.start_time,
            Event.status,
            Event.is_archived,
            CareVisit.occurred,
        )
        .outerjoin(CareVisit, CareVisit.event_id == Event.id)
        .where(*terms)
    )
    records = (
        (
            await uow.session.execute(
                query.order_by(
                    Event.date.desc(), Event.start_time.desc(), Event.id.desc()
                )
                .offset(offset)
                .limit(limit + 1)
            )
        )
        .mappings()
        .all()
    )
    today = kyiv_day()
    upcoming = (
        (
            await uow.session.execute(
                query.where(
                    Event.date >= today,
                    Event.status.in_((EventStatus.PLANNED, EventStatus.POSTPONED)),
                    Event.is_archived.is_(False),
                )
                .order_by(Event.date, Event.start_time, Event.id)
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    active_query = (
        select(CareVisit.event_id, CarePlan.id.label("plan_id"))
        .join(CarePlan, CarePlan.id == CareVisit.plan_id)
        .join(Event, Event.id == CareVisit.event_id)
        .where(*terms, CarePlan.state == "active")
    )
    if user.role != UserRole.admin:
        active_query = active_query.where(CarePlan.primary_id == user.id)
    active = (await uow.session.execute(
        active_query.order_by(Event.date.desc(), Event.id.desc()).limit(1)
    )).first()
    return {
        "can_write": get_config().care_writes_enabled,
        "active_plan_event": active.event_id if active else None,
        "active_plan_id": active.plan_id if active else None,
        "items": records[:limit],
        "more": len(records) > limit,
        "next": upcoming,
    }


@router.post("/people/{person_id}/visits", dependencies=[Depends(require_writes)])
async def start_visit(
    person_id: UUID,
    body: CareAppointment,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    db = uow.session
    plan = None
    if body.plan_id:
        plan = await db.get(CarePlan, body.plan_id, with_for_update=True)
        await plan_access(uow, plan, person_id, user)
    else:
        await person_access(uow, person_id, user, lock=True)
    omitted = {
        name for name in ("plan_id", "control_reason") if not getattr(body, name)
    }
    data = body.model_dump(mode="json", exclude=omitted)
    existing = await db.scalar(
        select(CareVisit).where(CareVisit.request_id == body.request_id)
    )
    if existing:
        if (
            existing.created_by != user.id
            or existing.respondent_id != person_id
            or existing.initial_request != data
        ):
            raise HTTPException(409, conflict)
        event, _ = await visit_context(uow, existing.event_id, user)
        return pack_visit(event, existing)
    if plan:
        if plan.state != "active" and not body.control_reason:
            raise HTTPException(
                422, "Вкажіть підставу контрольного прийому після завершення плану"
            )
        if not await has_care_scope(
            uow, person_id, user
        ) and not await mandates.active_grant(db, plan, user, on=body.date):
            raise HTTPException(403, "На дату прийому допуск не діє")
    if body.control_reason and (not plan or plan.state == "active"):
        raise HTTPException(
            422, "Підстава контрольного прийому стосується завершеного плану"
        )
    if body.previous_id:
        prior_event, prior = await visit_context(uow, body.previous_id, user)
        if (
            not prior
            or prior.respondent_id != person_id
            or prior_event.is_archived
            or prior_event.status == EventStatus.CANCELLED
            or body.date < prior_event.date
        ):
            raise HTTPException(
                409, "Перевірте попередній прийом і дату наступної зустрічі"
            )
        follow = await db.scalar(
            select(CareVisit).where(CareVisit.previous_id == body.previous_id)
        )
        if follow:
            raise HTTPException(
                409, "Наступну зустріч уже створено. Відкрийте її з прийому."
            )
        previous_plan = await linked_plan(uow, prior, user)
        if (
            previous_plan
            and previous_plan.state != "active"
            and not body.control_reason
        ):
            if body.plan_id:
                raise HTTPException(422, "Вкажіть підставу контрольного прийому")
            previous_plan = None
        if plan and previous_plan != plan:
            raise HTTPException(409, "Попередній прийом належить іншому плану")
        plan = previous_plan
    event = await EventService(uow).prepare_event(
        CreateEventRequest(
            date=body.date,
            start_time=body.start_time,
            end_time=body.end_time,
            activity_type=ActivityType.AID,
            target_unit=(
                await uow.session.scalar(
                    select(User.department).where(User.id == person_id)
                )
            )
            if body.date >= kyiv_day()
            else None,
            respondent_id=person_id,
            status=EventStatus.PLANNED,
            psychologist_id=prior_event.psychologist_id
            if body.previous_id
            else user.id,
            content="Індивідуальний прийом",
        ),
        user,
    )
    row = CareVisit(
        event_id=event.id,
        request_id=body.request_id,
        created_by=user.id,
        respondent_id=person_id,
        previous_id=body.previous_id,
        plan_id=plan.id
        if plan and (plan.state == "active" or body.control_reason)
        else None,
        revision=1,
        details=VisitNotes().model_dump(mode="json"),
        initial_request=data,
    )
    db.add(row)
    await db.flush()
    add_change(uow, row, user, "Створено прийом")
    await commit(uow)
    return pack_visit(event, row)


async def basis_subject(uow, event_id, user, lock=False):
    svc = EventService(uow)
    event = await (
        svc._get_event_for_update(event_id) if lock else svc._get_event_or_404(event_id)
    )
    if not await may_manage_staff(uow.session, user, event.psychologist_id):
        raise HTTPException(403, "Підставу реєструє керівник відповідальної групи")
    row = await uow.session.get(CareVisit, event_id)
    if (
        not row
        or event.activity_type != ActivityType.AID
        or event.is_archived
        or event.status == EventStatus.CANCELLED
    ):
        raise HTTPException(404, "Прийом недоступний")
    person = await uow.session.get(User, row.respondent_id)
    if not person or person.is_archived:
        raise HTTPException(404, "Картку закрито")
    return event, row, person


def basis_record(event, row, person):
    return {
        "event_id": event.id,
        "date": event.date,
        "start_time": event.start_time,
        "end_time": event.end_time,
        "status": event.status,
        "psychologist": name(event.psychologist),
        "person": name(person),
        "revision": row.revision,
        "basis": {
            key: row.details.get(key, default)
            for key, default in VisitNotes().model_dump(mode="json").items()
            if key in BASIS_FIELDS
        },
    }


@router.get("/visits/{event_id}/basis")
async def read_basis(event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    return basis_record(*await basis_subject(uow, event_id, user))


@router.put("/visits/{event_id}/basis", dependencies=[Depends(require_writes)])
async def register_basis(
    event_id: UUID, body: RegisterBasis, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, row, person = await basis_subject(uow, event_id, user, lock=True)
    data = body.model_dump(mode="json", exclude={"revision"})
    if not data["basis"]:
        raise HTTPException(422, "Оберіть підставу")
    previous = basis_record(event, row, person)
    if previous["basis"] == data:
        return previous
    if row.revision != body.revision or previous["basis"]["basis"]:
        raise HTTPException(409, "Підставу або прийом уже змінено. Оновіть запис")
    row.details = {**row.details, **data}
    row.revision += 1
    add_change(uow, row, user, "Зареєстровано підставу прийому")
    await commit(uow)
    return basis_record(event, row, person)


@router.get("/visits/{event_id}")
async def read_visit(event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    event, visit = await visit_context(uow, event_id, user)
    result = pack_visit(event, visit)
    person = await uow.users.get_by_id(event.respondent_id)
    result["person"] = (
        " ".join(filter(None, (person.last_name, person.first_name, person.patronymic)))
        or person.username
    )
    result["responsible"] = (
        " ".join(
            filter(
                None,
                (
                    event.psychologist.last_name,
                    event.psychologist.first_name,
                    event.psychologist.patronymic,
                ),
            )
        )
        or event.psychologist.username
    )
    result["can_set_basis"] = await may_manage_staff(
        uow.session, user, event.psychologist_id
    )
    result["available_plan"] = None
    if visit and not visit.plan_id:
        plan_query = select(CarePlan).where(
            CarePlan.respondent_id == event.respondent_id,
            CarePlan.primary_id == event.psychologist_id,
            CarePlan.state == "active",
        )
        if user.role != UserRole.admin:
            plan_query = plan_query.where(CarePlan.primary_id == user.id)
        result["available_plan"] = pack_plan(await uow.session.scalar(plan_query))
    result["plan"] = pack_plan(await linked_plan(uow, visit, user, read_only=True))
    result["next_id"] = await uow.session.scalar(
        select(CareVisit.event_id).where(CareVisit.previous_id == event_id)
    )
    result["certificates"] = await issued_list(uow, event_id)
    result["can_write"] = get_config().care_writes_enabled
    result["certificate_excluded"] = certificate_excluded(visit, person)
    result["can_register"] = False
    result["registration_sent"] = None
    result["registrars"] = []
    if visit and visit.occurred and not event.is_archived:
        packet = await current_registration(uow, visit)
        result["registration_sent"] = await registration_label(uow, packet, user)
        if result["can_write"] and not result["certificate_excluded"]:
            if packet:
                result["can_register"] = result["registration_sent"]["can_register"]
            else:
                result["registrars"] = await available_registrars(uow)
    result["testing"] = await visit_tests(
        uow.session, event_id, event.respondent_id, user
    )
    result["can_assign_tests"] = not (
        (visit and visit.occurred)
        or person.is_archived
        or not person.is_active
        or event.is_archived
        or event.status in (EventStatus.COMPLETED, EventStatus.CANCELLED)
    ) and (
        await has_care_scope(uow, event.respondent_id, user)
        or bool(
            visit
            and visit.plan_id
            and event.psychologist_id == user.id
            and result["plan"]
        )
    )
    result["can_transfer_by_assignment"] = (
        result["can_write"]
        and user.role == UserRole.admin
        and bool(result["plan"] and result["plan"]["notes"].get("state") == "active")
        and len(await assigned_visit_psychologists(uow, event.respondent_id)) == 1
    )
    result["previous_summary"] = None
    if visit and visit.previous_id:
        try:
            prev, profile = await visit_context(uow, visit.previous_id, user)
        except HTTPException as e:
            if e.status_code != 403:
                raise
        else:
            if profile:
                result["previous_summary"] = {
                    k: profile.details.get(k) for k in ("conclusion", "homework")
                } | {"date": prev.date, "start_time": prev.start_time}
    return result


@router.put("/visits/{event_id}", dependencies=[Depends(require_writes)])
async def save_visit(
    event_id: UUID, body: VisitUpdate, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, row = await visit_context(uow, event_id, user, lock=True)
    data = body.notes.model_dump(mode="json")
    if "outgoing_referral" not in body.notes.model_fields_set:
        if row and "outgoing_referral" in row.details:
            data["outgoing_referral"] = row.details["outgoing_referral"]
        elif row:
            data.pop("outgoing_referral", None)
    if body.notes.outgoing_referral is not None:
        referral = data["outgoing_referral"]
        key = str(uuid5(NAMESPACE_URL, f"oscar/care/{event_id}/outgoing-referral"))
        if referral.get("id") not in (None, key):
            raise HTTPException(422, "Направлення належить іншому прийому")
        if not (event.date <= body.notes.outgoing_referral.issued_on <= kyiv_day()):
            raise HTTPException(
                422, "Дата направлення має бути між датою прийому і сьогодні"
            )
        referral["id"] = key
    if row and row.details == data:
        already_completed = bool(row.occurred and data["conclusion"])
        if already_completed or not body.complete and event.status != EventStatus.COMPLETED:
            return pack_visit(event, row)
    if event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Прийом закрито для змін")
    original = row.details if row else VisitNotes().model_dump(mode="json")
    if any(
        original.get(k) != data[k] for k in BASIS_FIELDS
    ) and not await may_manage_staff(uow.session, user, event.psychologist_id):
        raise HTTPException(403, "Підставу реєструє психолог рівня 1")
    if body.revision != (row.revision if row else 0):
        raise HTTPException(409, conflict)
    if event.status == EventStatus.COMPLETED and not body.correction:
        raise HTTPException(409, "Укажіть причину доповнення завершеного прийому")
    if event.status == EventStatus.COMPLETED and not (row and row.occurred):
        if not body.complete:
            raise HTTPException(422, "Підтвердьте факт зустрічі дією «Завершити прийом»")
    if body.complete or event.status == EventStatus.COMPLETED:
        if not data["conclusion"]:
            raise HTTPException(422, "Заповніть поле «Висновок»")
        if not (row and row.occurred) and event.date > kyiv_day():
            raise HTTPException(422, "Дата фактичного прийому не може бути майбутньою")
    if not row:
        row = CareVisit(
            event_id=event_id,
            respondent_id=event.respondent_id,
            created_by=user.id,
            revision=0,
        )
        uow.session.add(row)
    await discard_submitted_draft(uow.session, user, event_id, "visit")
    row.details = data
    row.revision += 1
    contact_goals = None
    if body.complete and not row.occurred and row.plan_id:
        attached = await uow.session.get(CarePlan, row.plan_id)
        history = plan_document.goal_history(
            await plan_document.changes_for(uow.session, attached)
        )
        value, goal_version = plan_document.goals_at(
            history, event.date, event.start_time
        )
        contact_goals = {
            "plan_id": str(attached.id),
            "goals": value,
            "revision": goal_version,
        }
    if body.complete:
        row.occurred = row.occurred or event.date
        if event.status != EventStatus.COMPLETED:
            event.status = EventStatus.COMPLETED
            await EventService(uow)._record_history(
                event_id, user.id, "completed", "Індивідуальний прийом завершено"
            )
    await uow.flush()
    add_change(
        uow,
        row,
        user,
        body.correction or ("Завершено прийом" if body.complete else "Запис прийому"),
        contact_goals=contact_goals,
    )
    await commit(uow)
    return pack_visit(event, row)


async def update_existing_plan(uow, plan, body, user):
    data = body.notes.model_dump(mode="json")
    for key in (
        "formulation",
        "prevention",
        "supervision",
        "supervision_on",
        "diagnostics_status",
        "result_ids",
    ):
        if key not in body.notes.model_fields_set and key in plan.details:
            data[key] = plan.details[key]
    if {"diagnostics_status", "result_ids"} & body.notes.model_fields_set:
        permitted = {
            r["id"] for r in await plan_document.results_for(uow.session, plan, user)
        }
        if set(data["result_ids"]) - permitted:
            raise HTTPException(422, "Оберіть результати прийомів цього плану")
        if set(plan.details.get("result_ids", [])) - permitted:
            raise HTTPException(
                403, "Зміна складу діагностики потребує доступу до її джерел"
            )
    person = await uow.session.get(User, plan.respondent_id)
    if person.is_archived:
        raise HTTPException(409, "Картку респондента архівовано")
    if plan.details == data:
        return pack_plan(plan)
    if plan.state != "active" or plan.revision != body.revision:
        raise HTTPException(
            409, "План завершено або його редакцію змінено. Оновіть сторінку."
        )
    await discard_submitted_draft(uow.session, user, plan.id, "plan")
    plan.details, plan.state = data, data["state"]
    plan.revision += 1
    add_change(uow, plan, user, "Зміни плану допомоги")
    await commit(uow)
    return pack_plan(plan)


@router.put("/plans/{plan_id}", dependencies=[Depends(require_writes)])
async def edit_direct_plan(
    plan_id: UUID, body: PlanUpdate, uow: FromDishka[UnitOfWork], user: User = staff
):
    plan = await uow.session.get(CarePlan, plan_id, with_for_update=True)
    if not plan:
        raise HTTPException(404, "План не знайдено")
    await plan_access(uow, plan, plan.respondent_id, user)
    return await update_existing_plan(uow, plan, body, user)


@router.put("/visits/{event_id}/plan", dependencies=[Depends(require_writes)])
async def save_plan(
    event_id: UUID, body: PlanUpdate, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, row = await visit_context(uow, event_id, user, lock=True)
    if not (row and row.plan_id):
        await person_access(uow, event.respondent_id, user, lock=True)
    if not row or event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Спочатку збережіть прийом")
    plan = await linked_plan(uow, row, user)
    data = body.notes.model_dump(mode="json")
    if plan:
        await uow.session.refresh(plan, with_for_update=True)
        await plan_access(uow, plan, event.respondent_id, user)
        return await update_existing_plan(uow, plan, body, user)
    if body.revision != (plan.revision if plan else 0):
        raise HTTPException(409, conflict)
    if not plan and body.notes.state == "active":
        existing = await uow.session.scalar(
            select(CarePlan.id).where(
                CarePlan.respondent_id == event.respondent_id,
                CarePlan.primary_id == event.psychologist_id,
                CarePlan.state == "active",
            )
        )
        if existing:
            raise HTTPException(
                409,
                "Для цього психолога вже є чинний план. Приєднайте до нього прийом.",
            )
    if not plan:
        if data.get("result_ids"):
            raise HTTPException(
                422, "Спочатку збережіть план і приєднайте відповідний прийом"
            )
        plan = CarePlan(
            respondent_id=event.respondent_id,
            primary_id=event.psychologist_id,
            revision=0,
        )
        uow.session.add(plan)
    plan.details = data
    plan.state = data["state"]
    plan.revision += 1
    await uow.flush()
    row.plan_id = plan.id
    await discard_submitted_draft(uow.session, user, event_id, "new-plan")
    add_change(uow, plan, user, "Зміни плану допомоги")
    await commit(uow)
    return pack_plan(plan)


@router.get("/visits/{event_id}/documents/{form}")
async def preview_document(
    event_id: UUID,
    form: Literal["VIII", "IX", "X", "XI"],
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    event, visit = await visit_context(uow, event_id, user)
    if form == "IX":
        await require_certificate_allowed(uow, event, visit)
    plan = await linked_plan(uow, visit, user)
    if form == "VIII" and plan:
        return await plan_form(plan.id, uow, user)
    return download(form, await snapshot(uow, event, visit, plan, user, form))


REGISTRATION_CHANGED = "Редакцію змінено. Відкрийте поточну передачу з робочого столу."
CERTIFICATE_EXCLUDED = "Особисте звернення. Матеріали зберігаються в КПС без довідки Г.IX."


def certificate_excluded(visit, person):
    return bool(
        visit
        and visit.details.get("basis") == "self"
        and person.personnel_category in {
            PersonnelCategory.OFFICER,
            PersonnelCategory.CONTRACT,
            PersonnelCategory.EMPLOYEE,
        }
    )


async def require_certificate_allowed(uow, event, visit):
    person = await uow.users.get_by_id(event.respondent_id)
    if certificate_excluded(visit, person):
        raise HTTPException(409, CERTIFICATE_EXCLUDED)


def can_register(user):
    return (
        user.role == UserRole.psychologist and user.id in get_config().care_registrars
    )


async def available_registrars(uow, ids=None):
    if ids is None:
        ids = get_config().care_registrars
    rows = await uow.session.scalars(
        select(User)
        .where(
            User.id.in_(ids),
            User.role == UserRole.psychologist,
            User.is_active.is_(True),
            User.is_archived.is_(False),
        )
        .order_by(User.last_name, User.username)
    )
    return [{"id": row.id, "name": name(row)} for row in rows]


async def current_registration(uow, visit):
    return await uow.session.scalar(
        select(CareRegistrationRequest).where(
            CareRegistrationRequest.event_id == visit.event_id,
            CareRegistrationRequest.revision == visit.revision,
        )
    )


async def registration_label(uow, row, user):
    if row:
        return {
            "registrar": name(await uow.session.get(User, row.registrar_id)),
            "issued": row.certificate_id is not None,
            "can_register": (
                row.registrar_id == user.id
                and row.certificate_id is None
                and can_register(user)
            ),
        }
    return None


@router.post("/visits/{event_id}/registration", dependencies=[Depends(require_writes)])
async def request_registration(
    event_id: UUID,
    body: SendCertificate,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    event, visit = await visit_context(uow, event_id, user, lock=True)
    if (
        not visit
        or not visit.occurred
        or event.is_archived
        or visit.revision != body.revision
    ):
        raise HTTPException(409, conflict)
    await require_certificate_allowed(uow, event, visit)
    row = await current_registration(uow, visit)
    if row:
        if row.registrar_id != body.registrar_id:
            raise HTTPException(409, "Цю редакцію вже адресовано іншому діловоду")
        return await registration_label(uow, row, user)
    if body.registrar_id not in {r["id"] for r in await available_registrars(uow)}:
        raise HTTPException(422, "Оберіть призначеного діловода")
    row = CareRegistrationRequest(
        event_id=event_id,
        revision=visit.revision,
        sender_id=user.id,
        registrar_id=body.registrar_id,
    )
    uow.session.add(row)
    await commit(uow)
    return await registration_label(uow, row, user)


@router.get("/registrations/pending")
async def pending_registrations(uow: FromDishka[UnitOfWork], user: User = staff):
    if not can_register(user):
        return []
    query = (
        select(CareRegistrationRequest, User, CareVisit, Event.start_time, Event.end_time)
        .join(CareVisit, CareVisit.event_id == CareRegistrationRequest.event_id)
        .join(Event, Event.id == CareVisit.event_id)
        .join(User, User.id == CareVisit.respondent_id)
        .where(
            CareRegistrationRequest.registrar_id == user.id,
            CareRegistrationRequest.revision == CareVisit.revision,
            CareRegistrationRequest.certificate_id.is_(None),
            Event.is_archived.is_(False),
        )
        .order_by(CareRegistrationRequest.created_at, CareRegistrationRequest.id)
    )
    return [
        {
            "event_id": r.event_id, "date": visit.occurred, "person": name(person),
            "revision": r.revision, "start_time": start, "end_time": end,
        }
        for r, person, visit, start, end in await uow.session.execute(query)
        if not certificate_excluded(visit, person)
    ]


async def registry_context(uow, event_id, user, lock=False):
    if not can_register(user):
        raise HTTPException(403, "Потрібне призначення психологом-діловодом")
    service = EventService(uow)
    event = await (
        service._get_event_for_update(event_id)
        if lock
        else service._get_event_or_404(event_id)
    )
    visit = await uow.session.get(CareVisit, event_id)
    if not visit or not visit.occurred or event.activity_type != ActivityType.AID:
        raise HTTPException(404, "Завершений прийом не знайдено")
    return event, visit


async def addressed_packet(uow, visit, user):
    packet = await current_registration(uow, visit)
    if packet and packet.registrar_id == user.id:
        return packet
    previous = await uow.session.scalar(
        select(CareRegistrationRequest.id).where(
            CareRegistrationRequest.event_id == visit.event_id,
            CareRegistrationRequest.registrar_id == user.id,
        ).limit(1)
    )
    if previous:
        raise HTTPException(409, REGISTRATION_CHANGED)
    raise HTTPException(403, "Поточну редакцію не передано вам на реєстрацію")


async def issued_list(uow, event_id, registrar_id=None):
    stmt = (
        select(CareCertificate)
        .options(defer(CareCertificate.scan), defer(CareCertificate.snapshot))
        .where(CareCertificate.event_id == event_id)
        .order_by(CareCertificate.registered_on.desc(), CareCertificate.id.desc())
    )
    if registrar_id:
        stmt = stmt.where(CareCertificate.registrar_id == registrar_id)
    return [certificate_info(c) for c in await uow.session.scalars(stmt)]


@router.get("/visits/{event_id}/registration")
async def registration_context(
    event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff,
    revision: int | None = None,
):
    event, visit = await registry_context(uow, event_id, user)
    certificates = await issued_list(uow, event_id, user.id)
    try:
        packet = await addressed_packet(uow, visit, user)
    except HTTPException:
        if not certificates or revision is not None:
            raise
        packet = None
    if revision is not None and revision != visit.revision:
        raise HTTPException(409, REGISTRATION_CHANGED)
    person = await uow.users.get_by_id(event.respondent_id)
    excluded = certificate_excluded(visit, person)
    if excluded and revision is not None and not (packet and packet.certificate_id):
        raise HTTPException(409, CERTIFICATE_EXCLUDED)
    return {
        "event_id": event_id,
        "person": name(person),
        "revision": visit.revision,
        "occurred": visit.occurred,
        "archived": event.is_archived,
        "start_time": event.start_time,
        "end_time": event.end_time,
        "certificates": certificates,
        "can_register": bool(
            packet and not packet.certificate_id and not event.is_archived
            and get_config().care_writes_enabled and not excluded
        ),
        "certificate_excluded": excluded,
        "registration_sent": await registration_label(uow, packet, user),
    }


def certificate_info(row):
    return {
        "id": row.id,
        "number": row.register_number,
        "date": row.registered_on,
        "recipient": row.recipient,
    }


@router.post("/visits/{event_id}/certificates", dependencies=[Depends(require_writes)])
async def register_certificate(
    event_id: UUID, body: Registration, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, visit = await registry_context(uow, event_id, user, lock=True)
    prior = await uow.session.scalar(
        select(CareCertificate).where(CareCertificate.request_id == body.request_id)
    )
    packet = None
    if not prior:
        packet = await addressed_packet(uow, visit, user)
        if body.revision != visit.revision or event.is_archived:
            raise HTTPException(409, REGISTRATION_CHANGED)
        if packet.certificate_id:
            raise HTTPException(409, "Цю передачу на реєстрацію вже виконано")
        await require_certificate_allowed(uow, event, visit)
    scan, mime = decode_scan(body.scan)
    digest = hashlib.sha256(
        scan
        + json.dumps(
            body.model_dump(mode="json", exclude={"scan"}), sort_keys=True
        ).encode()
    ).hexdigest()
    if prior:
        if (
            prior.fingerprint != digest
            or prior.registrar_id != user.id
            or prior.event_id != event_id
        ):
            raise HTTPException(409, conflict)
        return certificate_info(prior)
    if not visit.occurred <= body.registered_on <= kyiv_day():
        raise HTTPException(422, "Перевірте дату реєстрації")
    doc = await snapshot(uow, event, visit, None, user, "IX")
    # Store only the fields used by the issued certificate. Private journal data stays in the visit.
    keys = (
        "person",
        "rank",
        "basis",
        "visit_date",
        "release_summary",
        "conclusion",
        "recommendation",
        "staff_rank",
        "responsible",
    )
    frozen = {k: doc[k] for k in keys}
    frozen.update(
        copy_label="Примірник № " + body.number,
        registration=f"{body.registered_on:%d.%m.%Y} · № {body.number} · {body.recipient}",
    )
    row = CareCertificate(
        request_id=body.request_id,
        event_id=event_id,
        registrar_id=user.id,
        registered_on=body.registered_on,
        register_number=body.number,
        recipient=body.recipient,
        snapshot=frozen,
        scan=scan,
        mime=mime,
        fingerprint=digest,
    )
    uow.session.add(row)
    try:
        await uow.flush()
    except IntegrityError as exc:
        await uow.rollback()
        raise HTTPException(409, conflict) from exc
    packet.certificate_id = row.id
    await commit(uow)
    return certificate_info(row)


@router.get("/visits/{event_id}/certificates/{certificate_id}/{kind}")
async def issued_document(
    event_id: UUID,
    certificate_id: UUID,
    kind: Literal["scan", "document"],
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    item = await uow.session.get(CareCertificate, certificate_id)
    if not item or item.event_id != event_id:
        raise HTTPException(404, "Довідку не знайдено")
    if not (can_register(user) and item.registrar_id == user.id):
        await visit_context(uow, event_id, user)
    if kind == "document":
        return download("IX", item.snapshot)
    return {
        "filename": "Довідка." + ("pdf" if item.mime == "application/pdf" else "jpeg"),
        "mime": item.mime,
        "data": base64.b64encode(item.scan).decode("ascii"),
    }


@router.post(
    "/visits/{event_id}/attach/{plan_id}", dependencies=[Depends(require_writes)]
)
async def attach(
    event_id: UUID, plan_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, visit = await visit_context(uow, event_id, user, lock=True)
    if not visit or event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Збережіть відкритий прийом")
    plan = await uow.session.get(CarePlan, plan_id, with_for_update=True)
    if (
        not plan
        or plan.respondent_id != event.respondent_id
        or plan.primary_id != event.psychologist_id
        or user.role != UserRole.admin
        and plan.primary_id != user.id
    ):
        raise HTTPException(404, "План не знайдено")
    if visit.plan_id == plan.id:
        return pack_plan(plan)
    if visit.plan_id or plan.state != "active":
        raise HTTPException(409, "Прийом або план уже змінено")
    visit.plan_id = plan.id
    visit.revision += 1
    add_change(uow, visit, user, "Прийом приєднано до плану допомоги")
    await commit(uow)
    return pack_plan(plan)


async def assigned_visit_psychologists(uow, respondent_id):
    items = await uow.assignments.get_all(
        respondent_id=respondent_id, active_only=True
    )
    today = kyiv_day()
    return {
        a.psychologist_id
        for a in items
        if "pss" in a.scopes
        and a.start_date <= today
        and (not a.end_date or a.end_date >= today)
    }


@router.post(
    "/visits/{event_id}/transfer/{revision}", dependencies=[Depends(require_writes)]
)
async def transfer(
    event_id: UUID, revision: int, uow: FromDishka[UnitOfWork], user: User = staff
):
    if user.role != UserRole.admin:
        raise HTTPException(403, "Зміну відповідального підтверджує керівник")
    event, visit = await visit_context(uow, event_id, user, lock=True)
    if not visit or not visit.plan_id:
        raise HTTPException(404, "План не знайдено")
    plan = await mandates.subject(uow.session, "plans", visit.plan_id)
    eligible = await assigned_visit_psychologists(uow, event.respondent_id)
    if len(eligible) != 1:
        raise HTTPException(409, "Спочатку перевірте чинне закріплення ПсС")
    primary = eligible.pop()
    if primary == plan.primary_id:
        return pack_plan(plan)
    if plan.revision != revision or plan.state != "active":
        raise HTTPException(409, conflict)
    await mandates.transfer_owner(
        uow.session, plan, primary, user.id, "Передано чинному закріпленому психологу"
    )
    await commit(uow)
    return pack_plan(plan)


@router.get("/visits/{event_id}/changes")
async def changes(
    event_id: UUID,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    offset: int = Query(0, ge=0),
):
    _, visit = await visit_context(uow, event_id, user)
    plan = await linked_plan(uow, visit, user)
    terms = [CareChange.event_id == event_id]
    if plan:
        terms.append(CareChange.plan_id == plan.id)
    q = (
        select(CareChange, User)
        .join(User, User.id == CareChange.author_id)
        .where(or_(*terms))
        .order_by(CareChange.created_at.desc(), CareChange.id.desc())
        .offset(offset)
        .limit(21)
    )
    records = (await uow.session.execute(q)).all()
    return {
        "more": len(records) > 20,
        "items": [
            {
                "at": r.created_at,
                "author": name(author),
                "revision": r.revision,
                "reason": r.reason,
                "kind": "plan" if r.plan_id else "visit",
            }
            for r, author in records[:20]
        ],
    }
