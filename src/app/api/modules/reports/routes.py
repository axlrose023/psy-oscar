import asyncio
import base64
from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import exists, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.access import period_access
from app.api.modules.adaptation.models import (
    AdaptationDocument,
    AdaptationPeriod,
    AdaptationStage,
)
from app.api.modules.care.routes import private_response, staff
from app.api.modules.events import calendar_access
from app.api.modules.events.enums import ActivityType
from app.api.modules.events.models import Event
from app.api.modules.reports.export import render
from app.api.modules.reports.models import ReportCopy
from app.api.modules.reports.schema import Issue, ReportFilter, SummaryPrint
from app.api.modules.reports.service import (
    digest,
    direction_label,
    now,
    personal_sections,
    scope_for,
    snapshot,
)
from app.api.modules.reports.workload import workload_value
from app.api.modules.selection.routes import leader
from app.api.modules.testing.group_studies import GROUP_METHODS, protocol_scope
from app.api.modules.testing.models import GroupProtocol
from app.api.modules.testing.services.report_access import person_scopes, report_access
from app.api.modules.testing.training.service import label
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])


@router.get("/options")
async def options(uow: FromDishka[UnitOfWork], user: User = staff):
    from app.api.modules.users.services.professional_access import subordinate_ids

    head = leader(user)
    area = await subordinate_ids(uow.session, user, kyiv_day())
    manage = area is None or bool(area - {user.id})
    if not head and not manage and user.role != UserRole.psychologist:
        raise HTTPException(403, "Потрібен клінічний доступ")
    people = (
        (
            await uow.session.scalars(
                select(User)
                .where(
                    User.role.in_([UserRole.admin, UserRole.psychologist]),
                    True if area is None or head else User.id.in_(area | {user.id}),
                )
                .order_by(User.last_name, User.username)
            )
        ).all()
        if head or manage
        else [user]
    )
    units = (
        list(
            await uow.session.scalars(
                select(Event.target_unit)
                .where(Event.target_unit.is_not(None), Event.target_unit != "")
                .distinct()
                .order_by(Event.target_unit)
            )
        )
        if head
        else []
    )
    return {
        "head": head,
        "can_select_staff": head or manage,
        "can_issue": head and get_config().report_writes_enabled,
        "psychologists": [{"id": p.id, "name": label(p)} for p in people],
        "units": units,
    }


@router.get("/people/{person_id}/options")
async def personal_options(
    person_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    db = uow.session
    person = await db.get(User, person_id)
    if not person or person.role != UserRole.respondent:
        raise HTTPException(404, "Картку не знайдено")
    scopes = await person_scopes(db, user, person_id)
    access = await report_access(db, user, person_id, scopes)
    head = leader(user)
    sections = (
        await personal_sections(db, user, person_id, head, scopes)
        if access["can_view_summary"]
        else []
    )
    directions = [
        direction
        for direction in ActivityType
        if access["can_view_summary"] and (head or scope_for(direction) in scopes)
    ]
    return {**access, "sections": sorted(sections), "directions": directions}


@router.post("/personal-print/{fmt}")
async def personal_print(
    fmt: Literal["doc", "pdf"],
    body: SummaryPrint,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    if body.filters.scope != "person":
        raise HTTPException(422, "Для друку КПС оберіть людину")
    db = uow.session
    data = await snapshot(db, user, body.filters)
    if digest(data) != body.version:
        raise HTTPException(409, "Дані змінилися. Оновіть звіт.")
    draft = {
        **data,
        "author": label(user),
        "direction_label": direction_label(body.filters),
    }
    files = await asyncio.to_thread(render, draft, (fmt,))
    if digest(await snapshot(db, user, body.filters)) != body.version:
        raise HTTPException(409, "Дані змінилися під час друку. Оновіть звіт.")
    return {
        "filename": f"КПС-{body.filters.person}.{fmt}",
        "mime": "application/pdf" if fmt == "pdf" else "application/msword",
        "data": base64.b64encode(files[fmt]).decode(),
    }


async def attach_preview_sources(db, user, rows):
    stage, period, doc = AdaptationStage, AdaptationPeriod, AdaptationDocument
    allowed = period_access(user, kyiv_day())
    for section, key in (("adaptation", stage.id), ("documents", doc.id)):
        candidates = {
            UUID(row["id"]): row
            for row in rows.get(section, ())
            if row["direction"] == ActivityType.ADAPTATION
        }
        if not candidates:
            continue
        query = select(key, period.id, stage.id).select_from(stage)
        if section == "documents":
            query = query.add_columns(doc.number).join(doc, doc.stage_id == stage.id)
        query = (
            query.join(period, period.id == stage.period_id)
            .join(User, User.id == period.respondent_id)
            .where(key.in_(candidates), allowed)
        )
        for row_id, period_id, stage_id, *number in await db.execute(query):
            source = {"period_id": period_id, "stage_id": stage_id}
            if number:
                source.update(document_id=row_id, document_number=number[0])
            candidates[row_id]["source"] = source

    candidates = {}
    for row in rows.get("screening", ()):
        if row["direction"] == ActivityType.SPD:
            event_id, method = row["id"].split("/", 1)
            candidates[UUID(event_id), method] = row
    if candidates:
        group = GroupProtocol
        own_events = None if user.role == UserRole.admin else {user.id}
        query = (
            select(group.event_id, group.method)
            .join(Event, Event.id == group.event_id)
            .where(
                tuple_(group.event_id, group.method).in_(candidates),
                group.method.in_(GROUP_METHODS),
                Event.activity_type == ActivityType.SPD,
                Event.respondent_id.is_(None),
                calendar_access.scope(own_events),
                protocol_scope(user),
                group.finalized_at.is_not(None),
            )
        )
        for event_id, method in await db.execute(query):
            candidates[event_id, method]["source"] = {
                "event_id": event_id,
                "method": method,
            }


@router.post("/preview")
async def preview(
    filters: ReportFilter,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    offset: int = Query(0, ge=0),
    section: str | None = None,
):
    data = await snapshot(uow.session, user, filters)
    version = digest(data)
    if workload := data.get("workload"):
        for line in workload["lines"]:
            line["formatted_amount"] = workload_value(line["amount"], line["unit"])
    rows = data.pop("rows")
    if section and section not in rows:
        raise HTTPException(403, "Розділ недоступний для обраної області")
    data["rows"] = {
        k: v[offset : offset + 50]
        for k, v in rows.items()
        if not section or k == section
    }
    await attach_preview_sources(uow.session, user, data["rows"])
    return {
        **data,
        "version": version,
        "as_of": now(),
        "can_issue": leader(user) and get_config().report_writes_enabled,
    }


def issue_access(user):
    if not leader(user):
        raise HTTPException(
            403, "Видача зведеного примірника потребує повноважень керівника"
        )


def meta(copy, superseded=False):
    filters = copy.snapshot["filters"]
    return {
        "id": copy.id,
        "number": copy.number,
        "recipient": copy.recipient,
        "issued": copy.created_at,
        "previous_id": copy.previous_id,
        "start": filters["start"],
        "end": filters["end"],
        "superseded": superseded,
    }


@router.post("/copies")
async def copies(
    filters: ReportFilter,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    offset: int = Query(0, ge=0),
):
    issue_access(user)
    # Scope selection is matched against the stored filter, including the historical unit.
    newer = aliased(ReportCopy)
    replaced = exists().where(newer.previous_id == ReportCopy.id)
    q = select(ReportCopy, replaced).where(
        ReportCopy.snapshot["filters"]["scope"].as_string() == filters.scope
    )
    for k in ("person", "psychologist", "unit"):
        v = getattr(filters, k)
        if k == "psychologist" and filters.scope == "psychologist" and v is None:
            v = user.id
        if v is not None:
            q = q.where(ReportCopy.snapshot["filters"][k].as_string() == str(v))
    if filters.scope == "unit" and filters.unknown_unit:
        q = q.where(
            ReportCopy.snapshot["filters"]["unknown_unit"].as_boolean().is_(True)
        )
    return [
        meta(c, superseded)
        for c, superseded in await uow.session.execute(
            q.order_by(
                ReportCopy.created_at.desc(), replaced.asc(), ReportCopy.id.desc()
            )
            .offset(offset)
            .limit(51)
        )
    ]


@router.put("/copies/{key}")
async def issue(
    key: UUID, body: Issue, uow: FromDishka[UnitOfWork], user: User = staff
):
    issue_access(user)
    db = uow.session
    fingerprint = digest(body.model_dump(mode="json"))

    actor_id = user.id

    def replay(row):
        if row.author_id != actor_id or row.fingerprint != fingerprint:
            raise HTTPException(409, "Ключ вже використано для іншого примірника")
        return meta(row)

    existing = await db.get(ReportCopy, key)
    if existing:
        return replay(existing)
    if not get_config().report_writes_enabled:
        raise HTTPException(409, "Видачу призупинено")
    filters = body.filters
    data = await snapshot(db, user, filters)
    if digest(data) != body.version:
        raise HTTPException(409, "Джерела змінилися. Оновіть попередній перегляд")
    if body.previous_id:
        prev = await db.get(ReportCopy, body.previous_id)
        if not prev or any(
            prev.snapshot["filters"].get(k) != data["filters"].get(k)
            for k in ("scope", "person", "psychologist", "unit", "unknown_unit")
        ):
            raise HTTPException(422, "Оберіть попередній примірник цієї області")
    issued = {
        **data,
        "number": body.number,
        "recipient": body.recipient,
        "author": label(user),
        "reason": body.reason,
        "issued": now().date().isoformat(),
        "direction_label": direction_label(filters),
    }
    files = await asyncio.to_thread(render, issued)
    if digest(await snapshot(db, user, filters)) != body.version:
        raise HTTPException(
            409, "Джерела змінилися під час формування. Оновіть перегляд"
        )
    row = ReportCopy(
        id=key,
        author_id=user.id,
        number=body.number,
        recipient=body.recipient,
        previous_id=body.previous_id,
        reason=body.reason,
        fingerprint=fingerprint,
        snapshot=issued,
        word=files["docx"],
        doc=files["doc"],
        pdf=files["pdf"],
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.get(ReportCopy, key)
        if existing:
            return replay(existing)
        raise HTTPException(
            409, "Номер або наступну редакцію вже зареєстровано"
        ) from None
    return meta(row)


@router.get("/copies/{key}/{fmt}")
async def download(
    key: UUID,
    fmt: Literal["docx", "doc", "pdf"],
    uow: FromDishka[UnitOfWork],
    user: User = staff,
):
    issue_access(user)
    column = {"docx": ReportCopy.word, "doc": ReportCopy.doc, "pdf": ReportCopy.pdf}[
        fmt
    ]
    blob = await uow.session.scalar(select(column).where(ReportCopy.id == key))
    if blob is None:
        raise HTTPException(404, "Примірник не знайдено")
    return {
        "data": base64.b64encode(blob).decode(),
        "filename": f"Витяг-{key}.{fmt}",
        "mime": {
            "pdf": "application/pdf",
            "doc": "application/msword",
            "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }[fmt],
    }
