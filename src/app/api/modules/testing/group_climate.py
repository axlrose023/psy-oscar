"""Anonymous intake. Only aggregate counts leave the collection."""

from datetime import UTC, datetime
from hashlib import sha256
from typing import Annotated
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.manager import EventManager
from app.api.modules.selection.routes import leader
from app.api.modules.testing.climate_form import EDITION, FORMS, MINIMUM_SUMMARY, TITLE
from app.api.modules.testing.group_studies import event_context
from app.api.modules.testing.models import ClimateCollection, ClimatePass
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute)
public_router = APIRouter(route_class=DishkaRoute)
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
MAX_PASSES = 1000


class IssuePasses(BaseModel):
    model_config = ConfigDict(extra="forbid")
    digests: list[Digest] = Field(min_length=1, max_length=200)


class PassRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]


class Submission(PassRequest):
    answers: dict[str, StrictInt] = Field(max_length=30)


def no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"


def event_open(event):
    return (
        not event.is_archived
        and event.status not in (EventStatus.DRAFT, EventStatus.CANCELLED)
        and (
            event.activity_type in (ActivityType.SPD, ActivityType.SCREENING)
            and event.respondent_id is None
        )
    )


def can_manage(row, user):
    return leader(user) or (
        user.role == UserRole.psychologist and (not row or row.owner_id == user.id)
    )


async def public_context(uow, code, *, lock=False):
    db = uow.session
    digest = sha256(code.encode("ascii")).hexdigest()
    # Resolve only the event id before the lock so subsequent reads see counters
    # and pass state written by another simultaneous submission.
    event_id = await db.scalar(
        select(ClimatePass.event_id).where(ClimatePass.digest == digest)
    )
    if event_id is None:
        raise HTTPException(404, "Посилання на опитування недійсне")
    manager = EventManager(uow)
    event = await (
        manager._get_event_for_update(event_id)
        if lock
        else manager._get_event_or_404(event_id)
    )
    row = await db.get(ClimateCollection, event_id)
    ticket = await db.get(ClimatePass, digest)
    if ticket.spent:
        return None, None
    if row.closed_at or not event_open(event):
        raise HTTPException(409, "Опитування завершено")
    return row, ticket


def view(row, event, user):
    status = "new"
    if row:
        if row.closed_at:
            status = "closed"
        else:
            status = "open" if event_open(event) else "paused"
    result = {
        "status": status,
        "edition": row.edition if row else None,
        "can_issue": get_config().climate_collection_enabled
        and event_open(event)
        and (not row or not row.closed_at)
        and can_manage(row, user),
        "can_close": bool(row and not row.closed_at and can_manage(row, user)),
        "minimum": MINIMUM_SUMMARY,
        "received": None,
        "questions": [],
    }
    if row and row.closed_at:
        result["received"] = row.received
        if row.received >= MINIMUM_SUMMARY:
            result["questions"] = [
                {
                    "id": qid,
                    "text": question["text"],
                    "options": [
                        {
                            "label": option,
                            "count": row.totals.get(qid, {}).get(str(index), 0),
                        }
                        for index, option in enumerate(question["options"])
                    ],
                }
                for qid, question in FORMS[row.edition].items()
            ]
    return result


@router.get("/{event_id}/climate")
async def overview(
    event_id: UUID,
    response: Response,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
):
    no_store(response)
    event = await event_context(event_id, uow, user)
    row = await uow.session.get(ClimateCollection, event.id)
    if not can_manage(row, user):
        raise HTTPException(403, "Збір веде відповідальний психолог")
    return view(row, event, user)


@router.post("/{event_id}/climate/passes")
async def issue(
    event_id: UUID,
    body: IssuePasses,
    response: Response,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
):
    no_store(response)
    event = await event_context(event_id, uow, user, lock=True)
    db = uow.session
    row = await db.get(ClimateCollection, event.id)
    if not can_manage(row, user):
        raise HTTPException(403, "Збір веде відповідальний психолог")
    if (
        not get_config().climate_collection_enabled
        or not event_open(event)
        or (row and row.closed_at)
    ):
        raise HTTPException(409, "Створення посилань недоступне")
    if len(set(body.digests)) != len(body.digests):
        raise HTTPException(422, "Посилання мають бути різними")
    existing = (
        await db.execute(
            select(ClimatePass.digest, ClimatePass.event_id).where(
                ClimatePass.digest.in_(body.digests)
            )
        )
    ).all()
    if any(link.event_id != event.id for link in existing):
        raise HTTPException(409, "Створіть новий набір посилань")
    existing_digests = {link.digest for link in existing}
    new_digests = [digest for digest in body.digests if digest not in existing_digests]
    if new_digests:
        count = await db.scalar(
            select(func.count())
            .select_from(ClimatePass)
            .where(ClimatePass.event_id == event.id)
        )
        if count + len(new_digests) > MAX_PASSES:
            raise HTTPException(422, "Перевищено кількість посилань для цього заходу")
        if not row:
            row = ClimateCollection(
                event_id=event.id, owner_id=user.id, edition=EDITION, totals={}
            )
            db.add(row)
            await db.flush()
        db.add_all(
            ClimatePass(digest=digest, event_id=event.id) for digest in new_digests
        )
        try:
            await uow.commit()
        except IntegrityError:
            await db.rollback()
            raise HTTPException(409, "Створіть новий набір посилань") from None
    return view(row, event, user)


@router.post("/{event_id}/climate/close")
async def close(
    event_id: UUID,
    response: Response,
    uow: FromDishka[UnitOfWork],
    user: User = Depends(AuthenticatePsychologist()),
):
    no_store(response)
    event = await event_context(event_id, uow, user, lock=True)
    row = await uow.session.get(ClimateCollection, event.id)
    if not row:
        raise HTTPException(404, "Збір ще не відкрито")
    if not can_manage(row, user):
        raise HTTPException(403, "Збір веде відповідальний психолог")
    if not row.closed_at:
        row.closed_at = datetime.now(UTC)
        await uow.commit()
    return view(row, event, user)


@public_router.post("/form")
async def form(body: PassRequest, response: Response, uow: FromDishka[UnitOfWork]):
    no_store(response)
    row, _ = await public_context(uow, body.code)
    if row is None:
        return {"submitted": True}
    return {
        "title": TITLE,
        "edition": row.edition,
        "questions": [{"id": qid, **q} for qid, q in FORMS[row.edition].items()],
    }


@public_router.post("/submit")
async def submit(body: Submission, response: Response, uow: FromDishka[UnitOfWork]):
    no_store(response)
    row, ticket = await public_context(uow, body.code, lock=True)
    if row is None:
        return {"submitted": True}
    questions = FORMS[row.edition]
    if body.answers.keys() != questions.keys() or any(
        not 0 <= answer < len(questions[qid]["options"])
        for qid, answer in body.answers.items()
    ):
        raise HTTPException(422, "Дайте допустиму відповідь на кожне запитання")
    totals = {qid: dict(values) for qid, values in row.totals.items()}
    for qid, answer in body.answers.items():
        counts = totals.setdefault(qid, {})
        index = str(answer)
        counts[index] = counts.get(index, 0) + 1
    row.totals = totals
    row.received += 1
    ticket.spent = True
    await uow.commit()
    return {"submitted": True}
