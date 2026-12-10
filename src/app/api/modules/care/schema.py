from datetime import date, time
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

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


class VisitNotes(Input):
    service: Literal["consultation", "express", "assessment"] = "consultation"
    place: Short = ""
    actual_specialist: Short = ""
    basis: Literal["", "self", "referral", "psychologist"] = ""
    basis_detail: Short = ""
    referral_date: date | None = None
    referral_number: Short = ""
    observation: Note = ""
    intervention: Note = ""
    circumstances: Note = ""
    conclusion: Note = ""
    recommendation: Note = ""
    homework: Note = ""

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
    consent: Literal["given", "declined", "withdrawn"]
    consent_date: date
    coordination: Short = ""
    video_consent: bool = False
    additional_specialist: Short = ""
    outcome: Note = ""
    state: Literal["active", "completed", "declined"] = "active"

    @model_validator(mode="after")
    def validate_state(self):
        if self.consent_date > date.today() or not self.request:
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
