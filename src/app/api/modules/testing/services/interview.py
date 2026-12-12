from collections.abc import Sequence
from uuid import UUID

from app.api.common.utils import build_filters
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import InterviewProtocol, InterviewProtocolHistory
from app.api.modules.testing.schema import (
    CreateInterviewProtocolRequest,
    InterviewProtocolsPaginationParams,
    InterviewProtocolsPaginationResponse,
    UpdateInterviewProtocolRequest,
)
from app.api.modules.users.models import User

_FIELD_LABELS = {
    "event_id": "захід",
    "interview_date": "дата бесіди",
    "activity_type": "напрям ПЗ",
    "questions": "питання / хід бесіди",
    "observations": "спостереження",
    "conclusion": "висновок",
}


class InterviewProtocolService(TestingManager):
    async def create_interview(
        self, request: CreateInterviewProtocolRequest, current_user: User
    ) -> InterviewProtocol:
        interview = await self.prepare_interview(request, current_user)
        await self.uow.commit()
        return await self.uow.interview_protocols.get_by_id(interview.id)

    async def prepare_interview(
        self, request: CreateInterviewProtocolRequest, current_user: User
    ) -> InterviewProtocol:
        await self._ensure_respondent_exists(request.respondent_id)
        await self._ensure_event_respondent(request.event_id, request.respondent_id)

        interview = InterviewProtocol(
            respondent_id=request.respondent_id,
            psychologist_id=current_user.id,
            event_id=request.event_id,
            interview_date=request.interview_date,
            activity_type=request.activity_type,
            questions=request.questions,
            observations=request.observations,
            conclusion=request.conclusion,
        )
        await self.uow.interview_protocols.create(interview)
        await self._record_interview_history(
            interview.id, current_user.id, "created", "Бесіду створено"
        )
        return interview

    async def get_interviews(
        self, params: InterviewProtocolsPaginationParams, current_user: User
    ) -> InterviewProtocolsPaginationResponse:
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)
        if filter_data.pop("mine", False):
            filter_data["psychologist_id"] = current_user.id

        filters = build_filters(InterviewProtocol, filter_data)

        interviews = await self.uow.interview_protocols.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )
        total = await self.uow.interview_protocols.get_total_count(filters)
        return InterviewProtocolsPaginationResponse(
            total=total, items=interviews, page=params.page, page_size=params.page_size
        )

    async def get_interview(self, interview_id: UUID, current_user: User) -> InterviewProtocol:
        return await self._get_interview_or_404(interview_id)

    async def update_interview(
        self, interview_id: UUID, request: UpdateInterviewProtocolRequest, current_user: User
    ) -> InterviewProtocol:
        interview = await self._get_interview_or_404(interview_id)
        await self._ensure_can_modify_interview(interview, current_user)

        data = self._drop_null_required(
            request.model_dump(exclude_unset=True),
            {"interview_date", "activity_type"},
        )
        await protect_inventory(self.uow.session, "interview", interview, data)
        if "event_id" in data and data["event_id"] != interview.event_id:
            await self._ensure_event_respondent(data["event_id"], interview.respondent_id)

        description = self._describe_changes(interview, data, _FIELD_LABELS)
        for key, value in data.items():
            setattr(interview, key, value)

        interview_id = interview.id
        if description:
            await self._record_interview_history(
                interview_id, current_user.id, "updated", description
            )
        await self.uow.commit()
        return await self.uow.interview_protocols.get_by_id(interview_id)

    async def delete_interview(self, interview_id: UUID, current_user: User) -> None:
        interview = await self._get_interview_or_404(interview_id)
        await self._ensure_can_modify_interview(interview, current_user)
        await protect_inventory(self.uow.session, "interview", interview)
        await self.uow.interview_protocols.delete(interview)
        await self.uow.commit()

    async def get_interview_history(
        self, interview_id: UUID, current_user: User
    ) -> Sequence[InterviewProtocolHistory]:
        await self._get_interview_or_404(interview_id)
        return await self.uow.interview_protocol_history.get_by_interview_id(interview_id)
