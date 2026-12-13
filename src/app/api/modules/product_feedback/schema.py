import re
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import UUID4, BaseModel, ConfigDict, Field, field_validator


class FeedbackModule(StrEnum):
    ppv = "ppv"
    ppsp = "ppsp"
    support = "support"
    people = "people"
    adaptation = "adaptation"
    planning = "planning"
    testing = "testing"
    reports = "reports"
    tasks = "tasks"
    recovery = "recovery"


class FeedbackCapability(BaseModel):
    can_send: bool = False
    can_read: bool = False
    binding: str | None = None


class FeedbackSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: UUID4
    binding: str = Field(pattern=r"^[0-9a-f]{64}$")
    module: FeedbackModule | None = None
    message: str = Field(min_length=1, max_length=3000)

    @field_validator("message", mode="before")
    @classmethod
    def strip_message(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("message")
    @classmethod
    def check_message(cls, value: str) -> str:
        if re.search(
            r"https?\s*:|www\.|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[\x00\ud800-\udfff]",
            value,
            re.IGNORECASE,
        ):
            raise ValueError("Приберіть посилання, ідентифікатори та сторонні символи.")
        return value


class FeedbackReceipt(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    created_at: datetime


class FeedbackItem(FeedbackReceipt):
    module: FeedbackModule | None
    message: str


class FeedbackPage(BaseModel):
    items: list[FeedbackItem]
    next_cursor: UUID | None
