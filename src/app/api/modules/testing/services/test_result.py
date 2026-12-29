import base64
import hashlib
import json
from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from app.api.common.scans import decode_scan
from app.api.common.utils import build_filters
from app.api.modules.care.models import CareVisit
from app.api.modules.events.models import Event
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.examination_date import check_test_date
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.interactive.service import (
    QuestionnaireService,
    result_visibility,
)
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import (
    Methodic,
    PaperScan,
    TestResult,
    TestResultHistory,
)
from app.api.modules.testing.result_view import has_manual_scales, manual_kind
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
    "manual_validity": "оцінка достовірності психологом",
    "notes": "примітка",
}


def check_manual_scales(methodic, kind):
    if kind not in ("empty", "note") and methodic.manual_result_hold:
        raise HTTPException(422, methodic.manual_result_hold)


def assess_manual(kind, decision):
    if decision is True and kind == "partial":
        raise HTTPException(422, "Уточніть усі показники перед оцінкою достовірності")
    if kind == "note" or decision is None:
        return "not_evaluated"
    return "manual_valid" if decision else "manual_invalid"


def manual_decision(assessment, legacy):
    if assessment is not None:
        return {"valid": True, "invalid": False, "not_evaluated": None}[assessment]
    # The previous form sent true even when the specialist made no assessment.
    return False if legacy is False else None


class TestResultService(TestingManager):
    async def _methodic_for_manual_record(self, methodic_id):
        methodic = await self.uow.session.scalar(
            select(Methodic)
            .where(Methodic.id == methodic_id)
            .with_for_update(read=True, of=Methodic)
            .execution_options(populate_existing=True)
        )
        if methodic is None:
            raise HTTPException(404, "Methodic not found")
        return methodic

    async def create_test_result(
        self, request: CreateTestResultRequest, current_user: User
    ) -> TestResult:
        await self._ensure_respondent_exists(request.respondent_id)
        methodic = await self._methodic_for_manual_record(request.methodic_id)
        await self._ensure_event_respondent(request.event_id, request.respondent_id)

        return await self._store(request, current_user, methodic)

    async def _store(self, request, current_user, methodic, scan=None, scan_type=None):
        check_test_date(request.test_date)
        kind = manual_kind(request.scale_results, request.notes, methodic.scales)
        if kind == "empty":
            raise HTTPException(422, "Внесіть показники або текст нотатки")
        check_manual_scales(methodic, kind)
        validity = assess_manual(kind, manual_decision(request.validity_assessment, request.is_valid))
        test_result = TestResult(
            scan_type=scan_type,
            respondent_id=request.respondent_id,
            psychologist_id=current_user.id,
            event_id=request.event_id,
            methodic_id=request.methodic_id,
            test_date=request.test_date,
            activity_type=request.activity_type,
            scale_results=request.scale_results,
            is_valid=validity != "manual_invalid",
            manual_validity=validity,
            manual_scale_basis=list(methodic.scales or []),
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
        if person.role != UserRole.respondent or person.is_archived or not person.is_active:
            raise HTTPException(400, "Оберіть активного респондента")
        if user.role != UserRole.admin and not await is_assigned_psychologist(
            self.uow, person.id, user.id
        ):
            raise HTTPException(403, "Недостатньо прав на внесення бланка")
        methodic = await self._methodic_for_manual_record(request.methodic_id)
        await QuestionnaireService(self.uow).resolve_event(request, user)
        content, mime = decode_scan(request.scan)
        if not request.scale_results or not all(
            key.strip() and value.strip()
            for key, value in request.scale_results.items()
        ):
            raise HTTPException(400, "Внесіть результат із бланка")
        payload = request.model_dump(mode="json", exclude={"scan"})
        def fingerprint(data):
            return hashlib.sha256(
                content + json.dumps(data, sort_keys=True).encode()
            ).hexdigest()

        digest = fingerprint({**payload, "manual_validity_contract": 1})
        # Old clients omitted the field or sent a boolean. Their original
        # fingerprint used true when the field was omitted.
        legacy_decision = True if request.is_valid is None else request.is_valid
        old_payload = {key: value for key, value in payload.items() if key != "validity_assessment"}
        old_digest = fingerprint({**old_payload, "is_valid": legacy_decision})
        actor = user.id
        lookup = select(PaperScan).where(
            PaperScan.psychologist_id == actor,
            PaperScan.request_id == request.request_id,
        )
        prior = await self.uow.session.scalar(lookup)
        if prior is None:
            if methodic.scales and not request.scale_results.keys() <= set(methodic.scales):
                raise HTTPException(422, "Один або кілька показників відсутні в картці методики")
            try:
                return await self._store(
                    request,
                    user,
                    methodic,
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
        if prior.fingerprint != digest and (
            prior.fingerprint != old_digest or request.validity_assessment is not None
        ):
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
            filters.append(TestResult.reported_invalid(self.uow.session.get_bind().dialect.name))

        if report:
            if not params.respondent_id:
                raise HTTPException(422, "Оберіть картку респондента")
            db = self.uow.session
            scopes = await person_scopes(db, current_user, params.respondent_id)
            rights = await report_access(db, current_user, params.respondent_id, scopes)
            if not rights["can_view_testing_report"]:
                raise HTTPException(403, "Звіт за тестуванням недоступний")
            filters.append(report_result_filter(current_user, scopes))
            filters.append(or_(
                TestResult.attempt_id.is_not(None),
                has_manual_scales(TestResult.scale_results, db.get_bind().dialect.name),
            ))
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
            event_ids = {item.event_id for item in page.items if item.event_id}
            if event_ids:
                event_rows = await self.uow.session.execute(
                    select(
                        Event.id, Event.start_time,
                        select(CareVisit.event_id).where(CareVisit.event_id == Event.id).exists(),
                    ).where(Event.id.in_(event_ids))
                )
                sources = {event_id: (time, visit) for event_id, time, visit in event_rows}
                for item in page.items:
                    if item.event_id in sources:
                        item.event_start_time, item.event_is_visit = sources[item.event_id]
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
        # Serialize validation and history with updates to the same result.
        test_result = await self.uow.session.scalar(
            select(TestResult)
            .where(TestResult.id == test_result_id)
            .with_for_update(of=TestResult)
            .execution_options(populate_existing=True)
        )
        if test_result is None:
            raise HTTPException(404, "Test result not found")
        if test_result.attempt_id:
            raise HTTPException(
                409, "Автоматичний результат незмінний. Відкрийте профіль тестування"
            )
        await self._ensure_can_modify(test_result, current_user)

        data = self._drop_null_required(
            request.model_dump(exclude_unset=True),
            {"methodic_id", "test_date", "activity_type"},
        )
        if data.get("methodic_id", test_result.methodic_id) != test_result.methodic_id:
            check_manual_scales(test_result.methodic, test_result.record_kind)
        methodic = await self._methodic_for_manual_record(
            data.get("methodic_id", test_result.methodic_id)
        )
        if "test_date" in data and data["test_date"] != test_result.test_date:
            check_test_date(data["test_date"])
        legacy = data.pop("is_valid", None)
        assessment = data.pop("validity_assessment", None)
        decision = manual_decision(assessment, legacy)
        # An older client's boolean cannot establish a new assessment of
        # a held Raven record. The dedicated assessment field can.
        decision_supplied = assessment is not None or (
            not methodic.manual_raven
            and (legacy is False or (legacy is True and test_result.validity == "manual_invalid"))
        )
        scales_changed = (
            data.get("scale_results", test_result.scale_results) != test_result.scale_results
            or methodic.id != test_result.methodic_id
        )
        if scales_changed or decision_supplied or "notes" in data:
            scales = data.get("scale_results", test_result.scale_results)
            notes = data.get("notes", test_result.notes)
            basis = test_result.manual_scale_basis
            if scales_changed or basis is None:
                basis = list(methodic.scales or [])
            kind = manual_kind(scales, notes, basis)
            if kind == "empty" and (scales_changed or test_result.record_kind != "empty"):
                raise HTTPException(422, "Внесіть показники або текст нотатки")
            if scales_changed or decision is True:
                check_manual_scales(methodic, kind)
            if kind != "empty" and (scales_changed or decision_supplied):
                validity = assess_manual(kind, decision)
                data.update(
                    manual_validity=validity,
                    is_valid=validity != "manual_invalid",
                )
                if not methodic.manual_raven:
                    data["manual_scale_basis"] = basis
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
