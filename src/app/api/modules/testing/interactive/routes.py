from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import update

from app.api.modules.auth.services.auth import (
    AuthenticateAdmin,
    AuthenticatePsychologist,
    AuthenticateUser,
)
from app.api.modules.testing.interactive.authoring import (
    ManualAuthoring,
    ManualDraft,
    SourceCheck,
    editor_definition,
    manual_writes_enabled,
    validate_manual_methodic,
)
from app.api.modules.testing.interactive.editions import packaged, verify_package
from app.api.modules.testing.interactive.models import QuestionnaireVersion
from app.api.modules.testing.interactive.schema import (
    AssignAttempt,
    CancelAttempt,
    ImportVersion,
    PaperAnswers,
    Presentation,
    ReviewAttempt,
    Revision,
    SaveAnswer,
    StartAttempt,
    UpdateDraft,
    VersionStatus,
)
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User


async def respondent(user: User = Depends(AuthenticateUser())):
    if user.role != UserRole.respondent or user.is_archived:
        raise HTTPException(403, "Проходження доступне лише респонденту")
    return user


async def no_cache(response: Response):
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(no_cache)])


@router.get("/questionnaires")
async def catalog(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.catalog(user)


@router.get("/questionnaires/authoring-options")
async def authoring_options(user: User = Depends(AuthenticateAdmin())):
    return {"enabled": manual_writes_enabled()}


@router.put("/questionnaires/{version_id}/authoring")
async def save_manual(
    version_id: UUID,
    request: ManualDraft,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    return await ManualAuthoring(service.db).save(version_id, request, user)


@router.get("/questionnaires/{version_id}/authoring")
async def manual_draft(
    version_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    version = await service.version(version_id)
    if not version.authoring or version.status != "draft":
        raise HTTPException(404, "Ручну чернетку не знайдено")
    return {
        **ManualAuthoring.saved(version),
        "definition": editor_definition(version),
    }


@router.post("/questionnaires/{version_id}/check")
async def check_manual(
    version_id: UUID,
    request: SourceCheck,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    return await ManualAuthoring(service.db).check(version_id, request, user)


@router.post("/questionnaires", status_code=201)
async def import_version(
    request: ImportVersion,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    return await service.import_version(request)


@router.put("/questionnaires/{version_id}")
async def update_draft(
    version_id: UUID,
    request: UpdateDraft,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    return await service.update_draft(version_id, request)


@router.get("/questionnaires/{version_id}/definition")
async def definition(
    version_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    v = await service.version(version_id)
    return editor_definition(v)


@router.post("/questionnaires/{version_id}/status")
async def version_status(
    version_id: UUID,
    request: VersionStatus,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticateAdmin()),
):
    v = await service.version(version_id)
    if request.status == "published":
        service.ensure_runnable(v)
    if v.authoring:
        return await ManualAuthoring(service.db).status(version_id, request, user)
    if request.status == "published":
        verify_package(v)
        if not packaged(v):
            validate_manual_methodic(await service.uow.methodics.get_by_id(v.methodic_id))
    expected_checksum = request.expected_checksum or (v.checksum if packaged(v) else None)
    if expected_checksum:
        result = await service.db.execute(
            update(QuestionnaireVersion)
            .where(
                QuestionnaireVersion.id == version_id,
                QuestionnaireVersion.checksum == expected_checksum,
                QuestionnaireVersion.status == v.status,
            )
            .values(status=request.status)
            .execution_options(synchronize_session=False)
        )
        if result.rowcount != 1:
            await service.db.rollback()
            raise HTTPException(
                409, "Редакцію змінено. Оновіть каталог перед активацією."
            )
    else:
        v.status = request.status
    await service.db.commit()
    return {"id": v.id, "status": request.status}


@router.post("/paper-answers", status_code=201)
async def paper_answers(
    body: PaperAnswers,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.paper_answers(body, user)


@router.get("/attempts")
async def attempts(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    respondent_id: UUID | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    status: Literal["assigned", "in_progress", "scored", "cancelled"] | None = None,
    search: str | None = Query(None, max_length=200),
):
    return await service.list(user, respondent_id, page, page_size, status, search)


@router.post("/attempts", status_code=201)
async def assign(
    request: AssignAttempt,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.assign(request, user)


@router.get("/attempts/{attempt_id}")
async def detail(
    attempt_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.serialize(await service.get(attempt_id, user), user, True)


@router.get("/respondents/{respondent_id}/dynamics")
async def respondent_dynamics(
    respondent_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.dynamics_for_staff(respondent_id, user)


@router.post("/attempts/{attempt_id}/cancel")
async def cancel(
    attempt_id: UUID,
    request: CancelAttempt,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.cancel(attempt_id, request, user)


@router.get("/attempts/{attempt_id}/answers")
async def staff_answers(
    attempt_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.answers_for_staff(attempt_id, user)


@router.post("/attempts/{attempt_id}/review")
async def review(
    attempt_id: UUID,
    request: ReviewAttempt,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.review(attempt_id, request, user)


@router.get("/my/attempts")
async def my_attempts(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    return await service.list(user, page=page, page_size=page_size)


@router.get("/my/attempts/{attempt_id}")
async def my_attempt(
    attempt_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
):
    return await service.serialize(await service.get(attempt_id, user), user, True)


@router.post("/my/attempts/{attempt_id}/start")
async def start(
    attempt_id: UUID,
    service: FromDishka[QuestionnaireService],
    body: StartAttempt | None = None,
    user: User = Depends(respondent),
):
    return await service.start(attempt_id, user, body)


@router.post("/my/attempts/{attempt_id}/decline")
async def decline(
    attempt_id: UUID,
    body: Revision,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
):
    return await service.decline(attempt_id, body, user)


@router.post("/my/attempts/{attempt_id}/present/{question_id}")
async def present(
    attempt_id: UUID,
    question_id: str,
    body: Presentation,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
):
    return await service.present(attempt_id, question_id, body, user)


@router.put("/my/attempts/{attempt_id}/answers/{question_id}")
async def answer(
    attempt_id: UUID,
    question_id: str,
    request: SaveAnswer,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
):
    return await service.answer(attempt_id, question_id, request, user)


@router.post("/my/attempts/{attempt_id}/submit")
async def submit(
    attempt_id: UUID,
    request: Revision,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(respondent),
):
    return await service.submit(attempt_id, request, user)
