"""Materials, take-home work and feedback from completed training sessions."""

import base64
import hashlib
from datetime import date, datetime
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, StrictInt, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.common.scans import decode_scan
from app.api.modules.care.routes import commit, conflict, private_response, staff
from app.api.modules.care.schema import Input, Short
from app.api.modules.events.enums import EventStatus
from app.api.modules.events.models import Event
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.training.models import (
    HomeworkRecipient,
    TopicMaterial,
    TrainingFeedback,
    TrainingHistory,
    TrainingHomework,
    TrainingPlan,
    TrainingRecord,
)
from app.api.modules.testing.training.service import TrainingService, visible_plan_ids
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])


def local_day():
    return datetime.now(ZoneInfo("Europe/Kyiv")).date()


def enabled():
    if not get_config().training_extras_enabled:
        raise HTTPException(409, "Запис додаткових даних заняття призупинено")


class Material(Input):
    kind: Literal["note", "link", "file"]
    title: Short = Field(min_length=1)
    value: str = Field(default="", max_length=5000)
    scan: str = Field(default="", max_length=13981016)

    @model_validator(mode="after")
    def valid(self):
        if self.kind == "file":
            if not self.scan or self.value:
                raise ValueError("Додайте файл PDF або JPEG")
        elif not self.value.strip() or self.scan:
            raise ValueError("Заповніть текст або посилання")
        if self.kind == "link":
            url = urlsplit(self.value)
            if (
                url.scheme not in ("http", "https")
                or not url.hostname
                or url.username
                or url.password
            ):
                raise ValueError("Потрібна вебадреса HTTP або HTTPS")
        return self


class Task(Input):
    description: str = Field(min_length=1, max_length=3000, pattern=r"\S")
    deadline: date
    recipients: list[UUID] = Field(min_length=1, max_length=1000)


class Mark(Input):
    completed: date | None
    revision: int = Field(ge=0)


class Feedback(Input):
    revision: int = Field(ge=0)
    source: Short = Field(min_length=1)
    lower: Literal[0, 1]
    collection: Literal["named", "unnamed"] | None = None
    topic_counts: dict[int, StrictInt]
    leader_counts: dict[int, StrictInt]

    @model_validator(mode="after")
    def bins(self):
        for distribution in (self.topic_counts, self.leader_counts):
            if any(
                k < self.lower or k > 10 or v < 1 or v > 10000
                for k, v in distribution.items()
            ):
                raise ValueError("Перевірте шкалу і кількість відповідей")
        return self


async def plan(q, key, user, write=False):
    if write:
        enabled()
    p = await q.db.get(TrainingPlan, key, with_for_update=write)
    if not p:
        raise HTTPException(404, "Тему не знайдено")
    manage = user.role == UserRole.admin or p.owner_id == user.id
    if not manage:
        assigned = await q.db.scalar(
            select(TrainingPlan.id).where(
                TrainingPlan.id == key, TrainingPlan.id.in_(visible_plan_ids(user))
            )
        )
        if write or not assigned:
            raise HTTPException(403, "Матеріали доступні виконавцю теми")
    return manage


async def course(q, key, user, write=False):
    if write:
        enabled()
        await q.db.scalar(select(Event.id).where(Event.id == key).with_for_update())
    e = await TrainingService(q).event(key, user)
    if write and (e.is_archived or e.status == EventStatus.CANCELLED):
        raise HTTPException(409, "Заняття закрите для змін")
    return e


@router.get("/plans/{key}/materials")
async def materials(key: UUID, q: FromDishka[QuestionnaireService], user: User = staff):
    manage = await plan(q, key, user)
    rows = (
        await q.db.scalars(
            select(TopicMaterial)
            .where(TopicMaterial.plan_id == key)
            .order_by(TopicMaterial.position)
        )
    ).all()
    return {
        "can_write": manage and get_config().training_extras_enabled,
        "items": [
            {"id": r.id, "kind": r.kind, "title": r.title, "value": r.value}
            for r in rows
        ],
    }


@router.put("/plans/{key}/materials/{mid}")
async def add_material(
    key: UUID,
    mid: UUID,
    body: Material,
    q: FromDishka[QuestionnaireService],
    user: User = staff,
):
    await plan(q, key, user, True)
    content, mime = decode_scan(body.scan) if body.kind == "file" else (None, "")
    digest = hashlib.sha256(content or b"").hexdigest()
    m = await q.db.get(TopicMaterial, mid)
    fields = {
        "plan_id": key,
        "author_id": user.id,
        "kind": body.kind,
        "title": body.title,
        "value": body.value.strip(),
        "mime": mime,
        "digest": digest,
    }
    if m and any(getattr(m, k) != v for k, v in fields.items()):
        raise HTTPException(409, conflict)
    if not m:
        from sqlalchemy import func

        last = await q.db.scalar(
            select(func.max(TopicMaterial.position)).where(TopicMaterial.plan_id == key)
        )
        q.db.add(
            TopicMaterial(
                id=mid, position=(last or 0) + 1, attachment=content, **fields
            )
        )
        await commit(q.uow)
    return {"id": mid}


@router.get("/plans/{key}/materials/{mid}/file")
async def download(
    key: UUID, mid: UUID, q: FromDishka[QuestionnaireService], user: User = staff
):
    await plan(q, key, user)
    result = (
        await q.db.execute(
            select(TopicMaterial.mime, TopicMaterial.attachment).where(
                TopicMaterial.id == mid,
                TopicMaterial.plan_id == key,
                TopicMaterial.kind == "file",
            )
        )
    ).one_or_none()
    if not result:
        raise HTTPException(404, "Файл не знайдено")
    return {
        "data": base64.b64encode(result.attachment).decode(),
        "mime": result.mime,
        "filename": "Матеріал."
        + ("pdf" if result.mime == "application/pdf" else "jpg"),
    }


def feedback_data(f):
    return (
        {
            key: getattr(f, key)
            for key in (
                "revision",
                "source",
                "collection",
                "lower",
                "topic_counts",
                "leader_counts",
                "topic",
                "leader",
            )
        }
        if f
        else None
    )


@router.get("/sessions/{key}/extra")
async def details(key: UUID, q: FromDishka[QuestionnaireService], user: User = staff):
    e = await course(q, key, user)
    pairs = (
        await q.db.execute(
            select(TrainingHomework, HomeworkRecipient, User)
            .join(
                HomeworkRecipient, HomeworkRecipient.homework_id == TrainingHomework.id
            )
            .join(User, User.id == HomeworkRecipient.respondent_id)
            .where(TrainingHomework.event_id == key)
            .order_by(
                TrainingHomework.deadline, TrainingHomework.id, User.last_name, User.id
            )
        )
    ).all()
    day = local_day()
    items = {}
    for t, r, p in pairs:
        row = items.setdefault(
            t.id,
            {
                "id": t.id,
                "description": t.description,
                "deadline": t.deadline,
                "people": [],
            },
        )
        state = (
            ("late" if r.completed > t.deadline else "done")
            if r.completed
            else (
                "cancelled"
                if e.status == EventStatus.CANCELLED
                else "overdue"
                if t.deadline < day
                else "pending"
            )
        )
        row["people"].append(
            {
                "id": p.id,
                "name": " ".join(
                    filter(None, [p.last_name, p.first_name, p.patronymic])
                )
                or p.username,
                "status": state,
                "completed": r.completed,
                "revision": r.revision,
            }
        )
    form = get_config().training_feedback_form
    return {
        "form": form,
        "can_write": get_config().training_extras_enabled
        and not e.is_archived
        and e.status != EventStatus.CANCELLED,
        "tasks": list(items.values()),
        "feedback": feedback_data(await q.db.get(TrainingFeedback, key)),
    }


@router.put("/sessions/{key}/homework/{tid}")
async def assign(
    key: UUID,
    tid: UUID,
    body: Task,
    q: FromDishka[QuestionnaireService],
    user: User = staff,
):
    e = await course(q, key, user, True)
    ids = set(body.recipients)
    row = await q.db.get(TrainingHomework, tid)
    if row:
        recipients = set(
            (
                await q.db.scalars(
                    select(HomeworkRecipient.respondent_id).where(
                        HomeworkRecipient.homework_id == tid
                    )
                )
            ).all()
        )
        if (row.event_id, row.author_id, row.description, row.deadline, recipients) != (
            key,
            user.id,
            body.description,
            body.deadline,
            ids,
        ):
            raise HTTPException(409, conflict)
        return {"id": tid}
    if (
        body.deadline < e.date
        or len(ids) != len(body.recipients)
        or not ids <= {e.respondent_id, *[p.user_id for p in e.participants]}
    ):
        raise HTTPException(422, "Перевірте строк і склад учасників заняття")
    people = set(
        await q.db.scalars(
            select(User.id).where(User.id.in_(ids), User.role == UserRole.respondent)
        )
    )
    if people != ids:
        raise HTTPException(422, "Перевірте список респондентів заняття")
    q.db.add(
        TrainingHomework(
            id=tid,
            event_id=key,
            author_id=user.id,
            description=body.description,
            deadline=body.deadline,
        )
    )
    try:
        await q.uow.flush()
    except IntegrityError:
        await q.uow.rollback()
        raise HTTPException(409, conflict) from None
    q.db.add_all(
        [HomeworkRecipient(homework_id=tid, respondent_id=i, revision=0) for i in ids]
    )
    await commit(q.uow)
    return {"id": tid}


@router.put("/sessions/{key}/homework/{tid}/{person}")
async def mark(
    key: UUID,
    tid: UUID,
    person: UUID,
    body: Mark,
    q: FromDishka[QuestionnaireService],
    user: User = staff,
):
    e = await course(q, key, user, True)
    t = await q.db.get(TrainingHomework, tid)
    r = await q.db.get(HomeworkRecipient, (tid, person))
    if not t or t.event_id != key or not r:
        raise HTTPException(404, "Призначення не знайдено")
    if body.completed and not e.date <= body.completed <= local_day():
        raise HTTPException(422, "Укажіть фактичну дату виконання")
    if r.completed != body.completed:
        if r.revision != body.revision:
            raise HTTPException(409, conflict)
        r.completed = body.completed
        r.revision += 1
        r.marked_by = user.id
        await commit(q.uow)
    return {"revision": r.revision}


@router.put("/sessions/{key}/feedback")
async def feedback(
    key: UUID, body: Feedback, q: FromDishka[QuestionnaireService], user: User = staff
):
    e = await course(q, key, user, True)
    record = await q.db.get(TrainingRecord, key)
    if not record or record.session_date != e.date or e.status != EventStatus.COMPLETED:
        raise HTTPException(409, "Спочатку завершіть заняття з актуальним журналом")
    form = get_config().training_feedback_form
    if not form or body.source != form.reference or body.lower != form.scale_min:
        raise HTTPException(409, "Потрібен підтверджений бланк оцінювання заняття")
    if body.collection is not None and body.collection != form.collection:
        raise HTTPException(
            409, "Порядок заповнення бланка змінено. Оновіть дані заняття."
        )
    data = body.model_dump(mode="json", exclude={"revision", "collection"})
    f = await q.db.get(TrainingFeedback, key)
    if f and (
        f.source != body.source
        or f.lower != body.lower
        or f.collection != form.collection
    ):
        raise HTTPException(
            409, "Збережені відповіді належать попередній редакції бланка"
        )
    if f and all(getattr(f, k) == v for k, v in data.items()):
        return feedback_data(f)
    if (f.revision if f else 0) != body.revision:
        raise HTTPException(409, conflict)
    present = sum(a["status"] == "present" for a in record.attendance)
    if any(sum(d.values()) > present for d in (body.topic_counts, body.leader_counts)):
        raise HTTPException(422, "Відповідей більше, ніж підтверджених учасників")
    if not f:
        f = TrainingFeedback(
            event_id=key,
            topic=record.topic,
            leader=record.leader_name,
            leader_id=record.leader_id,
            collection=form.collection,
        )
        q.db.add(f)
    for k, v in data.items():
        setattr(f, k, v)
    f.actor_id = user.id
    f.revision = body.revision + 1
    q.db.add(
        TrainingHistory(
            event_id=key,
            actor_id=user.id,
            changes={"feedback": data, "revision": f.revision},
        )
    )
    await commit(q.uow)
    return feedback_data(f)
