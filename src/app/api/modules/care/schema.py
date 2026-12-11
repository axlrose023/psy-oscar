from datetime import date, time
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.api.common.dates import kyiv_day

Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Appointment(Input):
    request_id: UUID
    date: date
    start_time: time | None = None
    end_time: time | None = None
    previous_id: UUID | None = None

    @model_validator(mode="after")
    def times(self):
        if (
            bool(self.start_time) != bool(self.end_time)
            or self.start_time
            and self.start_time >= self.end_time
        ):
            raise ValueError("Вкажіть початок і пізніший час завершення")
        return self


class CareAppointment(Appointment):
    plan_id: UUID | None = None
    control_reason: Short = ""


class OutgoingReferral(Input):
    id: UUID | None = None
    issued_on: date
    kind: Literal["psychologist", "psychiatrist", "examination", "other"]
    recipient: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]


class VisitBasis(Input):
    basis: Literal["", "self", "referral", "psychologist"] = ""
    basis_detail: Short = ""
    referral_date: date | None = None
    referral_number: Short = ""

    @model_validator(mode="after")
    def valid_basis(self):
        if self.basis and not self.basis_detail:
            raise ValueError("Уточніть підставу звернення")
        if self.basis == "referral" and not (
            self.referral_date and self.referral_number
        ):
            raise ValueError("Вкажіть назву, дату й номер направлення")
        if self.basis != "referral" and (self.referral_date or self.referral_number):
            raise ValueError("Реквізити документа належать до направлення")
        return self


class RegisterBasis(VisitBasis):
    revision: int = Field(ge=0)


class VisitNotes(VisitBasis):
    outgoing_referral: OutgoingReferral | None = None
    service: Literal["consultation", "express", "assessment"] = "consultation"
    place: Short = ""
    actual_specialist: Short = ""
    observation: Note = ""
    intervention: Note = ""
    circumstances: Note = ""
    conclusion: Note = ""
    recommendation: Note = ""
    homework: Note = ""


class VisitUpdate(Input):
    revision: int = Field(ge=0)
    notes: VisitNotes
    complete: bool = False
    correction: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=500)
    ] = ""


class PlanNotes(Input):
    request: Note
    goals: Note = ""
    indicators: Note = ""
    formulation: Note = ""
    prevention: Note = ""
    supervision: Note = ""
    supervision_on: date | None = None
    diagnostics_status: Literal["unspecified", "not_performed", "selected"] = (
        "unspecified"
    )
    result_ids: list[UUID] = Field(default_factory=list, max_length=100)
    consent: Literal["given", "declined", "withdrawn"]
    consent_date: date
    coordination: Short = ""
    video_consent: bool = False
    additional_specialist: Short = ""
    outcome: Note = ""
    state: Literal["active", "completed", "declined"] = "active"

    @model_validator(mode="after")
    def validate_state(self):
        if (
            bool(self.supervision) != bool(self.supervision_on)
            or self.supervision_on
            and self.supervision_on > kyiv_day()
        ):
            raise ValueError("Для запису супервізії вкажіть дату та підставу")
        if bool(self.result_ids) != (self.diagnostics_status == "selected") or len(
            set(self.result_ids)
        ) != len(self.result_ids):
            raise ValueError("Перевірте вибрані результати діагностики")
        if self.consent_date > kyiv_day() or not self.request:
            raise ValueError("Перевірте дату згоди та запит")
        if self.consent != "given" and (
            self.state != "declined" or self.coordination or self.video_consent
        ):
            raise ValueError("За відсутності згоди завершіть план без дозволів")
        if self.consent == "given" and (
            self.state == "declined" or not self.goals or not self.indicators
        ):
            raise ValueError("Вкажіть цілі та ознаки змін для погодженого плану")
        if self.state == "completed" and not self.outcome:
            raise ValueError("Запишіть результат завершення плану")
        return self


class PlanUpdate(Input):
    revision: int = Field(ge=0)
    notes: PlanNotes


class ContactRelease(Input):
    event_id: UUID
    revision: int = Field(ge=1)
    fields: set[
        Literal["observation", "goals", "intervention", "conclusion", "homework"]
    ]


class PrepareHandover(Input):
    revision: int = Field(ge=1)
    request_id: UUID
    recipient_id: UUID
    contacts: list[ContactRelease] = Field(min_length=1, max_length=200)


class SendCertificate(Input):
    registrar_id: UUID
    revision: int = Field(ge=1)


class Registration(Input):
    request_id: UUID
    revision: int = Field(ge=1)
    number: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    recipient: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]
    registered_on: date
    scan: str = Field(min_length=1, max_length=13981016)
