import datetime
from enum import StrEnum
from typing import Annotated
from unicodedata import normalize
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.common.schema import Pagination, PaginationParams
from app.api.modules.events.enums import PersonnelCategory
from app.api.modules.product_feedback.schema import FeedbackCapability
from app.api.modules.users.enums import UserRole

# --- Base Response (list/short) ---


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    username: str
    role: UserRole
    is_active: bool
    is_archived: bool
    last_name: str | None = None
    first_name: str | None = None
    patronymic: str | None = None
    tax_number: str | None = None
    birth_date: datetime.date | None = None
    phone: str | None = None
    military_rank: str | None = None
    personnel_category: PersonnelCategory | None = None
    category_revision: int = 0
    family_relation: str | None = None
    email: str | None = None
    position: str | None = None
    pz_direction: str | None = None
    department: str | None = None
    can_edit_respondent: bool = False


class DirectoryOption(BaseModel):
    value: str
    label: str


class RespondentDirectoryOptions(BaseModel):
    departments: list[DirectoryOption]
    psychologists: list[DirectoryOption]


class StaffAccessStatus(BaseModel):
    can_view_workload: bool = False
    id: UUID
    last_activity_at: datetime.datetime | None
    suspended_at: datetime.datetime | None
    deadline: datetime.datetime | None
    warning: bool


class StaffAccessEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    action: str
    occurred_at: datetime.datetime
    inactivity_days: int | None
    actor_id: UUID | None


# --- Related entity schemas ---


class UserFamilyMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    relation_type: str
    last_name: str
    first_name: str
    patronymic: str | None = None
    birth_date: datetime.date | None = None
    address: str | None = None


class UserFamilyMemberCreate(BaseModel):
    relation_type: str = Field(..., min_length=1, max_length=20)
    last_name: str = Field(..., min_length=1, max_length=30)
    first_name: str = Field(..., min_length=1, max_length=20)
    patronymic: str | None = Field(None, max_length=20)
    birth_date: datetime.date | None = None
    address: str | None = Field(None, max_length=200)
    model_config = ConfigDict(extra="forbid")


class UserFamilyMemberUpdate(BaseModel):
    relation_type: str | None = Field(None, min_length=1, max_length=20)
    last_name: str | None = Field(None, min_length=1, max_length=30)
    first_name: str | None = Field(None, min_length=1, max_length=20)
    patronymic: str | None = Field(None, max_length=20)
    birth_date: datetime.date | None = None
    address: str | None = Field(None, max_length=200)
    model_config = ConfigDict(extra="forbid")


class UserEducationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    institution: str
    graduation_date: datetime.date | None = None
    education_level: str | None = None
    speciality: str | None = None


class UserEducationCreate(BaseModel):
    institution: str = Field(..., min_length=1, max_length=100)
    graduation_date: datetime.date | None = None
    education_level: str | None = Field(None, max_length=50)
    speciality: str | None = Field(None, max_length=100)
    model_config = ConfigDict(extra="forbid")


class UserEducationUpdate(BaseModel):
    institution: str | None = Field(None, min_length=1, max_length=100)
    graduation_date: datetime.date | None = None
    education_level: str | None = Field(None, max_length=50)
    speciality: str | None = Field(None, max_length=100)
    model_config = ConfigDict(extra="forbid")


class UserCourseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    institution: str
    completion_date: datetime.date | None = None
    topic: str | None = None
    ect_hours: int | None = None


class UserCourseCreate(BaseModel):
    institution: str = Field(..., min_length=1, max_length=100)
    completion_date: datetime.date | None = None
    topic: str | None = Field(None, max_length=100)
    ect_hours: int | None = None
    model_config = ConfigDict(extra="forbid")


class UserCourseUpdate(BaseModel):
    institution: str | None = Field(None, min_length=1, max_length=100)
    completion_date: datetime.date | None = None
    topic: str | None = Field(None, max_length=100)
    ect_hours: int | None = None
    model_config = ConfigDict(extra="forbid")


class UserDisciplineResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    type: str
    date: datetime.date | None = None
    authority: str | None = None


class UserDisciplineCreate(BaseModel):
    type: str = Field(..., min_length=1, max_length=50)
    date: datetime.date | None = None
    authority: str | None = Field(None, max_length=50)
    model_config = ConfigDict(extra="forbid")


class UserDisciplineUpdate(BaseModel):
    type: str | None = Field(None, min_length=1, max_length=50)
    date: datetime.date | None = None
    authority: str | None = Field(None, max_length=50)
    model_config = ConfigDict(extra="forbid")


class UserDocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    title: str
    file_path: str
    description: str | None = None


class UserDocumentCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=50)
    file_path: str = Field(..., min_length=1)
    description: str | None = None
    model_config = ConfigDict(extra="forbid")


class UserDocumentUpdate(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=50)
    file_path: str | None = Field(None, min_length=1)
    description: str | None = None
    model_config = ConfigDict(extra="forbid")


# --- Detail Response (profile + related) ---


class UserDetailResponse(UserResponse):
    product_feedback: FeedbackCapability | None = None
    workspace_processes: bool = False
    extended_categories_enabled: bool = False
    calendar_registrar: bool = False
    can_manage_staff: bool = False
    can_review_selection: bool = False
    can_edit_rating: bool = False
    photo: str | None = None
    email: str | None = None
    position: str | None = None
    address: str | None = None
    marital_status: str | None = None
    social_accounts: str | None = None
    combat_participation: bool | None = None
    reserve_status: bool | None = None
    housing: str | None = None
    rating: str | None = None
    contract_end_date: datetime.date | None = None
    pz_direction: str | None = None

    family_members: list[UserFamilyMemberResponse] = []
    education: list[UserEducationResponse] = []
    courses: list[UserCourseResponse] = []
    disciplines: list[UserDisciplineResponse] = []
    documents: list[UserDocumentResponse] = []


# --- Profile update ---


class CategoryChange(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    revision: int = Field(ge=0)
    effective: datetime.date
    basis: str = Field(min_length=1, max_length=300)
    first_contract: bool = False


class UpdateUserProfileRequest(BaseModel):
    category_fact: CategoryChange | None = None
    family_relation: str | None = Field(None, max_length=200)
    tax_number: str | None = Field(None, max_length=10)
    last_name: str | None = Field(None, max_length=30)
    first_name: str | None = Field(None, max_length=20)
    patronymic: str | None = Field(None, max_length=20)
    photo: str | None = None
    birth_date: datetime.date | None = None
    phone: str | None = Field(None, max_length=30)
    email: str | None = Field(None, max_length=50)
    military_rank: str | None = Field(None, max_length=50)
    position: str | None = Field(None, max_length=200)
    address: str | None = Field(None, max_length=200)
    marital_status: str | None = Field(None, max_length=100)
    social_accounts: str | None = Field(None, max_length=200)
    combat_participation: bool | None = None
    reserve_status: bool | None = None
    housing: str | None = Field(None, max_length=50)
    rating: str | None = Field(None, max_length=5)
    contract_end_date: datetime.date | None = None
    pz_direction: str | None = Field(None, max_length=50)
    personnel_category: PersonnelCategory | None = None
    department: str | None = Field(None, max_length=160)

    @field_validator("department", mode="before")
    @classmethod
    def clean_department(cls, value):
        if isinstance(value, str):
            return normalize("NFC", " ".join(value.split())) or None
        return value

    model_config = ConfigDict(extra="forbid")


# --- Password change ---


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str

    model_config = ConfigDict(extra="forbid")


# --- Birthdays ---


class BirthdayEntry(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    username: str
    last_name: str | None = None
    first_name: str | None = None
    patronymic: str | None = None
    military_rank: str | None = None
    birth_date: datetime.date
    birthday_on: datetime.date
    days_until: int


# --- Pagination (existing) ---


class UsersPaginationResponse(Pagination[UserResponse]):
    model_config = ConfigDict(from_attributes=True)
    pass


class UsersPaginationParams(PaginationParams):
    managed_staff: bool = False
    id: UUID | None = None
    username: str | None = None
    username__search: str | None = None
    # пошук по ПІБ, логіну та ІПН одночасно — психолог шукає людину за прізвищем
    search: str | None = None
    role: UserRole | None = None
    is_active: bool | None = None
    is_archived: bool | None = None
    personnel_category: PersonnelCategory | None = None
    departments: list[Annotated[str, Field(min_length=1, max_length=480)]] = Field(
        default_factory=list, max_length=30
    )
    psychologist_ids: list[UUID] = Field(default_factory=list, max_length=30)
    without_psychologist: bool = False


# --- Create ---


class RespondentRegistration(BaseModel):
    request_id: UUID
    profile: UpdateUserProfileRequest

    model_config = ConfigDict(extra="forbid")


class CreateUserRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)
    role: UserRole = UserRole.respondent
    registration: RespondentRegistration | None = None

    model_config = ConfigDict(extra="forbid")


# --- Psychologist workload ---


class WorkloadParams(BaseModel):
    date_from: datetime.date | None = None
    date_to: datetime.date | None = None
    sort: str = Field("date_desc", pattern="^(date_desc|date_asc|activity_type)$")


class WorkloadItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    item_type: str
    date: datetime.date
    activity_type: str | None
    respondent_name: str | None
    summary: str | None


class WorkloadResponse(BaseModel):
    total: int
    items: list[WorkloadItem]


# --- Закріплення психолога за респондентом ---


class AssignmentScope(StrEnum):
    """Напрями, на які поширюється закріплення (Інструкція: ППВ, ППсП, ПсС)."""

    PPV = "ppv"
    PPSP = "ppsp"
    PSS = "pss"


class AssignmentUserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    last_name: str | None = None
    first_name: str | None = None
    patronymic: str | None = None
    military_rank: str | None = None


class CreateAssignmentRequest(BaseModel):
    request_id: UUID | None = None
    expected: dict[UUID, int] | None = None
    respondent_id: UUID
    psychologist_id: UUID
    start_date: datetime.date
    end_date: datetime.date | None = None
    scopes: list[AssignmentScope] = Field(..., min_length=1)
    reason: str | None = Field(None, max_length=1000)

    model_config = ConfigDict(extra="forbid")


class UpdateAssignmentRequest(BaseModel):
    expected_revision: int | None = Field(None, ge=0)
    end_date: datetime.date | None = None
    scopes: list[AssignmentScope] | None = Field(None, min_length=1)
    reason: str | None = Field(None, max_length=1000)
    is_active: bool | None = None

    model_config = ConfigDict(extra="forbid")


class AssignmentResponse(BaseModel):
    revision: int = 0
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    respondent: AssignmentUserResponse
    psychologist: AssignmentUserResponse
    assigned_by: AssignmentUserResponse | None
    start_date: datetime.date
    end_date: datetime.date | None
    scopes: list[str]
    reason: str | None
    is_active: bool
    created_at: datetime.datetime
    updated_at: datetime.datetime


class DeletionProtocol(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    number: str = Field(min_length=1, max_length=100)
    signed_on: datetime.date
    commission: str = Field(min_length=1, max_length=2000)
    scan: str = Field(min_length=1, max_length=14_000_000)
