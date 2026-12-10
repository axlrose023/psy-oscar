from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.api.modules.events.enums import ActivityType


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class TemplateRequest(Strict):
    name: str = Field(min_length=1, max_length=200)
    version_ids: list[UUID] = Field(min_length=1, max_length=20)

    @field_validator("version_ids")
    @classmethod
    def unique(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("Одна редакція може входити до набору лише один раз")
        return ids


class AssessmentChoice(Strict):
    version_id: UUID
    norm_group: str | None = Field(default=None, max_length=80)


class AssignAssessment(Strict):
    request_id: UUID
    respondent_id: UUID
    name: str = Field(min_length=1, max_length=200)
    event_id: UUID | None = None
    activity_type: ActivityType = ActivityType.PPV
    items: list[AssessmentChoice] = Field(min_length=1, max_length=20)
    save_template: bool = False

    @model_validator(mode="after")
    def unique(self):
        if len({i.version_id for i in self.items}) != len(self.items):
            raise ValueError("Не додавайте одну редакцію двічі")
        return self


class UpdateAssessment(Strict):
    revision: int = Field(ge=0)
    conclusion: str | None = Field(default=None, max_length=5000)
    materials: dict[Literal["interview", "certificate", "protocol"], UUID] = Field(
        default_factory=dict
    )


class AdvanceAssessment(Strict):
    # A lost response may be retried; an obsolete request must never skip another test.
    attempt_id: UUID
