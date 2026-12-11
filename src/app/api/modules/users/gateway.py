from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import BinaryExpression, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import (
    current_assignment,
)


def matches_person(term: str):
    full_name = (
        func.coalesce(User.last_name, "") + " "
        + func.coalesce(User.first_name, "") + " "
        + func.coalesce(User.patronymic, "")
    )
    return or_(
        full_name.icontains(term, autoescape=True),
        User.username.icontains(term, autoescape=True),
        User.tax_number.icontains(term, autoescape=True),
    )


class UserGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = select(func.count()).select_from(User).where(*filters)
        result = await self.session.execute(stmt)
        return result.scalar()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[User]:
        stmt = (
            select(User)
            .filter(*filters)
            .order_by(User.last_name, User.first_name, User.id)
            .offset(offset=offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        users = result.scalars().all()
        return users

    async def get_by_id(self, user_id: UUID) -> User | None:
        stmt = select(User).where(User.id == user_id)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_detail_by_id(self, user_id: UUID) -> User | None:
        stmt = (
            select(User)
            .options(
                selectinload(User.family_members),
                selectinload(User.education),
                selectinload(User.courses),
                selectinload(User.disciplines),
                selectinload(User.documents),
            )
            .where(User.id == user_id)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def create(self, user: User) -> User:
        self.session.add(user)
        await self.session.flush()
        return user

    async def update(self, user: User, data: dict) -> User:
        for key, value in data.items():
            setattr(user, key, value)
        await self.session.flush()
        return user


class RespondentAssignmentGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, assignment: RespondentAssignment) -> RespondentAssignment:
        self.session.add(assignment)
        await self.session.flush()
        return assignment

    async def get_by_id(self, assignment_id: UUID) -> RespondentAssignment | None:
        stmt = (
            select(RespondentAssignment)
            .options(
                joinedload(RespondentAssignment.respondent),
                joinedload(RespondentAssignment.psychologist),
                joinedload(RespondentAssignment.assigned_by),
            )
            .where(RespondentAssignment.id == assignment_id)
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        respondent_id: UUID | None = None,
        psychologist_id: UUID | None = None,
        active_only: bool = False,
        respondent_ids: Sequence[UUID] | None = None,
        allowed_psychologists: set[UUID] | None = None,
    ) -> Sequence[RespondentAssignment]:
        stmt = select(RespondentAssignment).options(
            joinedload(RespondentAssignment.respondent),
            joinedload(RespondentAssignment.psychologist),
            joinedload(RespondentAssignment.assigned_by),
        )
        if respondent_id is not None:
            stmt = stmt.where(RespondentAssignment.respondent_id == respondent_id)
        if respondent_ids is not None:
            stmt = stmt.where(RespondentAssignment.respondent_id.in_(respondent_ids))
        if psychologist_id is not None:
            stmt = stmt.where(RespondentAssignment.psychologist_id == psychologist_id)
        if allowed_psychologists is not None:
            stmt = stmt.where(
                RespondentAssignment.psychologist_id.in_(allowed_psychologists)
            )
        if active_only:
            stmt = stmt.where(
                *current_assignment(),
            )
        stmt = stmt.order_by(RespondentAssignment.start_date.desc())
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()
