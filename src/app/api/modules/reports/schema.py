from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.api.modules.care.schema import Input, Short
from app.api.modules.events.enums import ActivityType

Section = Literal[
    "events",
    "visits",
    "recovery",
    "tests",
    "interviews",
    "adaptation",
    "documents",
    "training",
    "screening",
]
LABELS = {
    "recovery": "Відновлювальні зустрічі",
    "events": "Заходи календаря",
    "visits": "Прийоми",
    "tests": "Результати методик",
    "interviews": "Бесіди",
    "adaptation": "Етапи адаптації",
    "documents": "Документи",
    "training": "Заняття ППсП",
    "screening": "Групові протоколи",
}


class ReportFilter(Input):
    scope: Literal["person", "psychologist", "unit", "centre"]
    start: date
    end: date
    person: UUID | None = None
    psychologist: UUID | None = None
    unit: Short | None = None
    unknown_unit: bool = False
    direction: ActivityType | None = None
    directions: list[ActivityType] | None = Field(
        default=None,
        max_length=len(ActivityType),
        exclude_if=lambda value: value is None,
    )
    sections: list[Section] = Field(default_factory=lambda: list(LABELS), min_length=1)

    @model_validator(mode="after")
    def valid_scope(self):
        if self.end < self.start or len(set(self.sections)) != len(self.sections):
            raise ValueError("Перевірте період і склад звіту")
        if (self.scope == "person") != bool(self.person) or (
            self.psychologist and self.scope != "psychologist"
        ):
            raise ValueError("Перевірте обрану область звіту")
        if (self.scope == "unit") != bool(self.unit or self.unknown_unit) or (
            self.unit and self.unknown_unit
        ):
            raise ValueError("Оберіть підрозділ або записи без підрозділу")
        if self.directions:
            if self.direction:
                raise ValueError("Укажіть один спосіб вибору напрямів")
            directions = sorted(set(self.directions))
            if len(directions) == 1:
                self.direction = directions[0]
                self.directions = None
            else:
                self.directions = directions
        else:
            self.directions = None
        return self

    @property
    def selected_directions(self) -> tuple[ActivityType, ...]:
        if self.directions:
            return tuple(self.directions)
        return (self.direction,) if self.direction else ()

    def includes_direction(self, *directions: str) -> bool:
        selected = self.selected_directions
        return not selected or any(direction in selected for direction in directions)


class SummaryPrint(Input):
    filters: ReportFilter
    version: str = Field(pattern="^[0-9a-f]{64}$")


class Issue(SummaryPrint):
    number: Short = Field(min_length=1, max_length=100)
    recipient: Short = Field(min_length=1)
    previous_id: UUID | None = None
    reason: Short = ""

    @model_validator(mode="after")
    def correction(self):
        if bool(self.previous_id) != bool(self.reason):
            raise ValueError("Для нової редакції вкажіть підставу")
        return self
