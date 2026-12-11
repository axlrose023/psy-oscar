import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.common.schema import Pagination, PaginationParams
from app.api.modules.events.enums import ActivityType, EventStatus, PersonnelCategory
from app.api.modules.recovery.schema import RecoveryInput

# --- Nested ---


class EventUserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    username: str
    last_name: str | None = None
    first_name: str | None = None
    patronymic: str | None = None
    military_rank: str | None = None


class EventAssigneeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    user: EventUserResponse


# --- Requests ---


AdditionalKind = Literal[
    "stress_group",
    "children",
    "family_notification",
    "supervision",
    "psychologist_training",
    "other",
]


class AdditionalWork(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: AdditionalKind
    minutes: int | None = Field(None, ge=0, le=1440)
    source: str = Field(min_length=1, max_length=300)


class CreateEventRequest(BaseModel):
    command_id: UUID | None = None
    recovery: RecoveryInput | None = None
    extra_work: AdditionalWork | None = None
    specialist_recipient_id: UUID | None = None
    date: datetime.date
    start_time: datetime.time | None = None
    end_time: datetime.time | None = None
    activity_type: ActivityType
    content: str | None = None
    target_unit: str | None = Field(None, max_length=200)
    respondent_id: UUID | None = None
    respondent_name: str | None = Field(None, max_length=100)
    hr_officer_name: str | None = Field(None, max_length=100)
    participant_ids: list[UUID] | None = None
    personnel_category: PersonnelCategory | None = None
    planned_count: int | None = Field(None, ge=0)
    actual_count: int | None = Field(None, ge=0)
    is_controlled: bool = False
    control_source: str | None = Field(None, max_length=200)
    execution_deadline: datetime.datetime | None = None
    status: EventStatus = EventStatus.DRAFT
    result: str | None = None
    psychologist_id: UUID | None = None
    psychologist_ids: list[UUID] | None = None
    training_plan_id: UUID | None = None
    task_id: UUID | None = None

    model_config = ConfigDict(extra="forbid")


class ScheduleCommand(BaseModel):
    command_id: UUID | None = None
    expected_revision: int | None = Field(default=None, ge=0)
    model_config = ConfigDict(extra="forbid")


class ArchiveEventRequest(ScheduleCommand):
    reason: str = Field(default="", max_length=1000)


class UpdateEventRequest(ScheduleCommand):
    correction_reason: str | None = Field(None, min_length=1, max_length=300)
    extra_work: AdditionalWork | None = None
    specialist_recipient_id: UUID | None = None
    recovery: RecoveryInput | None = None
    status: Literal[EventStatus.PLANNED] | None = None
    date: datetime.date | None = None
    start_time: datetime.time | None = None
    end_time: datetime.time | None = None
    activity_type: ActivityType | None = None
    content: str | None = None
    target_unit: str | None = Field(None, max_length=200)
    respondent_id: UUID | None = None
    respondent_name: str | None = Field(None, max_length=100)
    hr_officer_name: str | None = Field(None, max_length=100)
    participant_ids: list[UUID] | None = None
    personnel_category: PersonnelCategory | None = None
    planned_count: int | None = Field(None, ge=0)
    actual_count: int | None = Field(None, ge=0)
    is_controlled: bool | None = None
    control_source: str | None = Field(None, max_length=200)
    execution_deadline: datetime.datetime | None = None
    result: str | None = None
    psychologist_id: UUID | None = None
    psychologist_ids: list[UUID] | None = None
    task_id: UUID | None = None

    @field_validator("date", "activity_type", "is_controlled")
    @classmethod
    def required_when_supplied(cls, value, info):
        if value is None:
            raise ValueError(f"{info.field_name} не може бути порожнім")
        return value


class CompleteEventRequest(ScheduleCommand):
    extra_work: AdditionalWork | None = None
    specialist_recipient_id: UUID | None = None
    recovery: RecoveryInput | None = None
    result: str | None = None
    actual_count: int | None = Field(None, ge=0)

    model_config = ConfigDict(extra="forbid")


class PostponeEventRequest(ScheduleCommand):
    reason: str = Field(..., min_length=1)
    new_date: datetime.date | None = None
    start_time: datetime.time | None = None
    end_time: datetime.time | None = None
    psychologist_ids: list[UUID] | None = Field(default=None, min_length=1)

    model_config = ConfigDict(extra="forbid")


class CancelEventRequest(ScheduleCommand):
    reason: str = Field(..., min_length=1)

    model_config = ConfigDict(extra="forbid")


# --- Responses ---


class EventParticipantResponse(BaseModel):
    """Учасник заходу — особовий склад, що був присутній."""

    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    user: EventUserResponse


class EventResponse(BaseModel):
    calendar_only: bool = False
    received_subtype: AdditionalKind | None = None
    specialist_recipient_name: str | None = None
    extra_work: AdditionalWork | None = None
    specialist_recipient_id: UUID | None = None
    can_delete_draft: bool = False
    schedule_revision: int = 0
    can_archive_professional: bool = False
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    date: datetime.date
    start_time: datetime.time | None
    end_time: datetime.time | None
    activity_type: ActivityType
    content: str | None
    target_unit: str | None
    respondent_id: UUID | None
    respondent_name: str | None
    hr_officer_name: str | None = None
    participants: list["EventParticipantResponse"] = []
    personnel_category: PersonnelCategory | None
    planned_count: int | None
    actual_count: int | None
    is_controlled: bool
    control_source: str | None
    execution_deadline: datetime.datetime | None
    status: EventStatus
    result: str | None
    status_reason: str | None
    psychologist: EventUserResponse
    assignees: list[EventAssigneeResponse] = []
    created_by: EventUserResponse
    task_id: UUID | None
    is_archived: bool
    archived_at: datetime.datetime | None
    created_at: datetime.datetime
    updated_at: datetime.datetime


class PublicScheduleChange(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    details: dict


class EventHistoryResponse(BaseModel):
    schedule_change: PublicScheduleChange | None = None
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    description: str | None
    created_at: datetime.datetime
    changed_by: EventUserResponse | None


# --- Pagination ---


class EventsPaginationParams(PaginationParams):
    calendar_scope: Literal["mine", "unit"] | None = None
    activity_types: list[ActivityType] = Field(default_factory=list, max_length=8)
    statuses: list[EventStatus] = Field(default_factory=list, max_length=8)
    object_kind: Literal["group", "person", "specialist"] | None = None
    search: str | None = Field(None, max_length=160)
    unit: str | None = Field(None, max_length=200)
    date__gte: datetime.date | None = None
    date__lte: datetime.date | None = None
    activity_type: ActivityType | None = None
    status: EventStatus | None = None
    psychologist_id: UUID | None = None
    respondent_id: UUID | None = None
    task_id: UUID | None = None
    is_archived: bool = False
    is_controlled: bool | None = None


class EventsPaginationResponse(Pagination[EventResponse]):
    status_counts: dict[str, int] = {}
    model_config = ConfigDict(from_attributes=True)
