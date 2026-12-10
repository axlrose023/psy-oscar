from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import BinaryExpression, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.api.modules.users.models import RespondentAssignment, User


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
        if active_only:
            stmt = stmt.where(RespondentAssignment.is_active.is_(True))
        stmt = stmt.order_by(RespondentAssignment.start_date.desc())
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def deactivate_current(self, respondent_id: UUID) -> None:
        """Закріплення завжди одне діюче: попереднє закривається новим."""
        stmt = select(RespondentAssignment).where(
            RespondentAssignment.respondent_id == respondent_id,
            RespondentAssignment.is_active.is_(True),
        )
        result = await self.session.execute(stmt)
        for assignment in result.unique().scalars().all():
            assignment.is_active = False
        await self.session.flush()
