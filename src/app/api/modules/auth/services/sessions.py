from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from app.api.modules.testing.interactive.models import QuestionnaireHandoff
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork


async def require_live_session(payload: dict, uow: UnitOfWork, user: User) -> UUID:
    if payload.get("ver", 0) != user.session_version:
        raise HTTPException(401, "Увійдіть повторно для початку нового сеансу")
    try:
        sid = UUID(payload["sid"])
    except (KeyError, ValueError, TypeError) as exc:
        raise HTTPException(
            401, "Увійдіть повторно для початку захищеного сеансу"
        ) from exc
    revoked = await uow.session.scalar(
        select(QuestionnaireHandoff.id).where(
            QuestionnaireHandoff.owner_session_id == sid
        )
    )
    if revoked:
        raise HTTPException(
            401, "Сеанс передано респонденту. Для повернення потрібен пароль психолога"
        )
    return sid
