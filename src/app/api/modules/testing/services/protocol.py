from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException, status

from app.api.common.utils import build_filters
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import PpvProtocol, PpvProtocolHistory
from app.api.modules.testing.schema import (
    CreatePpvProtocolRequest,
    PpvProtocolsPaginationParams,
    PpvProtocolsPaginationResponse,
    UpdatePpvProtocolRequest,
)
from app.api.modules.users.models import User

# Склад протоколу ППВ за Інструкцією (додаток 10). Аудіо/відео тут немає навмисно:
# для них Інструкція вимагає лише реквізити — назву файлу та обліковий номер комп'ютера.
PROTOCOL_ITEMS = (
    "referral",           # направлення на ППВ
    "consent",            # згода на проходження ППВ
    "autobiography",      # автобіографія кандидата
    "questionnaire",      # анкета кандидата/військовослужбовця
    "certificate_copy",   # другий примірник довідки
    "test_materials",     # роздруковані матеріали, заповнені бланки, проєктивні методики
    "interview_protocol",  # протокол психодіагностичної бесіди
    "supervision_form",   # бланк супервізії (за наявності)
    "other_materials",    # інші матеріали
)

_FIELD_LABELS = {
    "certificate_id": "довідка ППВ",
    "protocol_date": "дата протоколу",
    "items": "склад матеріалів",
    "media_file_name": "назва аудіо-/відеофайлу",
    "media_computer_number": "обліковий номер комп'ютера",
    "additional_info": "додаткова інформація",
}


class PpvProtocolService(TestingManager):
    """Протокол ППВ — опис комплектності матеріалів відбору."""

    @staticmethod
    def _serialize_items(items: dict | None) -> dict | None:
        if items is None:
            return None
        unknown = set(items) - set(PROTOCOL_ITEMS)
        if unknown:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Невідомі позиції протоколу: {', '.join(sorted(unknown))}",
            )
        return {key: value.model_dump() for key, value in items.items()}

    async def _get_protocol_or_404(self, protocol_id: UUID) -> PpvProtocol:
        protocol = await self.uow.ppv_protocols.get_by_id(protocol_id)
        if protocol is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Протокол ППВ не знайдено"
            )
        return protocol

    async def create_protocol(
        self, request: CreatePpvProtocolRequest, current_user: User
    ) -> PpvProtocol:
        protocol = await self.prepare_protocol(request, current_user)
        await self.uow.commit()
        return await self.uow.ppv_protocols.get_by_id(protocol.id)

    async def prepare_protocol(
        self, request: CreatePpvProtocolRequest, current_user: User
    ) -> PpvProtocol:
        await self._ensure_respondent_exists(request.respondent_id)
        await self._ensure_related_respondent(
            self.uow.ppv_certificates.get_by_id,
            request.certificate_id,
            request.respondent_id,
            "Довідка",
        )

        protocol = PpvProtocol(
            respondent_id=request.respondent_id,
            psychologist_id=current_user.id,
            certificate_id=request.certificate_id,
            protocol_date=request.protocol_date,
            items=self._serialize_items(request.items),
            media_file_name=request.media_file_name,
            media_computer_number=request.media_computer_number,
            additional_info=request.additional_info,
        )
        await self.uow.ppv_protocols.create(protocol)
        await self._record_protocol_history(
            protocol.id, current_user.id, "created", "Протокол ППВ створено"
        )
        return protocol

    async def get_protocols(
        self, params: PpvProtocolsPaginationParams, current_user: User
    ) -> PpvProtocolsPaginationResponse:
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)
        if filter_data.pop("mine", False):
            filter_data["psychologist_id"] = current_user.id

        filters = build_filters(PpvProtocol, filter_data)
        protocols = await self.uow.ppv_protocols.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )
        total = await self.uow.ppv_protocols.get_total_count(filters)
        return PpvProtocolsPaginationResponse(
            total=total, items=protocols, page=params.page, page_size=params.page_size
        )

    async def get_protocol(self, protocol_id: UUID, current_user: User) -> PpvProtocol:
        return await self._get_protocol_or_404(protocol_id)

    async def update_protocol(
        self, protocol_id: UUID, request: UpdatePpvProtocolRequest, current_user: User
    ) -> PpvProtocol:
        protocol = await self._get_protocol_or_404(protocol_id)
        await self._ensure_can_edit_record(
            protocol.respondent_id, protocol.psychologist_id, current_user, "протокол ППВ"
        )

        data = self._drop_null_required(
            request.model_dump(exclude_unset=True), {"protocol_date"}
        )
        await protect_inventory(self.uow.session, "protocol", protocol, data)
        if "certificate_id" in data and data["certificate_id"] != protocol.certificate_id:
            await self._ensure_related_respondent(
                self.uow.ppv_certificates.get_by_id,
                data["certificate_id"],
                protocol.respondent_id,
                "Довідка",
            )
        if "items" in data and data["items"] is not None:
            data["items"] = self._serialize_items(request.items)

        description = self._describe_changes(protocol, data, _FIELD_LABELS)
        for key, value in data.items():
            setattr(protocol, key, value)

        if description:
            await self._record_protocol_history(
                protocol_id, current_user.id, "updated", description
            )
        await self.uow.commit()
        return await self.uow.ppv_protocols.get_by_id(protocol_id)

    async def delete_protocol(self, protocol_id: UUID, current_user: User) -> None:
        protocol = await self._get_protocol_or_404(protocol_id)
        await self._ensure_can_edit_record(
            protocol.respondent_id, protocol.psychologist_id, current_user, "протокол ППВ"
        )
        await protect_inventory(self.uow.session, "protocol", protocol)
        await self.uow.ppv_protocols.delete(protocol)
        await self.uow.commit()

    async def get_protocol_history(
        self, protocol_id: UUID, current_user: User
    ) -> Sequence[PpvProtocolHistory]:
        await self._get_protocol_or_404(protocol_id)
        return await self.uow.ppv_protocol_history.get_by_protocol_id(protocol_id)
