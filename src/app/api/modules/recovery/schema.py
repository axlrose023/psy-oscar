from uuid import UUID

from pydantic import Field, model_validator

from app.api.modules.care.schema import Input, Note, Short


class RecoveryInput(Input):
    revision: int = Field(ge=0)
    decompression: bool | None = None
    method: Short = ""
    minutes: int | None = Field(default=None, ge=1, le=1440)
    observation: Note = ""
    conclusion: Note = ""
    recommendation: Note = ""
    confirmed: list[UUID] = Field(default_factory=list, max_length=1000)
    reason: Short = ""

    @model_validator(mode="after")
    def unique_people(self):
        if len(set(self.confirmed)) != len(self.confirmed):
            raise ValueError("Учасник повторюється")
        return self


class RecoveryCorrection(RecoveryInput):
    actual_count: int | None = Field(default=None, ge=0)
