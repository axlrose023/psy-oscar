from datetime import date
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, Path, Response
from fastapi.params import Query

from app.api.modules.auth.services.auth import AuthenticatePsychologist
from app.api.modules.testing.schema import (
    CreateInterviewProtocolRequest,
    CreateMethodicRequest,
    CreatePpvCertificateRequest,
    CreatePpvProtocolRequest,
    CreateTestResultRequest,
    InterviewProtocolHistoryResponse,
    InterviewProtocolResponse,
    InterviewProtocolsPaginationParams,
    InterviewProtocolsPaginationResponse,
    MethodicResponse,
    PaperScalesRequest,
    PpvCertificateHistoryResponse,
    PpvCertificateResponse,
    PpvCertificatesPaginationParams,
    PpvCertificatesPaginationResponse,
    PpvProtocolHistoryResponse,
    PpvProtocolResponse,
    PpvProtocolsPaginationParams,
    PpvProtocolsPaginationResponse,
    RespondentDossierResponse,
    TestResultHistoryResponse,
    TestResultResponse,
    TestResultsPaginationParams,
    TestResultsPaginationResponse,
    UpdateInterviewProtocolRequest,
    UpdateMethodicRequest,
    UpdatePpvCertificateRequest,
    UpdatePpvProtocolRequest,
    UpdateTestResultRequest,
)
from app.api.modules.testing.services.certificate import PpvCertificateService
from app.api.modules.testing.services.dossier import RespondentDossierService
from app.api.modules.testing.services.interview import InterviewProtocolService
from app.api.modules.testing.services.methodic import MethodicService
from app.api.modules.testing.services.person_work import timeline
from app.api.modules.testing.services.protocol import PpvProtocolService
from app.api.modules.testing.services.test_result import TestResultService
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork

methodics_router = APIRouter(route_class=DishkaRoute)
results_router = APIRouter(route_class=DishkaRoute)
interviews_router = APIRouter(route_class=DishkaRoute)
certificates_router = APIRouter(route_class=DishkaRoute)
respondents_router = APIRouter(route_class=DishkaRoute)
protocols_router = APIRouter(route_class=DishkaRoute)


@methodics_router.get("", response_model=list[MethodicResponse])
async def get_methodics(
    service: FromDishka[MethodicService],
    current_user: User = Depends(AuthenticatePsychologist()),
    active_only: bool = Query(True),
) -> list[MethodicResponse]:
    return await service.get_methodics(active_only=active_only)


@methodics_router.post("", response_model=MethodicResponse, status_code=201)
async def create_methodic(
    request: CreateMethodicRequest,
    service: FromDishka[MethodicService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> MethodicResponse:
    return await service.create_methodic(request, current_user)


@methodics_router.patch("/{methodic_id}", response_model=MethodicResponse)
async def update_methodic(
    request: UpdateMethodicRequest,
    service: FromDishka[MethodicService],
    current_user: User = Depends(AuthenticatePsychologist()),
    methodic_id: UUID = Path(...),
) -> MethodicResponse:
    return await service.update_methodic(methodic_id, request, current_user)


@respondents_router.get(
    "/{respondent_id}/dossier", response_model=RespondentDossierResponse
)
async def get_respondent_dossier(
    service: FromDishka[RespondentDossierService],
    current_user: User = Depends(AuthenticatePsychologist()),
    respondent_id: UUID = Path(...),
    limit: int = Query(500, ge=1, le=500),
) -> RespondentDossierResponse:
    return await service.get_dossier(respondent_id, current_user, limit)


@respondents_router.get("/{respondent_id}/work")
async def person_work(
    respondent_id: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticatePsychologist()),
    cursor: str | None = None,
    limit: int = Query(30, ge=1, le=100),
):
    return await timeline(uow, respondent_id, current_user, cursor=cursor, limit=limit)


@respondents_router.get("/{respondent_id}/history")
async def person_history(
    respondent_id: UUID,
    uow: FromDishka[UnitOfWork],
    current_user: User = Depends(AuthenticatePsychologist()),
    kind: str | None = None,
    direction: str | None = None,
    since: date | None = Query(None, alias="from"),
    until: date | None = Query(None, alias="to"),
    cursor: str | None = None,
    limit: int = Query(30, ge=1, le=100),
):
    return await timeline(
        uow,
        respondent_id,
        current_user,
        history=True,
        kind=kind,
        direction=direction,
        since=since,
        until=until,
        cursor=cursor,
        limit=limit,
    )


@results_router.post("", response_model=TestResultResponse, status_code=201)
async def create_test_result(
    request: CreateTestResultRequest,
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> TestResultResponse:
    return await service.create_test_result(request, current_user)


@results_router.get("", response_model=TestResultsPaginationResponse)
async def get_test_results(
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
    params: TestResultsPaginationParams = Query(),
) -> TestResultsPaginationResponse:
    return await service.get_test_results(params, current_user)


@results_router.post(
    "/paper-scales", response_model=TestResultResponse, status_code=201
)
async def paper_scales(
    request: PaperScalesRequest,
    service: FromDishka[TestResultService],
    user: User = Depends(AuthenticatePsychologist()),
):
    return await service.paper_scales(request, user)


@results_router.get("/{test_result_id}/scan")
async def result_scan(
    test_result_id: UUID,
    response: Response,
    service: FromDishka[TestResultService],
    user: User = Depends(AuthenticatePsychologist()),
):
    response.headers["Cache-Control"] = "no-store"
    return await service.scan(test_result_id, user)


@results_router.get("/{test_result_id}", response_model=TestResultResponse)
async def get_test_result(
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
    test_result_id: UUID = Path(...),
) -> TestResultResponse:
    return await service.get_test_result(test_result_id, current_user)


@results_router.patch("/{test_result_id}", response_model=TestResultResponse)
async def update_test_result(
    request: UpdateTestResultRequest,
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
    test_result_id: UUID = Path(...),
) -> TestResultResponse:
    return await service.update_test_result(test_result_id, request, current_user)


@results_router.delete("/{test_result_id}", status_code=204)
async def delete_test_result(
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
    test_result_id: UUID = Path(...),
) -> None:
    await service.delete_test_result(test_result_id, current_user)


@results_router.get(
    "/{test_result_id}/history", response_model=list[TestResultHistoryResponse]
)
async def get_test_result_history(
    service: FromDishka[TestResultService],
    current_user: User = Depends(AuthenticatePsychologist()),
    test_result_id: UUID = Path(...),
) -> list[TestResultHistoryResponse]:
    return await service.get_test_result_history(test_result_id, current_user)


@interviews_router.post("", response_model=InterviewProtocolResponse, status_code=201)
async def create_interview(
    request: CreateInterviewProtocolRequest,
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> InterviewProtocolResponse:
    return await service.create_interview(request, current_user)


@interviews_router.get("", response_model=InterviewProtocolsPaginationResponse)
async def get_interviews(
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    params: InterviewProtocolsPaginationParams = Query(),
) -> InterviewProtocolsPaginationResponse:
    return await service.get_interviews(params, current_user)


@interviews_router.get("/{interview_id}", response_model=InterviewProtocolResponse)
async def get_interview(
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    interview_id: UUID = Path(...),
) -> InterviewProtocolResponse:
    return await service.get_interview(interview_id, current_user)


@interviews_router.patch("/{interview_id}", response_model=InterviewProtocolResponse)
async def update_interview(
    request: UpdateInterviewProtocolRequest,
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    interview_id: UUID = Path(...),
) -> InterviewProtocolResponse:
    return await service.update_interview(interview_id, request, current_user)


@interviews_router.delete("/{interview_id}", status_code=204)
async def delete_interview(
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    interview_id: UUID = Path(...),
) -> None:
    await service.delete_interview(interview_id, current_user)


@interviews_router.get(
    "/{interview_id}/history", response_model=list[InterviewProtocolHistoryResponse]
)
async def get_interview_history(
    service: FromDishka[InterviewProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    interview_id: UUID = Path(...),
) -> list[InterviewProtocolHistoryResponse]:
    return await service.get_interview_history(interview_id, current_user)


@certificates_router.post("", response_model=PpvCertificateResponse, status_code=201)
async def create_certificate(
    request: CreatePpvCertificateRequest,
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> PpvCertificateResponse:
    return await service.create_certificate(request, current_user)


@certificates_router.get("", response_model=PpvCertificatesPaginationResponse)
async def get_certificates(
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
    params: PpvCertificatesPaginationParams = Query(),
) -> PpvCertificatesPaginationResponse:
    return await service.get_certificates(params, current_user)


@certificates_router.get("/{certificate_id}", response_model=PpvCertificateResponse)
async def get_certificate(
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
    certificate_id: UUID = Path(...),
) -> PpvCertificateResponse:
    return await service.get_certificate(certificate_id, current_user)


@certificates_router.patch("/{certificate_id}", response_model=PpvCertificateResponse)
async def update_certificate(
    request: UpdatePpvCertificateRequest,
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
    certificate_id: UUID = Path(...),
) -> PpvCertificateResponse:
    return await service.update_certificate(certificate_id, request, current_user)


@certificates_router.delete("/{certificate_id}", status_code=204)
async def delete_certificate(
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
    certificate_id: UUID = Path(...),
) -> None:
    await service.delete_certificate(certificate_id, current_user)


@certificates_router.get(
    "/{certificate_id}/history", response_model=list[PpvCertificateHistoryResponse]
)
async def get_certificate_history(
    service: FromDishka[PpvCertificateService],
    current_user: User = Depends(AuthenticatePsychologist()),
    certificate_id: UUID = Path(...),
) -> list[PpvCertificateHistoryResponse]:
    return await service.get_certificate_history(certificate_id, current_user)


@protocols_router.post("", response_model=PpvProtocolResponse, status_code=201)
async def create_protocol(
    request: CreatePpvProtocolRequest,
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
) -> PpvProtocolResponse:
    return await service.create_protocol(request, current_user)


@protocols_router.get("", response_model=PpvProtocolsPaginationResponse)
async def get_protocols(
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    params: PpvProtocolsPaginationParams = Query(),
) -> PpvProtocolsPaginationResponse:
    return await service.get_protocols(params, current_user)


@protocols_router.get("/{protocol_id}", response_model=PpvProtocolResponse)
async def get_protocol(
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    protocol_id: UUID = Path(...),
) -> PpvProtocolResponse:
    return await service.get_protocol(protocol_id, current_user)


@protocols_router.patch("/{protocol_id}", response_model=PpvProtocolResponse)
async def update_protocol(
    request: UpdatePpvProtocolRequest,
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    protocol_id: UUID = Path(...),
) -> PpvProtocolResponse:
    return await service.update_protocol(protocol_id, request, current_user)


@protocols_router.delete("/{protocol_id}", status_code=204)
async def delete_protocol(
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    protocol_id: UUID = Path(...),
) -> None:
    await service.delete_protocol(protocol_id, current_user)


@protocols_router.get(
    "/{protocol_id}/history", response_model=list[PpvProtocolHistoryResponse]
)
async def get_protocol_history(
    service: FromDishka[PpvProtocolService],
    current_user: User = Depends(AuthenticatePsychologist()),
    protocol_id: UUID = Path(...),
) -> list[PpvProtocolHistoryResponse]:
    return await service.get_protocol_history(protocol_id, current_user)
