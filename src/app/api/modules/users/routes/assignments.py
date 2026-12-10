from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, Path, Query

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.users.models import User
from app.api.modules.users.schema import (
    AssignmentResponse,
    CreateAssignmentRequest,
    UpdateAssignmentRequest,
)
from app.api.modules.users.services.assignment import AssignmentService

assignments_router = APIRouter(route_class=DishkaRoute)


# --- Закріплення психолога за респондентом ---


@assignments_router.get("", response_model=list[AssignmentResponse])
async def get_assignments(
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    respondent_id: UUID | None = Query(None),
    psychologist_id: UUID | None = Query(None),
    active_only: bool = Query(False),
) -> list[AssignmentResponse]:
    return await service.get_assignments(
        respondent_id=respondent_id, psychologist_id=psychologist_id, active_only=active_only
    )


@assignments_router.post("", response_model=AssignmentResponse, status_code=201)
async def create_assignment(
    request: CreateAssignmentRequest,
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> AssignmentResponse:
    return await service.create_assignment(request, current_user)


@assignments_router.patch("/{assignment_id}", response_model=AssignmentResponse)
async def update_assignment(
    request: UpdateAssignmentRequest,
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    assignment_id: UUID = Path(...),
) -> AssignmentResponse:
    return await service.update_assignment(assignment_id, request, current_user)


@assignments_router.delete("/{assignment_id}", status_code=204)
async def delete_assignment(
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    assignment_id: UUID = Path(...),
) -> None:
    await service.delete_assignment(assignment_id, current_user)
