from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select

from app.api.common.utils import build_filters
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import PpvCertificate, PpvCertificateHistory
from app.api.modules.testing.schema import (
    CreatePpvCertificateRequest,
    PpvCertificatesPaginationParams,
    PpvCertificatesPaginationResponse,
    UpdatePpvCertificateRequest,
)
from app.api.modules.users.models import User

_FIELD_LABELS = {
    "event_id": "захід",
    "interview_id": "психодіагностична бесіда",
    "certificate_date": "дата довідки",
    "basis_and_purpose": "підстави та мета",
    "psychological_portrait": "психологічний портрет",
    "contraindications": "протипоказання",
    "verdict": "висновок",
    "recommended_activity": "вид службової діяльності",
    "legal_reference": "посилання на Інструкцію",
    "recommendations": "рекомендації",
    "is_repeat": "ознака повторного ППВ",
    "previous_certificate_id": "попередня довідка",
    "commission_decision": "рішення комісії",
}


class PpvCertificateService(TestingManager):
    async def create_certificate(
        self, request: CreatePpvCertificateRequest, current_user: User
    ) -> PpvCertificate:
        certificate = await self.prepare_certificate(request, current_user)
        await self.uow.commit()
        return await self.uow.ppv_certificates.get_by_id(certificate.id)

    async def prepare_certificate(
        self, request: CreatePpvCertificateRequest, current_user: User
    ) -> PpvCertificate:
        await self._ensure_respondent_exists(request.respondent_id)
        await self._ensure_event_respondent(request.event_id, request.respondent_id)
        await self._ensure_related_respondent(
            self.uow.interview_protocols.get_by_id,
            request.interview_id,
            request.respondent_id,
            "Бесіда",
        )
        await self._ensure_related_respondent(
            self.uow.ppv_certificates.get_by_id,
            request.previous_certificate_id,
            request.respondent_id,
            "Попередня довідка",
        )

        await self.uow.session.scalar(select(User.id).where(User.id == request.respondent_id).with_for_update())
        certificate = PpvCertificate(
            respondent_id=request.respondent_id,
            psychologist_id=current_user.id,
            event_id=request.event_id,
            interview_id=request.interview_id,
            certificate_date=request.certificate_date,
            basis_and_purpose=request.basis_and_purpose,
            psychological_portrait=request.psychological_portrait,
            contraindications=request.contraindications,
            verdict=request.verdict,
            recommended_activity=request.recommended_activity,
            legal_reference=request.legal_reference,
            recommendations=request.recommendations,
            is_repeat=request.is_repeat,
            previous_certificate_id=request.previous_certificate_id,
            commission_decision=request.commission_decision,
        )
        await self.uow.ppv_certificates.create(certificate)
        await self._record_certificate_history(
            certificate.id, current_user.id, "created", "Довідку про результати ППВ створено"
        )
        return certificate

    async def get_certificates(
        self, params: PpvCertificatesPaginationParams, current_user: User
    ) -> PpvCertificatesPaginationResponse:
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)
        if filter_data.pop("mine", False):
            filter_data["psychologist_id"] = current_user.id

        filters = build_filters(PpvCertificate, filter_data)

        certificates = await self.uow.ppv_certificates.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )
        total = await self.uow.ppv_certificates.get_total_count(filters)
        return PpvCertificatesPaginationResponse(
            total=total, items=certificates, page=params.page, page_size=params.page_size
        )

    async def get_certificate(self, certificate_id: UUID, current_user: User) -> PpvCertificate:
        return await self._get_certificate_or_404(certificate_id)

    async def update_certificate(
        self, certificate_id: UUID, request: UpdatePpvCertificateRequest, current_user: User
    ) -> PpvCertificate:
        certificate = await self._get_certificate_or_404(certificate_id)
        await self._ensure_can_modify_certificate(certificate, current_user)
        await self.uow.session.scalar(select(User.id).where(User.id == certificate.respondent_id).with_for_update())

        data = self._drop_null_required(
            request.model_dump(exclude_unset=True),
            {"certificate_date", "verdict", "is_repeat"},
        )
        await protect_inventory(self.uow.session, "certificate", certificate, data)
        if "event_id" in data and data["event_id"] != certificate.event_id:
            await self._ensure_event_respondent(data["event_id"], certificate.respondent_id)
        if "interview_id" in data and data["interview_id"] != certificate.interview_id:
            await self._ensure_related_respondent(
                self.uow.interview_protocols.get_by_id,
                data["interview_id"],
                certificate.respondent_id,
                "Бесіда",
            )
        if "previous_certificate_id" in data and data["previous_certificate_id"] != certificate.previous_certificate_id:
            if data["previous_certificate_id"] == certificate.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Довідка не може посилатись сама на себе",
                )
            await self._ensure_related_respondent(
                self.uow.ppv_certificates.get_by_id,
                data["previous_certificate_id"],
                certificate.respondent_id,
                "Попередня довідка",
            )

        description = self._describe_changes(certificate, data, _FIELD_LABELS)
        for key, value in data.items():
            setattr(certificate, key, value)

        certificate_id = certificate.id
        if description:
            await self._record_certificate_history(
                certificate_id, current_user.id, "updated", description
            )
        await self.uow.commit()
        return await self.uow.ppv_certificates.get_by_id(certificate_id)

    async def delete_certificate(self, certificate_id: UUID, current_user: User) -> None:
        certificate = await self._get_certificate_or_404(certificate_id)
        await self._ensure_can_modify_certificate(certificate, current_user)
        await self.uow.session.scalar(select(User.id).where(User.id == certificate.respondent_id).with_for_update())
        await protect_inventory(self.uow.session, "certificate", certificate)
        await self.uow.ppv_certificates.delete(certificate)
        await self.uow.commit()

    async def get_certificate_history(
        self, certificate_id: UUID, current_user: User
    ) -> Sequence[PpvCertificateHistory]:
        await self._get_certificate_or_404(certificate_id)
        return await self.uow.ppv_certificate_history.get_by_certificate_id(certificate_id)
