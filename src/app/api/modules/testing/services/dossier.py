import datetime
from uuid import UUID

from app.api.common.dates import kyiv_day
from app.api.common.utils import build_filters
from app.api.modules.care.access import has_care_scope
from app.api.modules.selection import annual
from app.api.modules.testing.interactive.service import result_visibility
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import (
    InterviewProtocol,
    PpvCertificate,
    PpvProtocol,
    TestResult,
)
from app.api.modules.testing.schema import (
    InterviewProtocolResponse,
    PpvCertificateResponse,
    PpvProtocolResponse,
    RespondentDossierResponse,
    TestResultResponse,
    TestResultUserResponse,
)
from app.api.modules.testing.services.report_access import report_access
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.assignment import is_assigned_psychologist

_MAX_ITEMS = 500


class RespondentDossierService(TestingManager):
    """Уся історія ППВ однієї людини одним запитом — основний робочий екран психолога."""

    async def get_dossier(
        self, respondent_id: UUID, current_user: User
    ) -> RespondentDossierResponse:
        respondent = await self._ensure_respondent_exists(respondent_id)

        by_respondent = {"respondent_id": respondent_id}
        test_results = await self.uow.test_results.get_all(
            limit=_MAX_ITEMS,
            offset=0,
            filters=[
                *build_filters(TestResult, by_respondent),
                result_visibility(current_user),
            ],
        )
        interviews = await self.uow.interview_protocols.get_all(
            limit=_MAX_ITEMS,
            offset=0,
            filters=build_filters(InterviewProtocol, by_respondent),
        )
        certificates = await self.uow.ppv_certificates.get_all(
            limit=_MAX_ITEMS,
            offset=0,
            filters=build_filters(PpvCertificate, by_respondent),
        )

        protocols = await self.uow.ppv_protocols.get_all(
            limit=_MAX_ITEMS,
            offset=0,
            filters=build_filters(PpvProtocol, by_respondent),
        )

        last_certificate = max(
            certificates, key=lambda c: c.certificate_date, default=None
        )

        records = await annual.sources(self.uow.session, respondent_id)
        latest_day = max(
            (datetime.date.fromisoformat(r[1]) for r in records),
            default=last_certificate.certificate_date if last_certificate else None,
        )
        days_until_expiry = (
            (annual.anniversary(latest_day) - kyiv_day()).days if latest_day else None
        )

        return RespondentDossierResponse(
            **await report_access(self.uow.session, current_user, respondent_id),
            respondent=TestResultUserResponse.model_validate(respondent),
            test_results=[TestResultResponse.model_validate(r) for r in test_results],
            interviews=[
                InterviewProtocolResponse.model_validate(i) for i in interviews
            ],
            certificates=[
                PpvCertificateResponse.model_validate(c) for c in certificates
            ],
            protocols=[PpvProtocolResponse.model_validate(p) for p in protocols],
            last_certificate_date=latest_day,
            last_certificate_verdict=last_certificate.verdict
            if last_certificate and latest_day == last_certificate.certificate_date
            else None,
            days_until_ppv_expiry=days_until_expiry,
            # висновок ще діє → повторне ППВ потребує окремої підстави
            ppv_locked=bool(records),
            can_view_care=await has_care_scope(self.uow, respondent_id, current_user),
            can_assign_questionnaires=(
                respondent.is_active
                and not respondent.is_archived
                and (
                    current_user.role == UserRole.admin
                    or await is_assigned_psychologist(
                        self.uow, respondent_id, current_user.id
                    )
                )
            ),
        )
