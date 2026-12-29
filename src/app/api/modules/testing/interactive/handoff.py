"""Supervised testing on the psychologist's computer without staff privileges."""

import datetime
import hashlib
import secrets
from urllib.parse import urlsplit
from uuid import UUID

import jwt
import redis.asyncio as aioredis
from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.api.modules.auth.services.auth import AuthenticatePsychologist, oauth2_scheme
from app.api.modules.auth.services.jwt import JwtService
from app.api.modules.auth.services.passwords import (
    password_matches,
    record_password_check,
    retry_blocked,
)
from app.api.modules.auth.services.sessions import require_live_session
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireHandoff,
)
from app.api.modules.testing.interactive.routes import no_cache
from app.api.modules.testing.interactive.schema import (
    Presentation,
    Revision,
    SaveAnswer,
    StartAttempt,
)
from app.api.modules.testing.interactive.service import QuestionnaireService, visibility
from app.api.modules.testing.workflow.models import AssessmentItem
from app.api.modules.testing.workflow.schema import AdvanceAssessment
from app.api.modules.testing.workflow.service import WorkflowService
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.staff_access import record_staff_activity
from app.settings import Config

COOKIE = "psy_test_session"
COOKIE_PATH = "/testing/handoff"
CALENDAR_TTL = 24 * 60 * 60
router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(no_cache)])
PUBLIC_ATTEMPT_FIELDS = frozenset(
    {
        "id",
        "version_id",
        "title",
        "version",
        "activity_type",
        "status",
        "revision",
        "deadline_at",
        "answered",
        "total",
        "created_at",
        "submitted_at",
        "norm_group",
        "can_manage",
        "testing_paused",
        "content",
        "answers",
    }
)


class HandoffOrigin(BaseModel):
    calendar_return: str | None = Field(default=None, max_length=1000)
    planning_view: dict | None = None
    staff_return: str | None = Field(default=None, max_length=1000)


def calendar_origin(value):
    if not isinstance(value, str) or not value.startswith("/planning"):
        return None
    path = urlsplit(value)
    return value if path.path == "/planning" and not path.netloc else None


def staff_origin(value):
    if not value or not value.startswith("/") or value.startswith("//"):
        return None
    return (
        value
        if urlsplit(value).path in ("/", "/workspace/caseload", "/questionnaires")
        else None
    )


def calendar_store(config):
    return aioredis.from_url(
        config.redis_url, socket_connect_timeout=0.5, socket_timeout=0.5
    )


async def remember_calendar(config, handoff_id, origin):
    try:
        async with calendar_store(config) as cache:
            await cache.set(
                f"testing:handoff:calendar:{handoff_id}",
                origin.model_dump_json(),
                ex=CALENDAR_TTL,
            )
    except RedisError:
        # The assessment still links to the visit through its server-side source.
        return


async def take_calendar(config, handoff_id):
    try:
        async with calendar_store(config) as cache:
            raw = await cache.getdel(f"testing:handoff:calendar:{handoff_id}")
        return HandoffOrigin.model_validate_json(raw) if raw else None
    except (RedisError, ValueError):
        return None


def utc(value):
    return value.replace(tzinfo=datetime.UTC) if value.tzinfo is None else value


async def session_context(
    request: Request,
    service: QuestionnaireService,
    *,
    allow_expired=False,
    check_person=True,
):
    secret = request.cookies.get(COOKIE)
    if not secret:
        raise HTTPException(401, "Запросіть психолога для запуску тестування")
    handoff = await service.db.scalar(
        select(QuestionnaireHandoff)
        .where(
            QuestionnaireHandoff.secret_hash
            == hashlib.sha256(secret.encode()).hexdigest()
        )
        .with_for_update()
    )
    if not handoff or handoff.closed_at:
        raise HTTPException(401, "Сеанс тестування завершено. Запросіть психолога")
    if not allow_expired and utc(handoff.expires_at) <= datetime.datetime.now(
        datetime.UTC
    ):
        raise HTTPException(401, "Час сеансу сплив. Запросіть психолога")
    attempt = await service.db.get(QuestionnaireAttempt, handoff.attempt_id)
    person = await service.db.get(User, attempt.respondent_id)
    if check_person and (
        not person
        or not person.is_active
        or person.is_archived
        or person.role != UserRole.respondent
    ):
        raise HTTPException(403, "Проходження недоступне. Запросіть психолога")
    return handoff, person


@router.post("/attempts/{attempt_id}/handoff")
async def launch(
    attempt_id: UUID,
    request: Request,
    response: Response,
    service: FromDishka[QuestionnaireService],
    config: FromDishka[Config],
    body: HandoffOrigin | None = None,
    user: User = Depends(AuthenticatePsychologist()),
    token: str = Depends(oauth2_scheme),
):
    a = await service.get(attempt_id, user)
    if a.status not in ("assigned", "in_progress"):
        raise HTTPException(409, "Запустити можна лише незавершену спробу")
    service.ensure_runnable(await service.version(a.version_id))
    member = await service.db.scalar(
        select(AssessmentItem).where(AssessmentItem.attempt_id == a.id)
    )
    if member:
        first = await service.db.scalar(
            select(QuestionnaireAttempt.id)
            .join(AssessmentItem, AssessmentItem.attempt_id == QuestionnaireAttempt.id)
            .where(
                AssessmentItem.assessment_id == member.assessment_id,
                QuestionnaireAttempt.status.in_(("assigned", "in_progress")),
            )
            .order_by(AssessmentItem.position)
            .limit(1)
        )
        if first != a.id:
            raise HTTPException(409, "Продовжіть поточну методику набору")
    payload = jwt.decode(
        token, config.jwt.secret_key, algorithms=[config.jwt.algorithm]
    )
    sid = await require_live_session(payload, service.uow, user)
    now = datetime.datetime.now(datetime.UTC)
    secret = secrets.token_urlsafe(48)
    remember_origin = (
        body
        and len(body.model_dump_json().encode()) <= 1800
        and (
            staff_origin(body.staff_return)
            or (
                calendar_origin(body.calendar_return)
                and await service.care_visit_id(a, user)
            )
        )
    )
    handoff = QuestionnaireHandoff(
        attempt_id=a.id,
        owner_id=user.id,
        owner_session_id=sid,
        secret_hash=hashlib.sha256(secret.encode()).hexdigest(),
        created_at=now,
        expires_at=now + datetime.timedelta(hours=12),
        return_failures=0,
    )
    service.db.add(handoff)
    service.audit(
        a, user, "screen_handed_over", "Психолог передав екран для проходження"
    )
    try:
        await service.db.commit()
    except IntegrityError:
        await service.db.rollback()
        raise HTTPException(409, "Сеанс уже передано респонденту") from None
    response.set_cookie(
        COOKIE,
        secret,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="strict",
        path=COOKIE_PATH,
        max_age=24 * 60 * 60,
    )
    if remember_origin:
        await remember_calendar(config, handoff.id, body)
    return {"attempt_id": a.id}


async def public_attempt(service, attempt_id, serialized):
    data = {
        field: value
        for field, value in serialized.items()
        if field in PUBLIC_ATTEMPT_FIELDS
    }
    if data.get("content") is not None:
        data["content"] = {**data["content"], "requires_consent": True}
        if data["status"] == "assigned":
            data["content"]["questions"] = []
    data["assessment_progress"] = await WorkflowService(service).public_progress(
        attempt_id
    )
    return data


@router.get("/handoff/current")
async def current(request: Request, service: FromDishka[QuestionnaireService]):
    handoff, person = await session_context(request, service)
    data = await service.serialize(
        await service.get(handoff.attempt_id, person), person, True
    )
    return await public_attempt(service, handoff.attempt_id, data)


def check_step(handoff, body):
    if body and body.attempt_id and body.attempt_id != handoff.attempt_id:
        raise HTTPException(409, "Методику вже змінено. Оновіть екран.")


@router.post("/handoff/start")
async def start(
    request: Request,
    service: FromDishka[QuestionnaireService],
    body: StartAttempt | None = None,
):
    handoff, person = await session_context(request, service)
    check_step(handoff, body)
    if body is not None and body.attempt_id is None:
        raise HTTPException(400, "Підтвердьте участь саме в поточній методиці")
    await service.start(handoff.attempt_id, person, body, supervised=True)
    return await current(request, service)


@router.post("/handoff/decline")
async def decline(
    request: Request, body: Revision, service: FromDishka[QuestionnaireService]
):
    handoff, person = await session_context(request, service)
    check_step(handoff, body)
    await service.decline(handoff.attempt_id, body, person, supervised=True)
    return await current(request, service)


@router.post("/handoff/present/{question_id}")
async def present(
    request: Request,
    question_id: str,
    body: Presentation,
    service: FromDishka[QuestionnaireService],
):
    handoff, person = await session_context(request, service)
    check_step(handoff, body)
    return await service.present(handoff.attempt_id, question_id, body, person)


@router.put("/handoff/answers/{question_id}")
async def answer(
    question_id: str,
    body: SaveAnswer,
    request: Request,
    service: FromDishka[QuestionnaireService],
):
    handoff, person = await session_context(request, service)
    check_step(handoff, body)
    return await service.answer(handoff.attempt_id, question_id, body, person)


@router.post("/handoff/submit")
async def submit(
    body: Revision, request: Request, service: FromDishka[QuestionnaireService]
):
    handoff, person = await session_context(request, service)
    check_step(handoff, body)
    data = await service.submit(handoff.attempt_id, body, person)
    return await public_attempt(service, handoff.attempt_id, data)


@router.post("/handoff/next")
async def next_methodic(
    body: AdvanceAssessment, request: Request, service: FromDishka[QuestionnaireService]
):
    handoff, person = await session_context(request, service)
    if handoff.attempt_id != body.attempt_id:
        # Response recovery: return the current step without advancing it again.
        return await current(request, service)
    attempt = await service.get(handoff.attempt_id, person)
    if attempt.status != "scored":
        raise HTTPException(409, "Спочатку завершіть поточну методику")
    member = await service.db.scalar(
        select(AssessmentItem).where(AssessmentItem.attempt_id == attempt.id)
    )
    if not member:
        raise HTTPException(409, "Наступної методики немає")
    following = await service.db.scalar(
        select(QuestionnaireAttempt)
        .join(AssessmentItem, AssessmentItem.attempt_id == QuestionnaireAttempt.id)
        .where(
            AssessmentItem.assessment_id == member.assessment_id,
            AssessmentItem.position == member.position + 1,
        )
    )
    if (
        not following
        or following.respondent_id != person.id
        or following.status not in ("assigned", "in_progress")
    ):
        raise HTTPException(409, "Для продовження запросіть психолога")
    service.ensure_runnable(await service.version(following.version_id))
    handoff.attempt_id = following.id
    service.audit(following, person, "assessment_continued")
    await service.db.commit()
    return await current(request, service)


class ReturnRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=200)


@router.post("/handoff/return")
async def return_to_psychologist(
    body: ReturnRequest,
    request: Request,
    response: Response,
    service: FromDishka[QuestionnaireService],
    jwt_service: FromDishka[JwtService],
    config: FromDishka[Config],
):
    h, _ = await session_context(
        request, service, allow_expired=True, check_person=False
    )
    now = datetime.datetime.now(datetime.UTC)
    if h.blocked_until and utc(h.blocked_until) > now:
        raise HTTPException(429, "Забагато спроб. Повторіть через хвилину")
    owner = await service.db.get(User, h.owner_id)
    if (
        not owner
        or not owner.is_active
        or owner.is_archived
        or owner.role not in (UserRole.admin, UserRole.psychologist)
    ):
        raise HTTPException(403, "Повернення недоступне. Зверніться до адміністратора")
    blocked = HTTPException(429, "Забагато спроб. Повторіть через хвилину")
    if retry_blocked(owner.login_blocked_until):
        raise blocked
    digest = owner.password
    owner = await record_password_check(
        service.db,
        owner.id,
        digest,
        await password_matches(body.password, digest),
        wrong=HTTPException(401, "Неправильний пароль психолога"),
        blocked=blocked,
    )
    if (
        not owner.is_active
        or owner.is_archived
        or owner.role not in (UserRole.admin, UserRole.psychologist)
    ):
        raise HTTPException(403, "Повернення недоступне. Зверніться до адміністратора")
    # Close the restricted capability before issuing a new staff token family.
    closed = await service.db.execute(
        update(QuestionnaireHandoff)
        .where(
            QuestionnaireHandoff.id == h.id, QuestionnaireHandoff.closed_at.is_(None)
        )
        .values(closed_at=now)
        .execution_options(synchronize_session=False)
    )
    if closed.rowcount != 1:
        raise HTTPException(409, "Сеанс уже закрито")
    a = await service.db.get(QuestionnaireAttempt, h.attempt_id)
    service.audit(a, owner, "screen_returned", "Психолог підтвердив повернення паролем")
    await record_staff_activity(service.db, owner)
    tokens = jwt_service.create_token_pair(owner)
    await service.db.commit()
    response.delete_cookie(COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict")
    allowed = await service.db.scalar(
        select(QuestionnaireAttempt.id).where(
            QuestionnaireAttempt.id == a.id, visibility(owner)
        )
    )
    assessment_id = None
    if allowed:
        member = await service.db.scalar(
            select(AssessmentItem.assessment_id).where(
                AssessmentItem.attempt_id == allowed
            )
        )
        if member:
            try:
                await WorkflowService(service).get(member, owner)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
            else:
                assessment_id = member
    staff_return = {}
    visit_id = await service.care_visit_id(a, owner) if allowed else None
    # Browser context is released only after staff reauthentication.
    origin = await take_calendar(config, h.id) if allowed else None
    calendar = calendar_origin(origin.calendar_return) if origin and visit_id else None
    if calendar:
        staff_return = {
            "calendar_return": calendar,
            "planning_view": origin.planning_view,
            "care_visit_id": visit_id,
        }
    elif origin and (target := staff_origin(origin.staff_return)):
        staff_return = {"staff_return": target}
    return {
        **tokens.model_dump(),
        "attempt_id": allowed,
        "assessment_id": assessment_id,
        **staff_return,
    }
