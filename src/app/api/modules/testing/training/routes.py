from datetime import date
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, Query

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.testing.interactive.routes import no_cache
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.training.extras import router as extras_router
from app.api.modules.testing.training.schema import (
    PlanRequest,
    RecordRequest,
    UpdatePlan,
)
from app.api.modules.testing.training.service import TrainingService
from app.api.modules.users.models import User

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(no_cache)])


@router.get("/units")
async def units(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
) -> list[str]:
    return await TrainingService(service).units(user)


@router.get("/sessions")
async def sessions(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    date_from: date = Query(...),
    date_to: date = Query(...),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    unit: str | None = Query(None, max_length=200),
):
    return await TrainingService(service).sessions(
        date_from, date_to, page, page_size, user, unit
    )


@router.get("/sessions/{id}")
async def detail(
    id: UUID,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await TrainingService(service).detail(id, user)


@router.put("/sessions/{id}")
async def save(
    id: UUID,
    body: RecordRequest,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await TrainingService(service).save(id, body, user)


@router.get("/plans")
async def plans(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    year: int = Query(..., ge=2000, le=2200),
):
    return await TrainingService(service).plans(year, user)


@router.post("/plans", status_code=201)
async def create_plan(
    body: PlanRequest,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await TrainingService(service).create_plan(body, user)


@router.put("/plans/{id}")
async def edit_plan(
    id: UUID,
    body: UpdatePlan,
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await TrainingService(service).edit_plan(id, body, user)


@router.get("/report")
async def report(
    service: FromDishka[QuestionnaireService],
    user: User = Depends(AuthenticatePsychologist()),
    year: int = Query(..., ge=2000, le=2200),
    date_from: date | None = None,
    date_to: date | None = None,
):
    return await TrainingService(service).report(year, user, date_from, date_to)


router.include_router(extras_router)
