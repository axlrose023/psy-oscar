import base64
import hashlib
import json
from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.common.scans import decode_scan
from app.api.common.utils import build_filters
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.interactive.service import (
    QuestionnaireService,
    result_visibility,
)
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import PaperScan, TestResult, TestResultHistory
from app.api.modules.testing.schema import (
    CreateTestResultRequest,
    TestResultsPaginationParams,
    TestResultsPaginationResponse,
    UpdateTestResultRequest,
)
from app.api.modules.testing.services.report_access import (
    person_scopes,
    report_access,
    report_result_filter,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.assignment import is_assigned_psychologist

_FIELD_LABELS = {
    "event_id": "захід",
    "methodic_id": "методика",
    "test_date": "дата тестування",
    "activity_type": "напрям ПЗ",
    "scale_results": "результати за шкалами",
    "is_valid": "достовірність результату",
    "notes": "примітка",
}


class TestResultService(TestingManager):
    async def create_test_result(
        self, request: CreateTestResultRequest, current_user: User
    ) -> TestResult:
        await self._ensure_respondent_exists(request.respondent_id)
        await self._get_methodic_or_404(request.methodic_id)
        await self._ensure_event_respondent(request.event_id, request.respondent_id)

        return await self._store(request, current_user)

    async def _store(self, request, current_user, scan=None, scan_type=None):
        test_result = TestResult(
            scan_type=scan_type,
            respondent_id=request.respondent_id,
            psychologist_id=current_user.id,
            event_id=request.event_id,
            methodic_id=request.methodic_id,
            test_date=request.test_date,
            activity_type=request.activity_type,
            scale_results=request.scale_results,
            is_valid=request.is_valid,
            notes=request.notes,
        )
        await self.uow.test_results.create(test_result)
        if scan is not None:
            scan.result_id = test_result.id
            self.uow.session.add(scan)
        await self._record_test_result_history(
            test_result.id, current_user.id, "created", "Результат тестування створено"
        )
        await self.uow.commit()
        return await self.uow.test_results.get_by_id(test_result.id)

    async def paper_scales(self, request, user):
        person = await self._ensure_respondent_exists(request.respondent_id)
        if (
            person.role != UserRole.respondent
            or person.is_archived
            or not person.is_active
        ):
            raise HTTPException(400, "Оберіть активного респондента")
        if user.role != UserRole.admin and not await is_assigned_psychologist(
            self.uow, person.id, user.id
        ):
            raise HTTPException(403, "Недостатньо прав на внесення бланка")
        await self._get_methodic_or_404(request.methodic_id)
        await QuestionnaireService(self.uow).resolve_event(request, user)
        content, mime = decode_scan(request.scan)
        if not request.scale_results or not all(
            key.strip() and value.strip()
            for key, value in request.scale_results.items()
        ):
            raise HTTPException(400, "Внесіть результат із бланка")
        payload = request.model_dump(mode="json", exclude={"scan"})
        digest = hashlib.sha256(
            content + json.dumps(payload, sort_keys=True).encode()
        ).hexdigest()
        actor = user.id
        lookup = select(PaperScan).where(
            PaperScan.psychologist_id == actor,
            PaperScan.request_id == request.request_id,
        )
        prior = await self.uow.session.scalar(lookup)
        if prior is None:
            try:
                return await self._store(
                    request,
                    user,
                    PaperScan(
                        psychologist_id=actor,
                        request_id=request.request_id,
                        fingerprint=digest,
                        content=content,
                    ),
                    mime,
                )
            except IntegrityError:
                await self.uow.session.rollback()
                prior = await self.uow.session.scalar(lookup)
                if prior is None:
                    raise
                await self.uow.session.refresh(user)
        if prior.fingerprint != digest:
            raise HTTPException(
                409, "Ключ повторного запиту використано з іншими даними"
            )
        return await self.get_test_result(prior.result_id, user)

    async def scan(self, result_id, user):
        result = await self.get_test_result(result_id, user)
        content = await self.uow.session.scalar(
            select(PaperScan.content).where(PaperScan.result_id == result.id)
        )
        if content is None:
            raise HTTPException(404, "Скан відсутній")
        return {
            "type": result.scan_type,
            "data": base64.b64encode(content).decode("ascii"),
        }

    async def get_test_results(
        self, params: TestResultsPaginationParams, current_user: User
    ) -> TestResultsPaginationResponse:
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)
        # «mine=true» — свої записи; за замовчуванням видно історію по респонденту цілком
        if filter_data.pop("mine", False):
            filter_data["psychologist_id"] = current_user.id

        report = filter_data.pop("for_report", False)
        invalid_only = filter_data.pop("invalid_only", False)
        filters = [
            *build_filters(TestResult, filter_data),
            result_visibility(current_user),
        ]
        if invalid_only:
            filters.extend([TestResult.is_valid.is_(False), TestResult.attempt_id.is_(None)])

        if report:
            if not params.respondent_id:
                raise HTTPException(422, "Оберіть картку респондента")
            db = self.uow.session
            scopes = await person_scopes(db, current_user, params.respondent_id)
            rights = await report_access(db, current_user, params.respondent_id, scopes)
            if not rights["can_view_testing_report"]:
                raise HTTPException(403, "Звіт за тестуванням недоступний")
            filters.append(report_result_filter(current_user, scopes))
        results = await self.uow.test_results.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )
        total = await self.uow.test_results.get_total_count(filters)
        page = TestResultsPaginationResponse(
            total=total, items=results, page=params.page, page_size=params.page_size
        )
        if report:
            attempts = {item.attempt_id: item for item in page.items if item.attempt_id}
            if attempts:
                labels = await self.uow.session.execute(
                    select(QuestionnaireAttempt.id, QuestionnaireAttempt.source_mode, QuestionnaireVersion.version)
                    .join(QuestionnaireVersion, QuestionnaireVersion.id == QuestionnaireAttempt.version_id)
                    .where(QuestionnaireAttempt.id.in_(attempts))
                )
                for attempt_id, mode, version in labels:
                    attempts[attempt_id].source_mode = mode or "electronic"
                    attempts[attempt_id].questionnaire_version = version
        return page

    async def get_test_result(
        self, test_result_id: UUID, current_user: User
    ) -> TestResult:
        result = await self._get_test_result_or_404(test_result_id)
        if result.scan_type:
            await self._ensure_can_modify(result, current_user)
        if result.attempt_id:
            await QuestionnaireService(self.uow).get(result.attempt_id, current_user)
        return result

    async def update_test_result(
        self, test_result_id: UUID, request: UpdateTestResultRequest, current_user: User
    ) -> TestResult:
        test_result = await self._get_test_result_or_404(test_result_id)
        if test_result.attempt_id:
            raise HTTPException(
                409, "Автоматичний результат незмінний. Відкрийте профіль тестування"
            )
        await self._ensure_can_modify(test_result, current_user)

        data = self._drop_null_required(
            request.model_dump(exclude_unset=True),
            {"methodic_id", "test_date", "activity_type", "is_valid"},
        )
        if "methodic_id" in data and data["methodic_id"] is not None:
            await self._get_methodic_or_404(data["methodic_id"])
        await protect_inventory(self.uow.session, "result", test_result, data)
        if "event_id" in data and data["event_id"] != test_result.event_id:
            await self._ensure_event_respondent(
                data["event_id"], test_result.respondent_id
            )
        description = self._describe_changes(test_result, data, _FIELD_LABELS)
        for key, value in data.items():
            setattr(test_result, key, value)

        test_result_id = test_result.id
        if description:
            await self._record_test_result_history(
                test_result_id, current_user.id, "updated", description
            )
        await self.uow.commit()
        return await self.uow.test_results.get_by_id(test_result_id)

    async def delete_test_result(
        self, test_result_id: UUID, current_user: User
    ) -> None:
        test_result = await self._get_test_result_or_404(test_result_id)
        if test_result.attempt_id:
            raise HTTPException(
                409, "Автоматичний результат незмінний. Відкрийте профіль тестування"
            )
        await self._ensure_can_modify(test_result, current_user)
        await protect_inventory(self.uow.session, "result", test_result)
        await self.uow.test_results.delete(test_result)
        await self.uow.commit()

    async def get_test_result_history(
        self, test_result_id: UUID, current_user: User
    ) -> Sequence[TestResultHistory]:
        await self.get_test_result(test_result_id, current_user)
        return await self.uow.test_result_history.get_by_test_result_id(test_result_id)
