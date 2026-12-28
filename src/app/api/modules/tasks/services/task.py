from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select, true

from app.api.common.dates import kyiv_day
from app.api.common.utils import build_filters
from app.api.modules.events.models import Event
from app.api.modules.notifications.service import NotificationService
from app.api.modules.tasks.enums import TaskStatus
from app.api.modules.tasks.manager import TaskManager
from app.api.modules.tasks.models import Task, TaskAssignee, TaskComment
from app.api.modules.tasks.schema import (
    AssignTaskRequest,
    CreateTaskRequest,
    RevisionRequestBody,
    TasksPaginationParams,
    TasksPaginationResponse,
    TaskWorklist,
    TaskWorklistParams,
    UnassignTaskRequest,
    UpdateTaskRequest,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.professional_access import subordinate_ids

TASK_STATUS_LABELS = {
    TaskStatus.CREATED: "Створено",
    TaskStatus.ASSIGNED: "Призначено",
    TaskStatus.IN_PROGRESS: "У роботі",
    TaskStatus.UNDER_REVIEW: "На перевірці",
    TaskStatus.REVISION_REQUESTED: "Потребує правок",
    TaskStatus.COMPLETED: "Виконано",
}


class TaskService(TaskManager):
    def __init__(self, uow, notification_service: NotificationService | None = None):
        super().__init__(uow)
        self._notifications = notification_service

    async def _notify(self, **kwargs) -> None:
        if self._notifications:
            try:
                await self._notifications.create(**kwargs)
            except Exception:
                pass  # Notifications are non-critical

    async def has_review_right(self, task, user, extra=()):
        covered = await subordinate_ids(self.uow.session, user, kyiv_day())
        ids = {a.user_id for a in task.assignees} | set(extra)
        if self._reviews_team(covered, ids, user.id):
            return True
        if user.role != UserRole.admin:
            return False
        return not await self.uow.session.scalar(
            select(Event.id).where(Event.task_id == task.id).limit(1)
        )

    @staticmethod
    def _reviews_team(covered, assignees, actor_id):
        return covered is None or bool(
            assignees and assignees <= covered and assignees != {actor_id}
        )

    async def check_review(self, task, user, extra=()):
        if not await self.has_review_right(task, user, extra):
            raise HTTPException(403, "Рішення приймає керівник відповідальної групи")

    # --- Task creation/editing ---

    async def create_task(self, request: CreateTaskRequest, current_user: User) -> Task:
        if request.parent_task_id:
            parent_task = await self._get_task_or_404(request.parent_task_id)
            await self._ensure_has_access(parent_task, current_user)
            if parent_task.parent_task_id is not None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Subtasks cannot have nested subtasks",
                )

        assignee_ids = list(dict.fromkeys(request.assigned_to_ids or []))
        if current_user.role != UserRole.admin:
            if assignee_ids and any(key != current_user.id for key in assignee_ids):
                covered = await subordinate_ids(
                    self.uow.session, current_user, kyiv_day()
                )
                if covered is not None and not set(assignee_ids) <= covered:
                    raise HTTPException(403, "Можна доручити роботу лише своїй групі")
            elif not assignee_ids:
                assignee_ids = [current_user.id]

        assignees = await self._build_assignees(assignee_ids) if assignee_ids else []

        task = Task(
            title=request.title,
            description=request.description,
            priority=request.priority,
            deadline=request.deadline,
            status=TaskStatus.ASSIGNED if assignees else TaskStatus.CREATED,
            created_by_id=current_user.id,
            parent_task_id=request.parent_task_id,
            assignees=assignees,
        )
        await self.uow.tasks.create(task)
        await self._record_history(
            task.id, current_user.id, "created", "Задачу створено"
        )
        if assignees:
            assigned_users = await self._format_user_ids([a.user_id for a in assignees])
            await self._record_history(
                task.id,
                current_user.id,
                "assigned",
                f"Призначено виконавців: {assigned_users}",
            )

        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    async def update_task(
        self, task_id: UUID, request: UpdateTaskRequest, current_user: User
    ) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        await self._ensure_has_access(task, current_user)

        # Only block field edits on completed tasks; status changes are always allowed
        edits = request.model_dump(exclude_unset=True, exclude={"status"})
        for required in ("title", "priority"):
            if edits.get(required) is None:
                edits.pop(required, None)
        if edits:
            self._ensure_not_completed(task)
            for field, value in edits.items():
                setattr(task, field, value)
            await self._record_history(
                task.id, current_user.id, "updated", "Задачу оновлено"
            )

        if request.status is not None and request.status != task.status:
            if (request.status == TaskStatus.COMPLETED and not task.parent_task_id) or (
                task.status == TaskStatus.REVISION_REQUESTED
                and request.status == TaskStatus.UNDER_REVIEW
            ):
                await self.check_review(task, current_user)
            else:
                self._ensure_status_transition_allowed(
                    task, request.status, current_user
                )
            old_status = TASK_STATUS_LABELS.get(task.status, task.status.value)
            new_status = TASK_STATUS_LABELS.get(request.status, request.status.value)
            task.status = request.status
            if request.status == TaskStatus.COMPLETED and not task.completed_at:
                task.completed_at = datetime.now(UTC)
            elif request.status != TaskStatus.COMPLETED:
                task.completed_at = None
            await self._record_history(
                task.id,
                current_user.id,
                "status_changed",
                f"Статус змінено: {old_status} → {new_status}",
            )

        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    async def assign_task(
        self, task_id: UUID, request: AssignTaskRequest, current_user: User
    ) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        await self.check_review(task, current_user, request.assigned_to_ids)
        self._ensure_not_completed(task)

        new_ids = await self._add_assignees(task, request.assigned_to_ids, current_user)

        if task.status == TaskStatus.CREATED:
            task.status = TaskStatus.ASSIGNED

        tid = task.id
        title = task.title
        for uid in new_ids:
            await self._notify(
                user_id=uid,
                type="task_assigned",
                title="Вас призначено виконавцем задачі",
                body=f"«{title}»",
                entity_type="task",
                entity_id=tid,
            )

        await self.uow.commit()
        self.uow.session.expunge(task)
        return await self.uow.tasks.get_by_id(tid)

    async def unassign_task(
        self, task_id: UUID, request: UnassignTaskRequest, current_user: User
    ) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        await self.check_review(task, current_user, request.user_ids)
        self._ensure_not_completed(task)

        requested = set(request.user_ids)
        removed = [
            assignee.user_id
            for assignee in task.assignees
            if assignee.user_id in requested
        ]
        if not removed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="None of the specified users are assigned to this task",
            )
        if len(removed) == len(task.assignees) and task.status not in (
            TaskStatus.CREATED,
            TaskStatus.ASSIGNED,
        ):
            raise HTTPException(
                400, "Спочатку додайте нового виконавця активної задачі"
            )
        task.assignees[:] = [
            assignee for assignee in task.assignees if assignee.user_id not in requested
        ]

        removed_users = await self._format_user_ids(removed)
        await self._record_history(
            task.id,
            current_user.id,
            "unassigned",
            f"Знято виконавців: {removed_users}",
        )

        if not task.assignees:
            task.status = TaskStatus.CREATED

        tid = task.id
        await self.uow.commit()
        self.uow.session.expunge(task)
        return await self.uow.tasks.get_by_id(tid)

    async def request_revision(
        self, task_id: UUID, body: RevisionRequestBody, current_user: User
    ) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        await self.check_review(task, current_user)
        if task.status != TaskStatus.UNDER_REVIEW:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Can only request revision for tasks under review",
            )
        task.status = TaskStatus.REVISION_REQUESTED
        await self._record_history(
            task.id,
            current_user.id,
            "revision_requested",
            f"Потрібні правки: {body.comment}",
        )
        await self.uow.task_comments.create(
            TaskComment(
                task_id=task.id,
                author_id=current_user.id,
                text=f"Потрібні правки: {body.comment}",
            )
        )
        # Notify all assignees
        for a in task.assignees:
            await self._notify(
                user_id=a.user_id,
                type="task_revision",
                title="Задача повернута на доопрацювання",
                body=f"«{task.title}»" + (f": {body.comment}" if body.comment else ""),
                entity_type="task",
                entity_id=task.id,
            )
        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    async def approve_task(self, task_id: UUID, current_user: User) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        await self.check_review(task, current_user)
        if task.status not in (TaskStatus.UNDER_REVIEW, TaskStatus.REVISION_REQUESTED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Can only approve tasks under review or revision-requested tasks",
            )
        task.status = TaskStatus.COMPLETED
        task.completed_at = datetime.now(UTC)
        await self._record_history(
            task.id, current_user.id, "completed", "Задачу затверджено та виконано"
        )
        # Notify all assignees
        for a in task.assignees:
            await self._notify(
                user_id=a.user_id,
                type="task_approved",
                title="Задача схвалена та завершена",
                body=f"«{task.title}»",
                entity_type="task",
                entity_id=task.id,
            )
        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    async def delete_task(self, task_id: UUID, current_user: User) -> None:
        task = await self._get_task_or_404(task_id, lock=True)
        await self.check_review(task, current_user)
        self._ensure_not_completed(task)
        await self._record_history(
            task.id, current_user.id, "deleted", "Задачу видалено"
        )
        await self.uow.session.delete(task)
        await self.uow.commit()

    # --- Psychologist endpoints ---

    async def start_task(self, task_id: UUID, current_user: User) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        self._ensure_is_assignee(task, current_user)
        if task.status not in (
            TaskStatus.ASSIGNED,
            TaskStatus.REVISION_REQUESTED,
            TaskStatus.UNDER_REVIEW,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Can only start assigned, revision-requested, or under-review tasks",
            )
        old_status = task.status
        task.status = TaskStatus.IN_PROGRESS
        description = (
            "Задачу повернуто в роботу"
            if old_status == TaskStatus.UNDER_REVIEW
            else "Задачу взято в роботу"
        )
        await self._record_history(task.id, current_user.id, "in_progress", description)
        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    async def submit_for_review(self, task_id: UUID, current_user: User) -> Task:
        task = await self._get_task_or_404(task_id, lock=True)
        self._ensure_is_assignee(task, current_user)
        if task.status != TaskStatus.IN_PROGRESS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Can only submit in-progress tasks for review",
            )
        task.status = TaskStatus.UNDER_REVIEW
        await self._record_history(
            task.id, current_user.id, "under_review", "Задачу передано на перевірку"
        )
        await self.uow.commit()
        return await self.uow.tasks.get_by_id(task.id)

    # --- Shared ---

    async def get_tasks(
        self, params: TasksPaginationParams, current_user: User
    ) -> TasksPaginationResponse:
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)

        filter_data.pop("include_subtasks", None)
        filters = build_filters(Task, filter_data)
        if not params.include_subtasks:
            filters.append(Task.parent_task_id.is_(None))
        covered = await subordinate_ids(self.uow.session, current_user, kyiv_day())

        filters.append(self._visible_to(current_user, covered))
        tasks = await self.uow.tasks.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )
        total = await self.uow.tasks.get_total_count(filters)

        await self._set_review_access(tasks, current_user, covered)
        return TasksPaginationResponse(
            total=total, items=tasks, page=params.page, page_size=params.page_size
        )

    @staticmethod
    def _visible_to(current_user, covered):
        if current_user.role == UserRole.psychologist:
            allowed = [
                Task.assignees.any(TaskAssignee.user_id == current_user.id),
                Task.created_by_id == current_user.id,
            ]
            if covered is not None and covered:
                allowed.append(
                    and_(
                        Task.assignees.any(
                            TaskAssignee.user_id.in_(covered - {current_user.id})
                        ),
                        ~Task.assignees.any(TaskAssignee.user_id.not_in(covered)),
                    )
                )
            if covered is not None:
                return or_(*allowed)
        return true()

    async def _set_review_access(self, tasks, current_user, covered):
        linked = set()
        if current_user.role == UserRole.admin and covered is not None and tasks:
            linked = set(
                await self.uow.session.scalars(
                    select(Event.task_id)
                    .where(Event.task_id.in_([task.id for task in tasks]))
                    .distinct()
                )
            )
        for task in tasks:
            task.can_review = self._reviews_team(
                covered, {a.user_id for a in task.assignees}, current_user.id
            ) or (current_user.role == UserRole.admin and task.id not in linked)

    async def worklist(self, params: TaskWorklistParams, user: User) -> TaskWorklist:
        covered = await subordinate_ids(self.uow.session, user, kyiv_day())
        active = Task.status != TaskStatus.COMPLETED
        visible = select(
            Task.id,
            Task.parent_task_id,
            Task.status,
            Task.created_at,
            true().label("all_tasks"),
            active.label("active"),
            Task.assignees.any(TaskAssignee.user_id == user.id).label("mine"),
            and_(
                active, Task.deadline.is_not(None), Task.deadline < datetime.now(UTC)
            ).label("overdue"),
        ).where(self._visible_to(user, covered))
        if term := params.search.strip():
            visible = visible.where(Task.title.icontains(term, autoescape=True))
        rows = visible.cte("visible_tasks")
        parent = rows.alias("parent")
        family = rows.outerjoin(parent, parent.c.id == rows.c.parent_task_id)
        # Promote a matching child only when its parent is outside the same quick filter.
        flags = {
            group: rows.c[col] & (parent.c.id.is_(None) | ~parent.c[col])
            for group, col in (
                ("all", "all_tasks"),
                ("active", "active"),
                ("mine", "mine"),
                ("overdue", "overdue"),
            )
        }
        groups = dict.fromkeys(flags, 0)
        statuses = {}
        counts = (
            select(
                rows.c.status,
                *(func.count().filter(flag).label(key) for key, flag in flags.items()),
            )
            .select_from(family)
            .group_by(rows.c.status)
        )
        for record in (await self.uow.session.execute(counts)).mappings():
            for key in groups:
                groups[key] += record[key]
            statuses[record["status"]] = record[params.group]

        board = params.view == "board"
        total = (
            groups[params.group]
            if board or not params.status
            else statuses.get(params.status, 0)
        )
        size = 10 if board else 15
        page = 1 if board else min(params.page, max(1, (total + size - 1) // size))
        order = (rows.c.created_at.desc(), rows.c.id.desc())
        ids = select(rows.c.id).select_from(family).where(flags[params.group])
        if board:
            ranked = ids.add_columns(
                func.row_number()
                .over(partition_by=rows.c.status, order_by=order)
                .label("position")
            ).subquery()
            ids = select(ranked.c.id).where(ranked.c.position <= size)
        else:
            if params.status:
                ids = ids.where(rows.c.status == params.status)
            ids = ids.order_by(*order).offset((page - 1) * size).limit(size)
        tasks = []
        if total:
            tasks = await self.uow.tasks.get_all(
                limit=size * len(TaskStatus) if board else size,
                offset=0,
                filters=[Task.id.in_(ids)],
            )
            await self._set_review_access(tasks, user, covered)
        return TaskWorklist(
            items=tasks,
            groups=groups,
            statuses=statuses,
            page=page,
            page_size=size,
            total=total,
        )

    async def get_task(self, task_id: UUID, current_user: User) -> Task:
        task = await self._get_task_or_404(task_id)
        await self._ensure_has_access(task, current_user)
        task.can_review = await self.has_review_right(task, current_user)
        if task.subtasks:
            covered = await subordinate_ids(self.uow.session, current_user, kyiv_day())
            for child in task.subtasks:
                child.can_open = self._can_read(child, current_user, covered)
        return task

    # --- Private helpers ---

    async def _build_assignees(self, user_ids: list[UUID]) -> list[TaskAssignee]:
        result = []
        for uid in user_ids:
            user = await self.uow.users.get_by_id(uid)
            if user is None or not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"User {uid} not found or inactive",
                )
            if user.role not in (UserRole.admin, UserRole.psychologist):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"User {uid} cannot be assigned tasks (must be admin or psychologist)",
                )
            result.append(TaskAssignee(user_id=uid))
        return result

    async def _format_user_ids(self, user_ids: list[UUID]) -> str:
        labels = []
        for user_id in user_ids:
            user = await self.uow.users.get_by_id(user_id)
            labels.append(user.username if user else str(user_id))
        return ", ".join(labels)

    async def _add_assignees(
        self, task: Task, user_ids: list[UUID], current_user: User
    ) -> list[UUID]:
        existing_ids = {a.user_id for a in task.assignees}
        new_ids = [uid for uid in dict.fromkeys(user_ids) if uid not in existing_ids]
        if not new_ids:
            return []

        new_assignees = await self._build_assignees(new_ids)
        for assignee in new_assignees:
            assignee.task_id = task.id
            task.assignees.append(assignee)

        await self._record_history(
            task.id,
            current_user.id,
            "assigned",
            f"Призначено виконавців: {await self._format_user_ids(new_ids)}",
        )
        return new_ids

    def _ensure_not_completed(self, task: Task) -> None:
        if task.status == TaskStatus.COMPLETED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot modify a completed task",
            )

    def _ensure_status_transition_allowed(
        self, task: Task, new_status: TaskStatus, user: User
    ) -> None:
        if user.role == UserRole.admin:
            return

        if (
            task.parent_task_id is not None
            and new_status == TaskStatus.COMPLETED
            and (task.is_assigned_to(user.id) or task.created_by_id == user.id)
        ):
            return

        self._ensure_is_assignee(task, user)
        allowed_transitions = {
            (TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS),
            (TaskStatus.REVISION_REQUESTED, TaskStatus.IN_PROGRESS),
            (TaskStatus.IN_PROGRESS, TaskStatus.ASSIGNED),
            (TaskStatus.IN_PROGRESS, TaskStatus.UNDER_REVIEW),
            (TaskStatus.UNDER_REVIEW, TaskStatus.IN_PROGRESS),
            (TaskStatus.UNDER_REVIEW, TaskStatus.ASSIGNED),
        }
        if (task.status, new_status) not in allowed_transitions:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This status transition is not allowed for the current user",
            )

    def _ensure_is_assignee(self, task: Task, user: User) -> None:
        if not task.is_assigned_to(user.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This task is not assigned to you",
            )
