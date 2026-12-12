from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.api.modules.care.schema import Input, Short
from app.api.modules.testing.schema import (
    CreateInterviewProtocolRequest,
    CreatePpvCertificateRequest,
    CreatePpvProtocolRequest,
)

Kind = Literal[
    "event", "result", "attempt", "assessment", "interview", "certificate", "protocol"
]
FileKind = Literal[
    "referral",
    "consent",
    "representative",
    "autobiography",
    "questionnaire",
    "examination",
    "interview",
    "certificate",
    "signed_final",
    "signed_stage",
    "external_conclusion",
    "protocol",
    "other",
]


class Referral(Input):
    source: Short = ""
    number: Short = ""
    dated: date | None = None
    description: Short = ""
    by_phone: bool = False


class Create(Input):
    respondent_id: UUID
    previous_id: UUID | None = None
    referral: Referral


class Command(Input):
    request_id: UUID
    revision: int = Field(ge=1)


class Update(Command):
    referral: Referral


class Decision(Command):
    action: Literal[
        "consent",
        "refuse",
        "withdraw",
        "pause",
        "resume",
        "stage",
        "close",
        "transfer",
        "minutes",
        "repeat_basis",
        "annual_review",
        "outgoing_referral",
    ]
    occurred: date
    basis: Short = ""
    recording: Literal["agreed", "declined", "unrecorded"] = "unrecorded"
    document_id: UUID | None = None
    signatories: list[Short] = Field(default_factory=list, max_length=30)
    conflicts_checked: bool = False
    review_outcome: Literal["allow", "stop"] | None = None
    review_note: str = Field("", max_length=100)
    checked_version: str | None = Field(None, pattern="^[a-f0-9]{64}$")
    documents_checked: bool = False
    activity_checked: bool = False
    recipient: Short = ""


class Attach(Command):
    kind: Kind
    material_id: UUID


class NewInterview(Command):
    kind: Literal["interview"]
    payload: CreateInterviewProtocolRequest


class NewCertificate(Command):
    kind: Literal["certificate"]
    payload: CreatePpvCertificateRequest


class NewProtocol(Command):
    kind: Literal["protocol"]
    payload: CreatePpvProtocolRequest


NewMaterial = Annotated[NewInterview | NewCertificate | NewProtocol, Field(discriminator="kind")]


class Move(Attach):
    target_id: UUID
    target_revision: int = Field(ge=1)
    basis: Short = Field(min_length=1)


REGISTERED_FORMS = frozenset({"certificate", "signed_final", "signed_stage"})


class Upload(Command):
    kind: FileKind
    title: Short = Field(min_length=1)
    number: Short = ""
    pages: int = Field(ge=1, le=9999)
    issued: date
    recipient: Short = ""
    registrar_id: UUID | None = None
    source_certificate_id: UUID | None = None
    origin_unit: Short = ""
    examined_activity: Short = ""
    issued_by: Short = ""
    scan: str = Field(min_length=1, max_length=13981016)

    @model_validator(mode="after")
    def check_issue(self):
        if self.kind == "external_conclusion" and not self.origin_unit:
            raise ValueError("Для попереднього висновку вкажіть джерело")
        if self.kind != "external_conclusion" and (
            self.origin_unit or self.issued_by or self.examined_activity
        ):
            raise ValueError(
                "Джерело попереднього висновку стосується зовнішнього документа"
            )
        if self.kind in REGISTERED_FORMS and not (
            self.registrar_id and self.recipient and not self.number
        ):
            raise ValueError("Для передання довідки вкажіть діловода й отримувача")
        if self.kind not in REGISTERED_FORMS and self.registrar_id:
            raise ValueError("Реєстрація призначена для довідок")
        return self


class Register(Input):
    request_id: UUID
    number: Short = Field(min_length=1)
    registered: date
