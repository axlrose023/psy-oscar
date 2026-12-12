"""A time-limited professional responsibility for exactly one care object."""

from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.models import AdaptationPeriod
from app.api.modules.care.access import guard_unfinished_visit
from app.api.modules.care.documents import name
from app.api.modules.care.models import CareChange, CarePlan
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import ProfessionalMandate, User
from app.api.modules.users.services.professional_access import (
    subordinate_ids,
    valid_dates,
)
from app.settings import get_config


class MandateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    recipient_id: UUID
    request_id: UUID
    expected_revision: int = Field(ge=1)
    start_date: date
    end_date: date
    basis: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def interval(self):
        if self.end_date < self.start_date:
            raise ValueError("Кінець допуску передує початку")
        return self


SubjectKind = Literal["plans", "periods"]


def subject_column(obj):
    return (
        ProfessionalMandate.plan_id
        if isinstance(obj, CarePlan)
        else ProfessionalMandate.period_id
    )


def owner(obj):
    return obj.primary_id if isinstance(obj, CarePlan) else obj.psychologist_id


async def subject(db, kind: SubjectKind, key: UUID):
    model = CarePlan if kind == "plans" else AdaptationPeriod
    obj = await db.scalar(
        select(model)
        .where(model.id == key)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if obj is None:
        raise HTTPException(404, "Предмет доручення не знайдено")
    return obj


async def authorized(db, actor, obj, recipient_id):
    area = await subordinate_ids(db, actor, kyiv_day())
    if area is not None and not {owner(obj), recipient_id}.issubset(area):
        raise HTTPException(403, "Доручення оформлює керівник обох фахівців")


def check_writes(obj):
    cfg = get_config()
    enabled = (
        cfg.care_writes_enabled
        if isinstance(obj, CarePlan)
        else cfg.adaptation_writes_enabled
    )
    if not enabled:
        raise HTTPException(409, "Записи за цим напрямом призупинено")


async def active_grant(db, obj, user, *, on=None):
    if not user.is_active or user.is_archived or owner(obj) != user.id:
        return False
    return bool(
        await db.scalar(
            select(ProfessionalMandate.id)
            .where(
                subject_column(obj) == obj.id,
                ProfessionalMandate.recipient_id == user.id,
                ProfessionalMandate.revoked_at.is_(None),
                ProfessionalMandate.applied_at.is_not(None),
                *valid_dates(ProfessionalMandate, on or kyiv_day()),
            )
            .limit(1)
        )
    )


async def close_grants(db, obj, *, except_id=None):
    q = update(ProfessionalMandate).where(
        subject_column(obj) == obj.id, ProfessionalMandate.revoked_at.is_(None)
    )
    if except_id:
        q = q.where(ProfessionalMandate.id != except_id)
    await db.execute(q.values(revoked_at=datetime.now(UTC)))


async def transfer_owner(
    db, obj, recipient_id, issuer_id, reason, *, except_grant=None
):
    previous = owner(obj)
    if isinstance(obj, CarePlan):
        await guard_unfinished_visit(
            db, obj.respondent_id, previous, kyiv_day(), plan_id=obj.id
        )
        other = await db.scalar(
            select(CarePlan.id).where(
                CarePlan.id != obj.id,
                CarePlan.respondent_id == obj.respondent_id,
                CarePlan.primary_id == recipient_id,
                CarePlan.state == "active",
            )
        )
        if other:
            raise HTTPException(
                409, "plan_conflict: у психолога вже є активний план цієї людини"
            )
    await close_grants(db, obj, except_id=except_grant)
    obj.revision += 1
    if isinstance(obj, CarePlan):
        source = await db.scalar(
            select(CareChange).where(
                CareChange.plan_id == obj.id, CareChange.revision == obj.revision - 1
            )
        )
        packet = source.snapshot.get("prepared_contacts") if source else None
        released = {}
        if (
            packet
            and source.author_id == previous
            and packet["recipient_id"] == str(recipient_id)
        ):
            released["released_contacts"] = {
                "recipient_id": str(recipient_id),
                "source_revision": source.revision,
                "contacts": packet["contacts"],
                "source_id": str(source.id),
            }
        obj.primary_id = recipient_id
        db.add(
            CareChange(
                plan_id=obj.id,
                revision=obj.revision,
                author_id=issuer_id,
                reason=reason,
                snapshot={
                    **released,
                    "notes": obj.details,
                    "previous_owner": str(previous),
                    "primary_id": str(recipient_id),
                },
            )
        )
    else:
        obj.psychologist_id = recipient_id
        obj.history = [
            *obj.history,
            {
                "author": str(issuer_id),
                "at": datetime.now(UTC).isoformat(),
                "values": {
                    "previous_owner": str(previous),
                    "owner": str(recipient_id),
                    "basis": reason,
                },
            },
        ]


async def validate_transfer(db, obj, command, issuer):
    check_writes(obj)
    await authorized(db, issuer, obj, command.recipient_id)
    recipient = await db.get(User, command.recipient_id)
    person = await db.get(User, obj.respondent_id)
    if (
        not recipient
        or recipient.role != UserRole.psychologist
        or not recipient.is_active
        or recipient.is_archived
    ):
        raise HTTPException(409, "Оберіть активного психолога")
    if not person or person.is_archived:
        raise HTTPException(409, "КПС в архіві")
    if obj.revision != command.expected_revision or (
        obj.state != "active" if isinstance(obj, CarePlan) else obj.closed
    ):
        raise HTTPException(409, "Предмет змінився. Перегляньте поточну редакцію.")
    if owner(obj) == recipient.id:
        raise HTTPException(409, "Цей фахівець уже відповідальний")


def receipt(row):
    return {
        k: getattr(row, k)
        for k in (
            "id",
            "plan_id",
            "period_id",
            "recipient_id",
            "start_date",
            "end_date",
            "applied_at",
            "revoked_at",
            "review_reason",
        )
    }


async def issue(uow, kind, key, command, issuer):
    db = uow.session
    obj = await subject(db, kind, key)
    await authorized(db, issuer, obj, command.recipient_id)
    existing = await db.scalar(
        select(ProfessionalMandate).where(
            ProfessionalMandate.request_id == command.request_id
        )
    )
    if existing:
        if (
            existing.issuer_id != issuer.id
            or getattr(existing, subject_column(obj).key) != key
            or any(
                getattr(existing, field) != value
                for field, value in command.model_dump().items()
            )
        ):
            raise HTTPException(409, "Ключ використано для іншого доручення")
        return receipt(existing)
    today = kyiv_day()
    if command.start_date < today:
        raise HTTPException(422, "Оберіть сьогоднішню або майбутню дату")
    await validate_transfer(db, obj, command, issuer)
    pending = await db.scalar(
        select(ProfessionalMandate.id)
        .where(
            subject_column(obj) == key,
            ProfessionalMandate.revoked_at.is_(None),
            ProfessionalMandate.applied_at.is_(None),
            ProfessionalMandate.review_reason.is_(None),
        )
        .limit(1)
    )
    if pending:
        raise HTTPException(409, "За цим предметом уже заплановано передачу")
    row = ProfessionalMandate(
        **command.model_dump(), **{subject_column(obj).key: key}, issuer_id=issuer.id
    )
    try:
        if command.start_date == today:
            await transfer_owner(db, obj, row.recipient_id, issuer.id, row.basis)
            row.applied_at = datetime.now(UTC)
        db.add(row)
        await uow.commit()
    except IntegrityError as exc:
        await uow.rollback()
        raise HTTPException(
            409, "Передача перетинається з іншою зміною. Оновіть запис."
        ) from exc
    return receipt(row)


async def apply_due(uow):
    if not get_config().assignment_writes_enabled:
        return
    db = uow.session
    today = kyiv_day()
    due = (
        await db.execute(
            select(
                ProfessionalMandate.id,
                ProfessionalMandate.plan_id,
                ProfessionalMandate.period_id,
            )
            .where(
                ProfessionalMandate.start_date <= today,
                ProfessionalMandate.applied_at.is_(None),
                ProfessionalMandate.revoked_at.is_(None),
                ProfessionalMandate.review_reason.is_(None),
            )
            .order_by(ProfessionalMandate.start_date, ProfessionalMandate.id)
        )
    ).all()
    for row_id, plan_id, period_id in due:
        obj = await subject(db, "plans" if plan_id else "periods", plan_id or period_id)
        row = await db.get(ProfessionalMandate, row_id, populate_existing=True)
        if row.applied_at or row.revoked_at or row.review_reason:
            await uow.commit()
            continue
        issuer = await db.get(User, row.issuer_id)
        try:
            async with db.begin_nested():
                if row.end_date < today:
                    raise HTTPException(409, "Строк передачі минув")
                await validate_transfer(db, obj, row, issuer)
                await transfer_owner(
                    db, obj, row.recipient_id, issuer.id, row.basis, except_grant=row.id
                )
                row.applied_at = datetime.now(UTC)
        except (HTTPException, IntegrityError) as exc:
            row.review_reason = (
                exc.detail
                if isinstance(exc, HTTPException)
                else "Конфлікт активних планів"
            )
        await uow.commit()


async def revoke(uow, kind, key, mandate_id, issuer):
    db = uow.session
    obj = await subject(db, kind, key)
    row = await db.get(ProfessionalMandate, mandate_id)
    if not row or getattr(row, subject_column(obj).key) != key:
        raise HTTPException(404, "Допуск не знайдено")
    await authorized(db, issuer, obj, row.recipient_id)
    check_writes(obj)
    if not row.revoked_at:
        row.revoked_at = datetime.now(UTC)
        await uow.commit()
    return receipt(row)


async def candidates(uow, subject, actor, preparing=False):
    if not get_config().assignment_writes_enabled:
        return []
    owner_id = owner(subject)
    query = select(User).where(
        User.role == UserRole.psychologist,
        User.is_active.is_(True),
        User.is_archived.is_(False),
        User.id != owner_id,
    )
    if not preparing:
        area = await subordinate_ids(uow.session, actor, kyiv_day())
        if area is not None:
            if owner_id not in area:
                return []
            query = query.where(User.id.in_(area))
    return [
        {"id": row.id, "name": name(row)}
        for row in await uow.session.scalars(
            query.order_by(User.last_name, User.username)
        )
    ]


async def controls(uow, subject, user):
    if isinstance(subject, CarePlan) and not (
        get_config().care_writes_enabled and get_config().assignment_writes_enabled
    ):
        return {}
    options = await candidates(uow, subject, user)
    is_plan = isinstance(subject, CarePlan)
    if not options and not is_plan:
        return {}
    model = ProfessionalMandate
    current = [
        subject_column(subject) == subject.id,
        model.revoked_at.is_(None),
        model.end_date >= kyiv_day(),
    ]
    if not is_plan:
        current.append(model.review_reason.is_(None))
    active = await uow.session.scalar(
        select(model)
        .where(*current)
        .order_by(model.start_date.desc(), model.id.desc())
        .limit(1)
    )
    if active and is_plan:
        try:
            await authorized(uow.session, user, subject, active.recipient_id)
        except HTTPException:
            active = None
    if is_plan and options:
        packet = CareChange.snapshot["prepared_contacts"]["recipient_id"].as_string()
        # Management needs the packet's recipient and revision, never its contacts.
        prepared = (
            await uow.session.execute(
                select(packet, CareChange.revision)
                .where(
                    CareChange.plan_id == subject.id,
                    CareChange.author_id == subject.primary_id,
                    packet.is_not(None),
                )
                .order_by(CareChange.revision.desc())
                .limit(1)
            )
        ).first()
        if prepared:
            recipient, revision = prepared
            options = [
                {
                    **option,
                    "handover_status": (
                        "ready" if revision == subject.revision else "stale"
                    ) if str(option["id"]) == recipient else "none",
                }
                for option in options
            ]
    return {
        "transfer_options": options,
        "mandate": receipt(active) if active else None,
    }
