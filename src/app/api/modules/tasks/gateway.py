from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import BinaryExpression, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.api.modules.tasks.models import Task, TaskAssignee, TaskComment, TaskHistory


class TaskGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, task: Task) -> Task:
        self.session.add(task)
        await self.session.flush()
        return task

    async def get_by_id(self, task_id: UUID, *, lock: bool = False) -> Task | None:
        stmt = (
            select(Task)
            .options(
                joinedload(Task.created_by),
                joinedload(Task.assignees).joinedload(TaskAssignee.user),
                joinedload(Task.subtasks).joinedload(Task.assignees),
            )
            .where(Task.id == task_id)
        )
        if lock:
            stmt = stmt.with_for_update(of=Task)
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[Task]:
        stmt = (
            select(Task)
            .options(
                joinedload(Task.created_by),
                joinedload(Task.assignees).joinedload(TaskAssignee.user),
                joinedload(Task.subtasks),
            )
            .filter(*filters)
            .order_by(Task.created_at.desc(), Task.id.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = (
            select(func.count())
            .select_from(Task)
            .where(*filters)
        )
        result = await self.session.execute(stmt)
        return result.scalar()


class TaskHistoryGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, history: TaskHistory) -> TaskHistory:
        self.session.add(history)
        await self.session.flush()
        return history

    async def get_by_task_id(self, task_id: UUID) -> Sequence[TaskHistory]:
        stmt = (
            select(TaskHistory)
            .options(joinedload(TaskHistory.changed_by))
            .where(TaskHistory.task_id == task_id)
            .order_by(TaskHistory.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()


class TaskCommentGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, comment: TaskComment) -> TaskComment:
        self.session.add(comment)
        await self.session.flush()
        return comment

    async def get_by_task_id(self, task_id: UUID) -> Sequence[TaskComment]:
        stmt = (
            select(TaskComment)
            .options(joinedload(TaskComment.author))
            .where(TaskComment.task_id == task_id)
            .order_by(TaskComment.created_at.asc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()
