from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from sqlalchemy import select

from app.api.modules.auth.services.auth import (
    AuthenticateAdmin,
    AuthenticatePsychologist,
)
from app.api.modules.users.manager import UserService
from app.api.modules.users.models import StaffAccessEvent, User
from app.api.modules.users.schema import (
    CreateUserRequest,
    DeletionProtocol,
    StaffAccessEventResponse,
    UpdateUserProfileRequest,
    UserCourseCreate,
    UserCourseResponse,
    UserCourseUpdate,
    UserDetailResponse,
    UserDisciplineCreate,
    UserDisciplineResponse,
    UserDisciplineUpdate,
    UserDocumentCreate,
    UserDocumentResponse,
    UserDocumentUpdate,
    UserEducationCreate,
    UserEducationResponse,
    UserEducationUpdate,
    UserFamilyMemberCreate,
    UserFamilyMemberResponse,
    UserFamilyMemberUpdate,
    UserResponse,
    WorkloadParams,
    WorkloadResponse,
)
from app.api.modules.users.services.open_work import outstanding
from app.api.modules.users.services.professional_access import may_manage_staff
from app.api.modules.users.services.staff_access import restore_staff_access
from app.database.uow import UnitOfWork

router = APIRouter(route_class=DishkaRoute)


@router.get("/{user_id}/access-history", response_model=list[StaffAccessEventResponse])
async def account_access_history(
    user_id: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticateAdmin()),
) -> list[StaffAccessEvent]:
    rows = await uow.session.scalars(
        select(StaffAccessEvent)
        .where(StaffAccessEvent.user_id == user_id)
        .order_by(StaffAccessEvent.occurred_at.desc(), StaffAccessEvent.id.desc())
        .limit(50)
    )
    return list(rows)


@router.post("/{user_id}/restore-access", status_code=204)
async def restore_account_access(
    user_id: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticateAdmin()),
) -> None:
    await restore_staff_access(uow.session, user_id, current_user.id)


# --- User CRUD ---


@router.post("", response_model=UserResponse, status_code=201)
async def create_user(
    request: CreateUserRequest,
    service: FromDishka[UserService],
    # Інструкція, 1-й етап ППВ: облік кандидата в реєстраційному журналі
    # здійснює психолог. Роль створеного запису обмежує сервіс.
    current_user: User = Depends(AuthenticatePsychologist()),
) -> UserResponse:
    return await service.create_user(request, current_user)


@router.get("/{user_id}/open-work")
async def open_work(
    user_id: UUID,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticatePsychologist()),
):
    return await outstanding(
        service.uow, await service.get_user_by_id(user_id), current_user
    )


@router.post("/{user_id}/archive", response_model=UserResponse)
async def archive_user(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticatePsychologist()),
    user_id: UUID = Path(...),
) -> UserResponse:
    return await service.archive_user(user_id, current_user)


@router.patch("/{user_id}", response_model=UserDetailResponse)
async def update_user_profile(
    request: UpdateUserProfileRequest,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticatePsychologist()),
    user_id: UUID = Path(...),
) -> UserDetailResponse:
    return await service.update_profile(user_id, request, current_user)


@router.get("/{user_id}/workload", response_model=WorkloadResponse)
async def get_psychologist_workload(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticatePsychologist()),
    user_id: UUID = Path(...),
    params: WorkloadParams = Query(),
) -> WorkloadResponse:
    if not await may_manage_staff(service.uow.session, current_user, user_id):
        raise HTTPException(
            403, "Навантаження іншого психолога доступне керівнику його підрозділу"
        )
    return await service.get_psychologist_workload(user_id, params)


# --- Family members ---


@router.post(
    "/{user_id}/family-members",
    response_model=UserFamilyMemberResponse,
    status_code=201,
)
async def add_family_member(
    request: UserFamilyMemberCreate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
) -> UserFamilyMemberResponse:
    return await service.add_related(
        "family_members", user_id, request.model_dump(), current_user
    )


@router.patch(
    "/{user_id}/family-members/{entry_id}",
    response_model=UserFamilyMemberResponse,
)
async def update_family_member(
    request: UserFamilyMemberUpdate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
) -> UserFamilyMemberResponse:
    return await service.update_related(
        "family_members",
        user_id,
        entry_id,
        request.model_dump(exclude_unset=True),
        current_user,
    )


@router.delete("/{user_id}/family-members/{entry_id}", status_code=204)
async def delete_family_member(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
    protocol: DeletionProtocol | None = None,
) -> None:
    await service.delete_related(
        "family_members", user_id, entry_id, current_user, protocol
    )


# --- Education ---


@router.post(
    "/{user_id}/education",
    response_model=UserEducationResponse,
    status_code=201,
)
async def add_education(
    request: UserEducationCreate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
) -> UserEducationResponse:
    return await service.add_related(
        "education", user_id, request.model_dump(), current_user
    )


@router.patch(
    "/{user_id}/education/{entry_id}",
    response_model=UserEducationResponse,
)
async def update_education(
    request: UserEducationUpdate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
) -> UserEducationResponse:
    return await service.update_related(
        "education",
        user_id,
        entry_id,
        request.model_dump(exclude_unset=True),
        current_user,
    )


@router.delete("/{user_id}/education/{entry_id}", status_code=204)
async def delete_education(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
    protocol: DeletionProtocol | None = None,
) -> None:
    await service.delete_related("education", user_id, entry_id, current_user, protocol)


# --- Courses ---


@router.post(
    "/{user_id}/courses",
    response_model=UserCourseResponse,
    status_code=201,
)
async def add_course(
    request: UserCourseCreate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
) -> UserCourseResponse:
    return await service.add_related(
        "courses", user_id, request.model_dump(), current_user
    )


@router.patch(
    "/{user_id}/courses/{entry_id}",
    response_model=UserCourseResponse,
)
async def update_course(
    request: UserCourseUpdate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
) -> UserCourseResponse:
    return await service.update_related(
        "courses",
        user_id,
        entry_id,
        request.model_dump(exclude_unset=True),
        current_user,
    )


@router.delete("/{user_id}/courses/{entry_id}", status_code=204)
async def delete_course(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
    protocol: DeletionProtocol | None = None,
) -> None:
    await service.delete_related("courses", user_id, entry_id, current_user, protocol)


# --- Disciplines ---


@router.post(
    "/{user_id}/disciplines",
    response_model=UserDisciplineResponse,
    status_code=201,
)
async def add_discipline(
    request: UserDisciplineCreate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
) -> UserDisciplineResponse:
    return await service.add_related(
        "disciplines", user_id, request.model_dump(), current_user
    )


@router.patch(
    "/{user_id}/disciplines/{entry_id}",
    response_model=UserDisciplineResponse,
)
async def update_discipline(
    request: UserDisciplineUpdate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
) -> UserDisciplineResponse:
    return await service.update_related(
        "disciplines",
        user_id,
        entry_id,
        request.model_dump(exclude_unset=True),
        current_user,
    )


@router.delete("/{user_id}/disciplines/{entry_id}", status_code=204)
async def delete_discipline(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
    protocol: DeletionProtocol | None = None,
) -> None:
    await service.delete_related(
        "disciplines", user_id, entry_id, current_user, protocol
    )


# --- Documents ---


@router.post(
    "/{user_id}/documents",
    response_model=UserDocumentResponse,
    status_code=201,
)
async def add_document(
    request: UserDocumentCreate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
) -> UserDocumentResponse:
    return await service.add_related(
        "documents", user_id, request.model_dump(), current_user
    )


@router.patch(
    "/{user_id}/documents/{entry_id}",
    response_model=UserDocumentResponse,
)
async def update_document(
    request: UserDocumentUpdate,
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
) -> UserDocumentResponse:
    return await service.update_related(
        "documents",
        user_id,
        entry_id,
        request.model_dump(exclude_unset=True),
        current_user,
    )


@router.delete("/{user_id}/documents/{entry_id}", status_code=204)
async def delete_document(
    service: FromDishka[UserService],
    current_user: User = Depends(AuthenticateAdmin()),
    user_id: UUID = Path(...),
    entry_id: UUID = Path(...),
    protocol: DeletionProtocol | None = None,
) -> None:
    await service.delete_related("documents", user_id, entry_id, current_user, protocol)
