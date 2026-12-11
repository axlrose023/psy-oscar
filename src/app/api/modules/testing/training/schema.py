from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.api.modules.testing.workflow.schema import Strict


class PlanRequest(Strict):
    year: int = Field(ge=2000, le=2200)
    unit: str = Field(min_length=1, max_length=200)
    topic: str = Field(min_length=1, max_length=300)
    unit_minutes: int | None = Field(default=None, ge=1, le=1440)
    planned_units: Decimal = Field(gt=0, le=100000, max_digits=8, decimal_places=2)


class Attendance(Strict):
    respondent_id: UUID
    status: Literal["planned", "present", "absent"]
    credited_units: Decimal | None = Field(
        default=None, ge=0, le=100000, max_digits=8, decimal_places=2
    )
    result: str | None = Field(default=None, max_length=1500)

    @model_validator(mode="after")
    def credit(self):
        if self.status != "present" and self.credited_units not in (None, Decimal(0)):
            raise ValueError("Години можна зарахувати лише присутньому учаснику")
        return self


class UpdatePlan(PlanRequest):
    revision: int = Field(ge=0)


class RecordRequest(Strict):
    revision: int = Field(ge=0)
    plan_id: UUID | None = None
    unit: str = Field(min_length=1, max_length=200)
    topic: str = Field(min_length=1, max_length=300)
    method: str = Field(min_length=1, max_length=200)
    location: str = Field(min_length=1, max_length=200)
    leader_id: UUID | None = None
    leader_name: str = Field(min_length=1, max_length=200)
    unit_minutes: int | None = Field(default=None, ge=1, le=1440)
    planned_units: Decimal = Field(gt=0, le=100000, max_digits=8, decimal_places=2)
    actual_units: Decimal | None = Field(
        default=None, ge=0, le=100000, max_digits=8, decimal_places=2
    )
    session_kind: Literal["training", "lesson", "other"] | None = None
    civilian_count: int | None = Field(None, ge=0, le=100000)
    attendance: list[Attendance] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def credits(self):
        if len({a.respondent_id for a in self.attendance}) != len(self.attendance):
            raise ValueError("Учасника вказано двічі")
        for item in self.attendance:
            if item.credited_units is not None and (
                self.actual_units is None or item.credited_units > self.actual_units
            ):
                raise ValueError(
                    "Зараховані години не можуть перевищувати фактичні години заняття"
                )
        return self
