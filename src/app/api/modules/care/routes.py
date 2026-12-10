"""Individual consultations share the calendar event, but keep private notes apart."""

import base64
import datetime
import hashlib
import json
from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import defer

from app.api.common.scans import decode_scan
from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.care.access import has_care_scope
from app.api.modules.care.documents import download, name, snapshot
from app.api.modules.care.models import CareCertificate, CareChange, CarePlan, CareVisit
from app.api.modules.care.schema import (
    Appointment,
    PlanUpdate,
    Registration,
    VisitNotes,
    VisitUpdate,
)
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.events.schema import CreateEventRequest
from app.api.modules.events.services.event import EventService
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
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


async def visit_context(uow, event_id, user, lock=False):
    service = EventService(uow)
    event = await (
        service._get_event_for_update(event_id)
        if lock
        else service._get_event_or_404(event_id)
    )
    service._ensure_can_modify(event, user)
    if event.activity_type != ActivityType.AID or not event.respondent_id:
        raise HTTPException(409, "Оберіть індивідуальний захід психологічної допомоги")
    await person_access(uow, event.respondent_id, user)
    visit = await uow.session.get(CareVisit, event_id)
    return event, visit


def pack_plan(plan):
    return (
        {
            "id": plan.id,
            "primary_id": plan.primary_id,
            "revision": plan.revision,
            "notes": plan.details,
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
        "status": event.status,
        "archived": event.is_archived,
        "revision": visit.revision if visit else 0,
        "occurred": visit.occurred if visit else None,
        "notes": visit.details if visit else VisitNotes().model_dump(mode="json"),
        "previous_id": visit.previous_id if visit else None,
        "plan_id": visit.plan_id if visit else None,
    }


async def linked_plan(uow, visit, user):
    plan = (
        await uow.session.get(CarePlan, visit.plan_id)
        if visit and visit.plan_id
        else None
    )
    if plan and user.role != UserRole.admin and plan.primary_id != user.id:
        raise HTTPException(403, "План веде інший психолог")
    return plan


def add_change(uow, row, user, reason):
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
    today = datetime.date.today()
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
        select(CareVisit.event_id)
        .join(CarePlan, CarePlan.id == CareVisit.plan_id)
        .join(Event, Event.id == CareVisit.event_id)
        .where(*terms, CarePlan.state == "active")
    )
    if user.role != UserRole.admin:
        active_query = active_query.where(CarePlan.primary_id == user.id)
    active = await uow.session.scalar(
        active_query.order_by(Event.date.desc(), Event.id.desc()).limit(1)
    )
    return {
        "can_write": get_config().care_writes_enabled,
        "active_plan_event": active,
        "items": records[:limit],
        "more": len(records) > limit,
        "next": upcoming,
    }


@router.post("/people/{person_id}/visits", dependencies=[Depends(require_writes)])
async def start_visit(
    person_id: UUID, body: Appointment, uow: FromDishka[UnitOfWork], user: User = staff
):
    await person_access(uow, person_id, user, lock=True)
    db = uow.session
    data = body.model_dump(mode="json")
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
    plan = None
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
        plan = await linked_plan(uow, prior, user)
    event = await EventService(uow).prepare_event(
        CreateEventRequest(
            date=body.date,
            start_time=body.start_time,
            end_time=body.end_time,
            activity_type=ActivityType.AID,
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
        plan_id=plan.id if plan and plan.state == "active" else None,
        revision=1,
        details=VisitNotes().model_dump(mode="json"),
        initial_request=data,
    )
    db.add(row)
    await db.flush()
    add_change(uow, row, user, "Створено прийом")
    await commit(uow)
    return pack_visit(event, row)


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
    result["plan"] = pack_plan(await linked_plan(uow, visit, user))
    result["next_id"] = await uow.session.scalar(
        select(CareVisit.event_id).where(CareVisit.previous_id == event_id)
    )
    result["certificates"] = await issued_list(uow, event_id)
    result["can_write"] = get_config().care_writes_enabled
    result["can_register"] = get_config().care_writes_enabled and can_register(user)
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
                } | {"date": prev.date}
    return result


@router.put("/visits/{event_id}", dependencies=[Depends(require_writes)])
async def save_visit(
    event_id: UUID, body: VisitUpdate, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, row = await visit_context(uow, event_id, user, lock=True)
    data = body.notes.model_dump(mode="json")
    if row and row.details == data and (not body.complete or row.occurred):
        return pack_visit(event, row)
    if event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Прийом закрито для змін")
    original = row.details if row else VisitNotes().model_dump(mode="json")
    if user.role != UserRole.admin and any(
        original[k] != data[k] for k in BASIS_FIELDS
    ):
        raise HTTPException(403, "Підставу реєструє психолог рівня 1")
    if body.revision != (row.revision if row else 0):
        raise HTTPException(409, conflict)
    if event.status == EventStatus.COMPLETED and not body.correction:
        raise HTTPException(409, "Укажіть причину доповнення завершеного прийому")
    if body.complete and (not data["conclusion"] or event.date > datetime.date.today()):
        raise HTTPException(
            422, "Для завершення потрібні висновок та фактична дата прийому"
        )
    if not row:
        row = CareVisit(
            event_id=event_id,
            respondent_id=event.respondent_id,
            created_by=user.id,
            revision=0,
        )
        uow.session.add(row)
    row.details = data
    row.revision += 1
    if body.complete or event.status == EventStatus.COMPLETED:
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
    )
    await commit(uow)
    return pack_visit(event, row)


@router.put("/visits/{event_id}/plan", dependencies=[Depends(require_writes)])
async def save_plan(
    event_id: UUID, body: PlanUpdate, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, row = await visit_context(uow, event_id, user, lock=True)
    await person_access(uow, event.respondent_id, user, lock=True)
    if not row or event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Спочатку збережіть прийом")
    plan = await linked_plan(uow, row, user)
    data = body.notes.model_dump(mode="json")
    if plan:
        await uow.session.refresh(plan, with_for_update=True)
        if plan.details == data:
            return pack_plan(plan)
        if plan.state != "active":
            raise HTTPException(409, "Цей план завершено")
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
    plan = await linked_plan(uow, visit, user)
    return download(form, await snapshot(uow, event, visit, plan, user, form))


def can_register(user):
    return (
        user.role == UserRole.psychologist and user.id in get_config().care_registrars
    )


async def registry_context(uow, event_id, user, lock=False):
    if not can_register(user):
        raise HTTPException(403, "Потрібне призначення психологом-діловодом")
    service = EventService(uow)
    event = await (
        service._get_event_for_update(event_id)
        if lock
        else service._get_event_or_404(event_id)
    )
    # Explicit inclusion in this event allows only the certificate and its registration.
    service._ensure_can_modify(event, user)
    visit = await uow.session.get(CareVisit, event_id)
    if not visit or not visit.occurred or event.activity_type != ActivityType.AID:
        raise HTTPException(404, "Завершений прийом не знайдено")
    return event, visit


async def issued_list(uow, event_id):
    stmt = (
        select(CareCertificate)
        .options(defer(CareCertificate.scan), defer(CareCertificate.snapshot))
        .where(CareCertificate.event_id == event_id)
        .order_by(CareCertificate.registered_on.desc(), CareCertificate.id.desc())
    )
    return [certificate_info(c) for c in await uow.session.scalars(stmt)]


@router.get("/visits/{event_id}/registration")
async def registration_context(
    event_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    event, visit = await registry_context(uow, event_id, user)
    person = await uow.users.get_by_id(event.respondent_id)
    return {
        "event_id": event_id,
        "person": name(person),
        "revision": visit.revision,
        "occurred": visit.occurred,
        "archived": event.is_archived,
        "certificates": await issued_list(uow, event_id),
        "can_register": get_config().care_writes_enabled,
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
    scan, mime = decode_scan(body.scan)
    digest = hashlib.sha256(
        scan
        + json.dumps(
            body.model_dump(mode="json", exclude={"scan"}), sort_keys=True
        ).encode()
    ).hexdigest()
    prior = await uow.session.scalar(
        select(CareCertificate).where(CareCertificate.request_id == body.request_id)
    )
    if prior:
        if (
            prior.fingerprint != digest
            or prior.registrar_id != user.id
            or prior.event_id != event_id
        ):
            raise HTTPException(409, conflict)
        return certificate_info(prior)
    if body.revision != visit.revision or event.is_archived:
        raise HTTPException(409, conflict)
    if not visit.occurred <= body.registered_on <= datetime.date.today():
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
    if can_register(user):
        await registry_context(uow, event_id, user)
    else:
        await visit_context(uow, event_id, user)
    item = await uow.session.get(CareCertificate, certificate_id)
    if not item or item.event_id != event_id:
        raise HTTPException(404, "Довідку не знайдено")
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
    plan = await uow.session.get(CarePlan, visit.plan_id, with_for_update=True)
    items = await uow.assignments.get_all(
        respondent_id=event.respondent_id, active_only=True
    )
    today = datetime.date.today()
    eligible = {
        a.psychologist_id
        for a in items
        if "pss" in a.scopes
        and a.start_date <= today
        and (not a.end_date or a.end_date >= today)
    }
    if len(eligible) != 1:
        raise HTTPException(409, "Спочатку перевірте чинне закріплення ПсС")
    primary = eligible.pop()
    if primary == plan.primary_id:
        return pack_plan(plan)
    if plan.revision != revision or plan.state != "active":
        raise HTTPException(409, conflict)
    plan.primary_id = primary
    plan.revision += 1
    add_change(uow, plan, user, "Передано чинному закріпленому психологу")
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
