import datetime
from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException, status

from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.schema import (
    CreateAssignmentRequest,
    UpdateAssignmentRequest,
)
from app.database.uow import UnitOfWork


class AssignmentService:
    """Закріплення психолога за респондентом.

    Інструкція: відмітку про закріплення робить керівництво підрозділу
    психологічного забезпечення (рівень доступу 1), із зазначенням строку
    та напрямів заходів. Психологи закріплення лише переглядають.
    """

    def __init__(self, uow: UnitOfWork):
        self.uow = uow

    async def _get_or_404(self, assignment_id: UUID) -> RespondentAssignment:
        assignment = await self.uow.assignments.get_by_id(assignment_id)
        if assignment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Закріплення не знайдено"
            )
        return assignment

    @staticmethod
    def _ensure_is_head(current_user: User) -> None:
        if current_user.role != UserRole.admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Закріплення визначає керівництво підрозділу психологічного забезпечення",
            )

    async def create_assignment(
        self, request: CreateAssignmentRequest, current_user: User
    ) -> RespondentAssignment:
        self._ensure_is_head(current_user)

        respondent = await self.uow.users.get_by_id(request.respondent_id)
        if respondent is None or respondent.role != UserRole.respondent:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Респондента не знайдено",
            )
        psychologist = await self.uow.users.get_by_id(request.psychologist_id)
        if psychologist is None or psychologist.role not in (
            UserRole.psychologist,
            UserRole.admin,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Психолога не знайдено",
            )
        if request.end_date and request.end_date < request.start_date:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Дата завершення не може бути раніше дати початку",
            )

        # діюче закріплення завжди одне — попереднє закривається
        await self.uow.assignments.deactivate_current(request.respondent_id)

        assignment = RespondentAssignment(
            respondent_id=request.respondent_id,
            psychologist_id=request.psychologist_id,
            assigned_by_id=current_user.id,
            start_date=request.start_date,
            end_date=request.end_date,
            scopes=[scope.value for scope in request.scopes],
            reason=request.reason,
            is_active=True,
        )
        await self.uow.assignments.create(assignment)
        await self.uow.commit()
        return await self.uow.assignments.get_by_id(assignment.id)

    async def get_assignments(
        self,
        respondent_id: UUID | None = None,
        psychologist_id: UUID | None = None,
        active_only: bool = False,
    ) -> Sequence[RespondentAssignment]:
        return await self.uow.assignments.get_all(
            respondent_id=respondent_id,
            psychologist_id=psychologist_id,
            active_only=active_only,
        )

    async def update_assignment(
        self, assignment_id: UUID, request: UpdateAssignmentRequest, current_user: User
    ) -> RespondentAssignment:
        self._ensure_is_head(current_user)
        assignment = await self._get_or_404(assignment_id)

        data = request.model_dump(exclude_unset=True)
        if data.get("end_date") and data["end_date"] < assignment.start_date:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Дата завершення не може бути раніше дати початку",
            )
        if "scopes" in data and data["scopes"] is not None:
            data["scopes"] = [
                scope.value if hasattr(scope, "value") else scope for scope in data["scopes"]
            ]
        for key, value in data.items():
            if key == "scopes" and value is None:
                continue
            setattr(assignment, key, value)

        await self.uow.commit()
        return await self.uow.assignments.get_by_id(assignment_id)

    async def delete_assignment(self, assignment_id: UUID, current_user: User) -> None:
        self._ensure_is_head(current_user)
        assignment = await self._get_or_404(assignment_id)
        await self.uow.session.delete(assignment)
        await self.uow.commit()


async def is_assigned_psychologist(
    uow: UnitOfWork, respondent_id: UUID, psychologist_id: UUID
) -> bool:
    """Чи закріплений психолог за респондентом на сьогодні."""
    assignments = await uow.assignments.get_all(
        respondent_id=respondent_id, psychologist_id=psychologist_id, active_only=True
    )
    today = datetime.date.today()
    return any(
        a.start_date <= today and (a.end_date is None or a.end_date >= today)
        for a in assignments
    )
