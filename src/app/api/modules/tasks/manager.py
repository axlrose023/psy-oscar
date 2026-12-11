from uuid import UUID

from fastapi import HTTPException, status

from app.api.modules.tasks.models import Task, TaskHistory
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork


class TaskManager:
    def __init__(self, uow: UnitOfWork):
        self.uow = uow

    async def _get_task_or_404(self, task_id: UUID, *, lock: bool = False) -> Task:
        task = await self.uow.tasks.get_by_id(task_id, lock=lock)
        if task is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Task not found"
            )
        return task

    @staticmethod
    def _can_read(task, user, covered):
        ids = {a.user_id for a in task.assignees}
        return (
            user.role == UserRole.admin
            or user.id in ids
            or task.created_by_id == user.id
            or covered is None
            or bool(ids and ids <= covered)
        )

    async def _ensure_has_access(self, task: Task, user: User) -> None:
        if (
            user.role == UserRole.admin
            or task.is_assigned_to(user.id)
            or task.created_by_id == user.id
        ):
            return
        from app.api.common.dates import kyiv_day
        from app.api.modules.users.services.professional_access import subordinate_ids

        covered = await subordinate_ids(self.uow.session, user, kyiv_day())
        if not self._can_read(task, user, covered):
            raise HTTPException(403, "У вас немає доступу до цієї задачі")

    async def _record_history(
        self, task_id: UUID, changed_by_id: UUID, event: str, description: str
    ) -> None:
        history = TaskHistory(
            task_id=task_id,
            changed_by_id=changed_by_id,
            event=event,
            description=description,
        )
        await self.uow.task_history.create(history)
