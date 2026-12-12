"""Encounter-based group protocols. Only aggregate paper data enters this record."""

import base64
import datetime
from typing import Annotated, Literal, get_args
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.manager import EventManager
from app.api.modules.testing.group_documents import render_group_document
from app.api.modules.testing.models import GroupProtocol
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork

Method = Literal["climate", "sociometry", "morale", "readiness", "leadership"]
GROUP_METHODS = get_args(Method)
Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]
router = APIRouter(route_class=DishkaRoute)
GROUP_ACTIVITIES = (ActivityType.SPD, ActivityType.SCREENING)


def protocol_scope(user):
    return True if user.role == UserRole.admin else GroupProtocol.owner_id == user.id


class GroupIndicator(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Label
    option: Label
    count: int = Field(ge=0, le=100000)
    previous_count: int | None = Field(None, ge=0, le=100000)


class Protocol(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: Method
    unit: Label
    basis: Label
    planned: bool
    starts: datetime.date
    ends: datetime.date
    approved_by: Note = ""
    listed: int | None = Field(None, ge=0, le=100000)
    received: int = Field(0, ge=0, le=100000)
    excluded: int = Field(0, ge=0, le=100000)
    exclusion_reason: Note = ""
    indicators: list[GroupIndicator] = Field(default_factory=list, max_length=300)
    previous_total: int | None = Field(None, ge=0, le=100000)
    previous_date: datetime.date | None = None
    comparison: Note = ""
    conclusion: Note = ""
    recipient: Note = ""
    registration: Note = ""
    finalize: bool = False
    revision: int = Field(0, ge=0)

    @model_validator(mode="after")
    def consistent(self):
        if self.ends < self.starts:
            raise ValueError("Кінець періоду має бути після його початку")
        if self.excluded > self.received or (
            self.listed is not None and self.received > self.listed
        ):
            raise ValueError("Перевірте чисельність і кількість бланків")
        if self.excluded and not self.exclusion_reason:
            raise ValueError("Вкажіть причину виключення бланків")
        if self.previous_date and self.previous_date >= self.ends:
            raise ValueError(
                "Дата попереднього дослідження має передувати завершенню поточного"
            )
        labels = set()
        for indicator in self.indicators:
            key = (indicator.question.casefold(), indicator.option.casefold())
            if key in labels or indicator.count > self.received - self.excluded:
                raise ValueError(
                    "Перевірте повтори варіантів і кількість прийнятих бланків"
                )
            if indicator.previous_count is not None and (
                self.previous_date is None
                or self.previous_total is None
                or indicator.previous_count > self.previous_total
            ):
                raise ValueError(
                    "Для порівняння вкажіть дату й кількість бланків попереднього дослідження"
                )
            labels.add(key)
        if self.finalize and self.ends > kyiv_day():
            raise ValueError(
                "Дослідження можна завершити в останній день його періоду або пізніше"
            )
        if self.finalize and (
            self.listed is None
            or not all(
                (self.conclusion, self.approved_by, self.recipient, self.registration)
            )
        ):
            raise ValueError(
                "Для завершення вкажіть чисельність на дату завершення, затвердження, висновок, адресата й реєстрацію"
            )
        return self


def summary(row):
    data = row.recorded
    accepted = data["received"] - data["excluded"]
    return {
        **data,
        "method": row.method,
        "revision": row.revision,
        "finalized_at": row.finalized_at,
        "accepted": accepted,
        "coverage": round(100 * data["received"] / data["listed"], 2)
        if data["listed"]
        else None,
    }


async def event_context(event_id, uow, user, *, lock=False):
    manager = EventManager(uow)
    event = await (
        manager._get_event_for_update(event_id)
        if lock
        else manager._get_event_or_404(event_id)
    )
    manager._ensure_can_modify(event, user)
    if (
        event.activity_type not in GROUP_ACTIVITIES
        or event.respondent_id
    ):
        raise HTTPException(400, "Оберіть захід СПД або груповий скринінг")
    return event


@router.get("/{event_id}")
async def get_protocols(
    event_id: UUID,
    response: Response,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
):
    await event_context(event_id, uow, user)
    query = select(GroupProtocol).where(
        GroupProtocol.event_id == event_id, protocol_scope(user)
    )
    response.headers["Cache-Control"] = "no-store"
    return [
        summary(row)
        for row in await uow.session.scalars(query.order_by(GroupProtocol.method))
    ]


@router.put("/{event_id}")
async def save_protocol(
    event_id: UUID,
    body: Protocol,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
):
    event = await event_context(event_id, uow, user, lock=True)
    if event.is_archived or event.status == EventStatus.CANCELLED:
        raise HTTPException(409, "Захід закрито для редагування")
    db = uow.session
    key = (event_id, body.method)
    data = body.model_dump(mode="json", exclude={"revision", "finalize"})
    row = await db.get(GroupProtocol, key)
    if row and row.owner_id != user.id and user.role != UserRole.admin:
        raise HTTPException(403, "Протокол веде відповідальний психолог")
    data["author"] = (
        row.recorded["author"]
        if row
        else (
            " ".join(filter(None, (user.last_name, user.first_name, user.patronymic)))
            or user.username
        )
    )
    data["edition"] = "Додатки А і Г, 2026-11"
    if row and row.recorded == data and bool(row.finalized_at) == body.finalize:
        return summary(row)
    changes = {
        "recorded": data,
        "revision": body.revision + 1,
        "finalized_at": datetime.datetime.now(datetime.UTC) if body.finalize else None,
    }
    conflict = (
        "Протокол завершено або змінено в іншому вікні. Відкрийте актуальний запис."
    )
    if row:
        result = await db.execute(
            update(GroupProtocol)
            .where(
                GroupProtocol.event_id == event_id,
                GroupProtocol.method == body.method,
                GroupProtocol.revision == body.revision,
                GroupProtocol.finalized_at.is_(None),
            )
            .values(**changes)
        )
        if not result.rowcount:
            raise HTTPException(409, conflict)
    elif body.revision:
        raise HTTPException(409, conflict)
    else:
        row = GroupProtocol(
            event_id=event_id, method=body.method, owner_id=user.id, **changes
        )
        db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, conflict) from None
    await db.refresh(row)
    return summary(row)


@router.get("/{event_id}/{method}/documents/{form}")
async def document(
    event_id: UUID,
    method: Method,
    form: Literal["V", "VI", "VII"],
    response: Response,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
    year: int | None = None,
):
    await event_context(event_id, uow, user)
    row = await uow.session.get(GroupProtocol, (event_id, method))
    if not row or (row.owner_id != user.id and user.role != UserRole.admin):
        raise HTTPException(404, "Протокол не знайдено")
    if form != "V" and not row.finalized_at:
        raise HTTPException(409, "Спочатку зафіксуйте результати дослідження")
    try:
        binary = render_group_document(form, summary(row), year)
    except ValueError as err:
        raise HTTPException(400, str(err)) from None
    response.headers["Cache-Control"] = "no-store"
    return {
        "filename": f"Додаток-Г-{form}.docx",
        "data": base64.b64encode(binary).decode("ascii"),
    }
