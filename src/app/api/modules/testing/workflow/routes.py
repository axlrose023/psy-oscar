from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, Query

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.testing.interactive.routes import no_cache
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.workflow.schema import (
    AssignAssessment,
    TemplateRequest,
    UpdateAssessment,
)
from app.api.modules.testing.workflow.service import WorkflowService
from app.api.modules.users.models import User

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(no_cache)])


@router.get("/queue")
async def queue(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    view: Literal["assigned", "in_progress", "pending", "reviewed"] = "pending",
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    search: str | None = Query(None, max_length=200),
    respondent_id: UUID | None = None,
):
    return await WorkflowService(service).queue(
        user, view, page, page_size, search, respondent_id
    )


@router.get("/preview/{version_id}")
async def preview(
    version_id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    return await WorkflowService(service).preview(version_id, user, page, page_size)


@router.get("/templates")
async def templates(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).templates(user)


@router.post("/templates", status_code=201)
async def create_template(
    body: TemplateRequest,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).create_template(body, user)


@router.post("/templates/{id}/archive")
async def archive_template(
    id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).archive_template(id, user)


@router.post("/assessments", status_code=201)
async def assign_assessment(
    body: AssignAssessment,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).assign(body, user)


@router.get("/assessments/{id}")
async def assessment(
    id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).detail(id, user)


@router.put("/assessments/{id}")
async def update_assessment(
    id: UUID,
    body: UpdateAssessment,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).update(id, body, user)


@router.get("/respondents/{id}/assessments")
async def person_assessments(
    id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=100),
    search: str = Query("", max_length=200),
):
    return await WorkflowService(service).for_person(id, user, offset, limit, search)


@router.get("/attempts/{id}/assessment")
async def attempt_assessment(
    id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await WorkflowService(service).for_attempt(id, user)
