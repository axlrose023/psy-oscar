import hmac
from typing import Annotated
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.product_feedback.access import (
    active_recipient,
    can_read_feedback,
    feedback_digest,
    may_send_feedback,
)
from app.api.modules.product_feedback.models import ProductFeedback
from app.api.modules.product_feedback.schema import (
    FeedbackItem,
    FeedbackPage,
    FeedbackReceipt,
    FeedbackSubmission,
)
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.settings import Config

PRIVATE_HEADERS = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
}


class PrivateFeedbackRoute(DishkaRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                response = await handler(request)
            except RequestValidationError as error:
                # Never return the submitted text (FastAPI includes input by default).
                message_error = any(
                    item["loc"] == ("body", "message") for item in error.errors()
                )
                detail = (
                    "Введіть від 1 до 3000 символів без посилань та ідентифікаторів."
                    if message_error
                    else "Перевірте дані форми або відкрийте її повторно."
                )
                response = JSONResponse({"detail": detail}, status_code=422)
            except HTTPException as error:
                response = JSONResponse(
                    {"detail": error.detail},
                    status_code=error.status_code,
                    headers=error.headers,
                )
            except SQLAlchemyError:
                # Database exceptions may contain the text and query parameters.
                response = JSONResponse(
                    {"detail": "Вхідні Oscar тимчасово недоступні."}, status_code=503
                )
            response.headers.update(PRIVATE_HEADERS)
            return response

        return handle


router = APIRouter(route_class=PrivateFeedbackRoute)
Staff = Annotated[User, Depends(AuthenticatePsychologist())]


@router.post("", status_code=201, response_model=FeedbackReceipt)
async def submit_feedback(
    submission: FeedbackSubmission,
    uow: FromDishka[UnitOfWork],
    config: FromDishka[Config],
    user: Staff,
) -> FeedbackReceipt:
    if not may_send_feedback(user, config):
        raise HTTPException(403, "Надсилання відгуків зараз недоступне.")
    session = uow.session
    recipient = await active_recipient(session, config, lock=True)
    if recipient is None:
        raise HTTPException(503, "Вхідні Oscar тимчасово недоступні.")
    if not hmac.compare_digest(
        submission.binding, feedback_digest(config, "binding", user.id, recipient)
    ):
        raise HTTPException(
            409,
            "Одержувача або обліковий запис змінено. Оновіть сторінку й відкрийте форму знову.",
        )

    key = feedback_digest(config, "request", user.id, submission.request_id)
    insert = sqlite_insert if session.get_bind().dialect.name == "sqlite" else pg_insert
    statement = (
        insert(ProductFeedback)
        .values(
            recipient_id=recipient,
            request_key=key,
            module=submission.module,
            message=submission.message,
        )
        .on_conflict_do_nothing(index_elements=[ProductFeedback.request_key])
    )
    await session.execute(statement)
    item = await session.scalar(
        select(ProductFeedback).where(ProductFeedback.request_key == key)
    )
    if (item.recipient_id, item.module, item.message) != (
        recipient,
        submission.module,
        submission.message,
    ):
        raise HTTPException(
            409, "Цей запит уже використано. Оновіть сторінку перед новим надсиланням."
        )
    receipt = FeedbackReceipt.model_validate(item)
    await uow.commit()
    return receipt


@router.get("/inbox", response_model=FeedbackPage)
async def feedback_inbox(
    uow: FromDishka[UnitOfWork],
    config: FromDishka[Config],
    user: Staff,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    before: UUID | None = None,
) -> FeedbackPage:
    if not can_read_feedback(user, config):
        raise HTTPException(403, "Вхідні Oscar доступні призначеному отримувачу.")
    session = uow.session
    scope = ProductFeedback.recipient_id == user.id
    query = select(ProductFeedback).where(scope)
    if before is not None:
        cursor = ProductFeedback.id == before
        if (
            await session.scalar(select(ProductFeedback.id).where(scope, cursor))
            is None
        ):
            raise HTTPException(404, "Сторінку відгуків не знайдено.")
        position = select(ProductFeedback.created_at, ProductFeedback.id).where(
            scope, cursor
        )
        query = query.where(
            tuple_(ProductFeedback.created_at, ProductFeedback.id)
            < position.scalar_subquery()
        )
    rows = (
        await session.scalars(
            query.order_by(
                ProductFeedback.created_at.desc(), ProductFeedback.id.desc()
            ).limit(limit + 1)
        )
    ).all()
    return FeedbackPage(
        items=[FeedbackItem.model_validate(row) for row in rows[:limit]],
        next_cursor=rows[limit - 1].id if len(rows) > limit else None,
    )
