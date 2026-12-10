from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.api.modules.care.schema import Input, Note, Short


class PeriodEdit(Input):
    revision: int = Field(ge=0)
    enrolled: date | None = Field(default=None, le=date(9998, 12, 31))
    basis: Short = ""
    first_contract: bool = True
    closed: bool = False

    @model_validator(mode="after")
    def effective_date(self):
        if self.enrolled and not self.basis:
            raise ValueError("Укажіть джерело дати зарахування")
        return self


class StageNotes(Input):
    interview: Note = ""
    interview_day: date | None = None
    diagnostics: Note = ""
    observation: Note = ""
    manager: Short = ""
    manager_date: date | None = None
    evaluation: Note = ""
    materials: Note = ""
    recommendation: Note = ""
    verdict: Literal[
        "",
        "добре",
        "задовільно",
        "потребує додаткового часу для успішної адаптації",
        "не адаптувався",
    ] = ""
    first_day: date | None = None
    last_day: date | None = None

    @model_validator(mode="after")
    def consistent(self):
        if self.evaluation and not (self.manager and self.manager_date):
            raise ValueError("Укажіть джерело й дату оцінки керівника")
        if self.first_day and self.last_day and self.last_day < self.first_day:
            raise ValueError("Перевірте фактичний період")
        return self


class StageEdit(Input):
    revision: int = Field(ge=0)
    finish: bool = False
    notes: StageNotes


class Extra(Input):
    revision: int = Field(ge=1)
    reason: Short = Field(min_length=1)
    starts: date
    ends: date

    @model_validator(mode="after")
    def window(self):
        if self.ends < self.starts:
            raise ValueError("Перевірте строки етапу")
        return self


class Scan(Input):
    request_id: UUID
    revision: int = Field(ge=1)
    recipient: Short = Field(min_length=1)
    registrar_id: UUID
    scan: str = Field(min_length=1, max_length=13981016)


class Issue(Input):
    scan_id: UUID
    request_id: UUID
    revision: int = Field(ge=1)
    recipient: Short = Field(min_length=1)
    number: Short = Field(min_length=1)
    issued: date
