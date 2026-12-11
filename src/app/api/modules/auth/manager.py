from fastapi import HTTPException, status
from sqlalchemy import or_, select

from app.api.modules.auth.schema import LoginRequest, TokenPairResponse
from app.api.modules.auth.services.jwt import JwtService
from app.api.modules.auth.services.passwords import (
    hash_new_password,
    password_matches,
    record_password_check,
    retry_blocked,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.staff_access import record_staff_activity
from app.database.uow import UnitOfWork


class AuthService:
    hash_password = staticmethod(hash_new_password)

    def __init__(self, uow: UnitOfWork, jwt_service: JwtService):
        self.uow = uow
        self.jwt_service = jwt_service

    async def login(self, request: LoginRequest) -> TokenPairResponse:
        incorrect = HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Неправильний логін або пароль. Після трьох невдалих спроб зачекайте хвилину.",
        )
        credentials = (
            await self.uow.session.execute(
                select(User.id, User.password, User.login_blocked_until).where(
                    User.username == request.username,
                    or_(
                        User.is_active.is_(True),
                        User.inactivity_suspended_at.is_not(None),
                    ),
                )
            )
        ).one_or_none()
        if credentials is None or retry_blocked(credentials.login_blocked_until):
            raise incorrect

        # Return the read connection to the pool while bcrypt runs on a worker.
        await self.uow.commit()
        matched = await password_matches(request.password, credentials.password)
        user = await record_password_check(
            self.uow.session,
            credentials.id,
            credentials.password,
            matched,
            wrong=incorrect,
            blocked=incorrect,
            username=request.username,
        )
        if not user.is_active or user.is_archived:
            raise HTTPException(
                401, "Доступ призупинено. Зверніться до адміністратора Oscar."
            )
        if user.role == UserRole.psychologist:
            await record_staff_activity(self.uow.session, user)
        await self.uow.commit()
        return self.jwt_service.create_token_pair(user)
