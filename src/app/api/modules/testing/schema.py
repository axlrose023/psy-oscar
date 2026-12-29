import datetime
from typing import Literal
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_validator

from app.api.common.schema import Pagination, PaginationParams
from app.api.modules.events.enums import ActivityType
from app.api.modules.testing.enums import MethodicCategory, PpvVerdict

# --- Nested ---


class TestResultUserResponse(BaseModel):
    """Коротка картка людини — ПІБ, а не логін (Інструкція оперує ПІБ та званням)."""

    model_config = ConfigDict(from_attributes=True)
    id: UUID
    username: str
    last_name: str | None = None
    first_name: str | None = None
    patronymic: str | None = None
    military_rank: str | None = None
    birth_date: datetime.date | None = None


# --- Methodic ---


class CreateMethodicRequest(BaseModel):
    name: str = Field(..., max_length=300)
    short_name: str | None = Field(None, max_length=50)
    category: MethodicCategory
    scales: list[str] | None = None

    model_config = ConfigDict(extra="forbid")


class UpdateMethodicRequest(BaseModel):
    name: str | None = Field(None, max_length=300)
    short_name: str | None = Field(None, max_length=50)
    category: MethodicCategory | None = None
    scales: list[str] | None = None
    is_active: bool | None = None

    model_config = ConfigDict(extra="forbid")


class MethodicResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    short_name: str | None
    category: MethodicCategory
    scales: list[str] | None
    is_active: bool
    manual_test_restriction: str | None = None
    manual_result_hold: str | None = None


# --- TestResult ---


class CreateTestResultRequest(BaseModel):
    respondent_id: UUID
    event_id: UUID | None = None
    methodic_id: UUID
    test_date: datetime.date
    activity_type: ActivityType = ActivityType.PPV
    scale_results: dict[str, str] | None = None
    is_valid: bool | None = None
    validity_assessment: Literal["valid", "invalid", "not_evaluated"] | None = None
    notes: str | None = Field(None, max_length=1500)

    model_config = ConfigDict(extra="forbid")


class PaperScalesRequest(CreateTestResultRequest):
    request_id: UUID
    scan: str = Field(min_length=8, max_length=14_000_000)


class UpdateTestResultRequest(BaseModel):
    event_id: UUID | None = None
    methodic_id: UUID | None = None
    test_date: datetime.date | None = None
    activity_type: ActivityType | None = None
    scale_results: dict[str, str] | None = None
    is_valid: bool | None = None
    validity_assessment: Literal["valid", "invalid", "not_evaluated"] | None = None
    notes: str | None = Field(None, max_length=1500)

    model_config = ConfigDict(extra="forbid")


class TestResultResponse(BaseModel):
    source_mode: str | None = None
    questionnaire_version: str | None = None
    scan_type: str | None = None
    attempt_id: UUID | None = None
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    respondent: TestResultUserResponse
    psychologist: TestResultUserResponse
    event_id: UUID | None
    event_start_time: datetime.time | None = None
    event_is_visit: bool | None = None
    methodic: MethodicResponse
    test_date: datetime.date
    activity_type: ActivityType
    scale_results: dict[str, str] | None = Field(
        validation_alias=AliasChoices("public_scales", "scale_results")
    )
    is_valid: bool | None
    validity: str = "not_evaluated"
    record_kind: str | None = None
    record_warning: str | None = None
    manual_scale_basis: list[str] | None = None
    specialist_status: str | None = None
    validity_flags: list[str] | None = None
    notes: str | None
    created_at: datetime.datetime
    updated_at: datetime.datetime

    @model_validator(mode="after")
    def compatibility_validity(self):
        self.is_valid = {"manual_valid": True, "manual_invalid": False}.get(self.validity)
        return self


# --- Pagination ---


class TestResultsPaginationParams(PaginationParams):
    invalid_only: bool = False
    test_date__gte: datetime.date | None = None
    test_date__lte: datetime.date | None = None
    activity_type: ActivityType | None = None
    for_report: bool = False
    respondent_id: UUID | None = None
    psychologist_id: UUID | None = None
    methodic_id: UUID | None = None
    event_id: UUID | None = None
    # true — лише власні записи; за замовчуванням історія респондента видима всім психологам
    mine: bool = False


class TestResultsPaginationResponse(Pagination[TestResultResponse]):
    model_config = ConfigDict(from_attributes=True)


# --- InterviewProtocol ---


class CreateInterviewProtocolRequest(BaseModel):
    respondent_id: UUID
    event_id: UUID | None = None
    interview_date: datetime.date
    activity_type: ActivityType = ActivityType.PPV
    questions: str | None = Field(None, max_length=5000)
    observations: str | None = Field(None, max_length=1500)
    conclusion: str | None = Field(None, max_length=5000)

    model_config = ConfigDict(extra="forbid")


class UpdateInterviewProtocolRequest(BaseModel):
    event_id: UUID | None = None
    interview_date: datetime.date | None = None
    activity_type: ActivityType | None = None
    questions: str | None = Field(None, max_length=5000)
    observations: str | None = Field(None, max_length=1500)
    conclusion: str | None = Field(None, max_length=5000)

    model_config = ConfigDict(extra="forbid")


class InterviewProtocolResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    respondent: TestResultUserResponse
    psychologist: TestResultUserResponse
    event_id: UUID | None
    interview_date: datetime.date
    activity_type: ActivityType
    questions: str | None
    observations: str | None
    conclusion: str | None
    created_at: datetime.datetime
    updated_at: datetime.datetime


class InterviewProtocolsPaginationParams(PaginationParams):
    interview_date: datetime.date | None = None
    respondent_id: UUID | None = None
    psychologist_id: UUID | None = None
    event_id: UUID | None = None
    mine: bool = False


class InterviewProtocolsPaginationResponse(Pagination[InterviewProtocolResponse]):
    model_config = ConfigDict(from_attributes=True)


# --- PpvCertificate ---


class CreatePpvCertificateRequest(BaseModel):
    respondent_id: UUID
    event_id: UUID | None = None
    interview_id: UUID | None = None
    certificate_date: datetime.date
    basis_and_purpose: str | None = Field(None, max_length=5000)
    psychological_portrait: str | None = Field(None, max_length=5000)
    contraindications: str | None = Field(None, max_length=3000)
    verdict: PpvVerdict
    recommended_activity: str | None = Field(None, max_length=300)
    legal_reference: str | None = Field(None, max_length=3000)
    recommendations: str | None = Field(None, max_length=3000)
    is_repeat: bool = False
    previous_certificate_id: UUID | None = None
    commission_decision: str | None = Field(None, max_length=3000)

    model_config = ConfigDict(extra="forbid")


class UpdatePpvCertificateRequest(BaseModel):
    event_id: UUID | None = None
    interview_id: UUID | None = None
    certificate_date: datetime.date | None = None
    basis_and_purpose: str | None = Field(None, max_length=5000)
    psychological_portrait: str | None = Field(None, max_length=5000)
    contraindications: str | None = Field(None, max_length=3000)
    verdict: PpvVerdict | None = None
    recommended_activity: str | None = Field(None, max_length=300)
    legal_reference: str | None = Field(None, max_length=3000)
    recommendations: str | None = Field(None, max_length=3000)
    is_repeat: bool | None = None
    previous_certificate_id: UUID | None = None
    commission_decision: str | None = Field(None, max_length=3000)

    model_config = ConfigDict(extra="forbid")


class PreviousCertificateResponse(BaseModel):
    """Короткий опис попередньої довідки — Інструкція вимагає вказувати її висновок."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    certificate_date: datetime.date
    verdict: PpvVerdict
    recommended_activity: str | None


class LinkedInterviewResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    interview_date: datetime.date


class PpvCertificateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    respondent: TestResultUserResponse
    psychologist: TestResultUserResponse
    event_id: UUID | None
    interview_id: UUID | None
    certificate_date: datetime.date
    basis_and_purpose: str | None
    psychological_portrait: str | None
    contraindications: str | None
    verdict: PpvVerdict
    recommended_activity: str | None
    legal_reference: str | None
    recommendations: str | None
    is_repeat: bool
    previous_certificate_id: UUID | None
    previous_certificate: PreviousCertificateResponse | None = None
    interview: LinkedInterviewResponse | None = None
    commission_decision: str | None
    created_at: datetime.datetime
    updated_at: datetime.datetime


class PpvCertificatesPaginationParams(PaginationParams):
    certificate_date: datetime.date | None = None
    respondent_id: UUID | None = None
    psychologist_id: UUID | None = None
    event_id: UUID | None = None
    mine: bool = False


class PpvCertificatesPaginationResponse(Pagination[PpvCertificateResponse]):
    model_config = ConfigDict(from_attributes=True)


# --- Respondent dossier ---


class RespondentDossierResponse(BaseModel):
    """Уся історія ППВ однієї людини на одному екрані + індикатор строку дії висновку.

    Інструкція: направлення на ППВ не здійснюється протягом терміну дії довідки,
    а якщо строк не завершився — записи блокуються до перевірки психологом рівня 1.
    """

    respondent: TestResultUserResponse
    test_results: list[TestResultResponse]
    interviews: list[InterviewProtocolResponse]
    certificates: list[PpvCertificateResponse]
    protocols: list["PpvProtocolResponse"] = []
    totals: dict[str, int] = Field(default_factory=dict)

    last_certificate_date: datetime.date | None = None
    last_certificate_verdict: PpvVerdict | None = None
    # скільки днів лишилось до кінця річного строку дії висновку; None — довідок немає
    days_until_ppv_expiry: int | None = None
    ppv_locked: bool = False
    can_view_care: bool = False
    can_open_selection: bool = False
    can_view_summary: bool = False
    can_view_testing_report: bool = False
    can_assign_questionnaires: bool = False


# --- History ---


class TestResultHistoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    description: str | None
    created_at: datetime.datetime
    changed_by: TestResultUserResponse | None


class InterviewProtocolHistoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    description: str | None
    created_at: datetime.datetime
    changed_by: TestResultUserResponse | None


class PpvCertificateHistoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    description: str | None
    created_at: datetime.datetime
    changed_by: TestResultUserResponse | None


# --- Протокол ППВ (додаток 10) ---


class ProtocolItem(BaseModel):
    """Одна позиція опису комплектності: чи зібрано і примітка."""

    present: bool = False
    note: str | None = Field(None, max_length=500)

    model_config = ConfigDict(extra="forbid")


class CreatePpvProtocolRequest(BaseModel):
    respondent_id: UUID
    certificate_id: UUID | None = None
    protocol_date: datetime.date
    items: dict[str, ProtocolItem] | None = None
    media_file_name: str | None = Field(None, max_length=300)
    media_computer_number: str | None = Field(None, max_length=100)
    additional_info: str | None = Field(None, max_length=3000)

    model_config = ConfigDict(extra="forbid")


class UpdatePpvProtocolRequest(BaseModel):
    certificate_id: UUID | None = None
    protocol_date: datetime.date | None = None
    items: dict[str, ProtocolItem] | None = None
    media_file_name: str | None = Field(None, max_length=300)
    media_computer_number: str | None = Field(None, max_length=100)
    additional_info: str | None = Field(None, max_length=3000)

    model_config = ConfigDict(extra="forbid")


class PpvProtocolResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    respondent: TestResultUserResponse
    psychologist: TestResultUserResponse
    certificate_id: UUID | None
    certificate: PreviousCertificateResponse | None = None
    protocol_date: datetime.date
    items: dict[str, ProtocolItem] | None
    media_file_name: str | None
    media_computer_number: str | None
    additional_info: str | None
    created_at: datetime.datetime
    updated_at: datetime.datetime


class PpvProtocolsPaginationParams(PaginationParams):
    respondent_id: UUID | None = None
    psychologist_id: UUID | None = None
    mine: bool = False


class PpvProtocolsPaginationResponse(Pagination[PpvProtocolResponse]):
    model_config = ConfigDict(from_attributes=True)


class PpvProtocolHistoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    description: str | None
    created_at: datetime.datetime
    changed_by: TestResultUserResponse | None
