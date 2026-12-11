from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Path, Query

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.care.documents import name
from app.api.modules.users.models import User
from app.api.modules.users.schema import (
    AssignmentResponse,
    AssignmentUserResponse,
    CreateAssignmentRequest,
    UpdateAssignmentRequest,
)
from app.api.modules.users.services import mandates
from app.api.modules.users.services.assignment import AssignmentService
from app.api.modules.users.services.mandates import (
    MandateRequest,
    SubjectKind,
    issue,
    revoke,
)
from app.database.uow import UnitOfWork
from app.settings import get_config

assignments_router = APIRouter(route_class=DishkaRoute)


def require_writes():
    if not get_config().assignment_writes_enabled:
        raise HTTPException(409, "Зміни закріплень призупинено")


write = [Depends(require_writes)]


@assignments_router.get("", response_model=list[AssignmentResponse])
async def get_assignments(
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    respondent_id: UUID | None = Query(None),
    psychologist_id: UUID | None = Query(None),
    active_only: bool = Query(False),
) -> list[AssignmentResponse]:
    return await service.get_assignments(
        current_user,
        respondent_id=respondent_id,
        psychologist_id=psychologist_id,
        active_only=active_only,
    )


@assignments_router.get("/options", response_model=list[AssignmentUserResponse])
async def assignment_options(
    service: FromDishka[AssignmentService],
    respondent_id: UUID,
    current_user: User = Depends(AuthenticatePsychologist()),
):
    if not get_config().assignment_writes_enabled:
        return []
    return await service.options(current_user, respondent_id)


@assignments_router.post(
    "", response_model=AssignmentResponse, status_code=201, dependencies=write
)
async def create_assignment(
    request: CreateAssignmentRequest,
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> AssignmentResponse:
    return await service.create_assignment(request, current_user)


@assignments_router.patch(
    "/{assignment_id}", response_model=AssignmentResponse, dependencies=write
)
async def update_assignment(
    request: UpdateAssignmentRequest,
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    assignment_id: UUID = Path(...),
) -> AssignmentResponse:
    return await service.update_assignment(assignment_id, request, current_user)


@assignments_router.delete("/{assignment_id}", status_code=204, dependencies=write)
async def delete_assignment(
    service: FromDishka[AssignmentService],
    current_user: User = Depends(AuthenticatePsychologist()),
    assignment_id: UUID = Path(...),
) -> None:
    await service.delete_assignment(assignment_id, current_user)


@assignments_router.post("/mandates/{kind}/{key}", dependencies=write)
async def issue_mandate(
    kind: SubjectKind,
    key: UUID,
    request: MandateRequest,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticatePsychologist()),
):
    return await issue(uow, kind, key, request, current_user)


@assignments_router.get("/mandates/{kind}/{key}")
async def management_context(
    kind: SubjectKind,
    key: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticatePsychologist()),
):
    model = mandates.CarePlan if kind == "plans" else mandates.AdaptationPeriod
    subject = await uow.session.get(model, key)
    if not subject:
        raise HTTPException(404, "Предмет не знайдено")
    await mandates.authorized(
        uow.session, current_user, subject, mandates.owner(subject)
    )
    person = await uow.session.get(User, subject.respondent_id)
    responsible = await uow.session.get(User, mandates.owner(subject))
    active = subject.state == "active" if kind == "plans" else not subject.closed
    settings = get_config()
    writable = (
        settings.care_writes_enabled
        if kind == "plans"
        else settings.adaptation_writes_enabled
    )
    controls = (
        await mandates.controls(uow, subject, current_user)
        if active and writable and not person.is_archived
        else {}
    )
    return {
        "id": key,
        "revision": subject.revision,
        "person": name(person),
        "responsible": name(responsible),
        **controls,
    }


@assignments_router.delete("/mandates/{kind}/{key}/{mandate_id}")
async def revoke_mandate(
    kind: SubjectKind,
    key: UUID,
    mandate_id: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticatePsychologist()),
):
    return await revoke(uow, kind, key, mandate_id, current_user)
