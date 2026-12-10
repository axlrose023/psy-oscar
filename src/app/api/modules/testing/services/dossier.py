import datetime
from uuid import UUID

from app.api.common.utils import build_filters
from app.api.modules.care.access import has_care_scope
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
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.assignment import is_assigned_psychologist

# Інструкція: направлення на ППВ не здійснюється протягом терміну дії довідки (1 рік)
PPV_VALIDITY_DAYS = 365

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

        days_until_expiry = None
        if last_certificate is not None:
            expires_on = last_certificate.certificate_date + datetime.timedelta(
                days=PPV_VALIDITY_DAYS
            )
            days_until_expiry = (expires_on - datetime.date.today()).days

        return RespondentDossierResponse(
            respondent=TestResultUserResponse.model_validate(respondent),
            test_results=[TestResultResponse.model_validate(r) for r in test_results],
            interviews=[
                InterviewProtocolResponse.model_validate(i) for i in interviews
            ],
            certificates=[
                PpvCertificateResponse.model_validate(c) for c in certificates
            ],
            protocols=[PpvProtocolResponse.model_validate(p) for p in protocols],
            last_certificate_date=last_certificate.certificate_date
            if last_certificate
            else None,
            last_certificate_verdict=last_certificate.verdict
            if last_certificate
            else None,
            days_until_ppv_expiry=days_until_expiry,
            # висновок ще діє → повторне ППВ потребує окремої підстави
            ppv_locked=days_until_expiry is not None and days_until_expiry > 0,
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
