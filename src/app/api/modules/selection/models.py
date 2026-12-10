"""Administrative referral files. Existing examination records retain their owners."""

from datetime import date
from uuid import UUID

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    ForeignKey,
    LargeBinary,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class SelectionCase(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "selection_cases"

    respondent_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    previous_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("selection_cases.id", ondelete="RESTRICT")
    )
    opened: Mapped[date] = mapped_column(Date, index=True)
    state: Mapped[str]
    stage: Mapped[int]
    revision: Mapped[int]
    referral: Mapped[dict] = mapped_column(JSON)
    consent: Mapped[dict] = mapped_column(JSON)


class CaseEntry(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "selection_entries"
    case_id: Mapped[UUID] = mapped_column(
        ForeignKey("selection_cases.id", ondelete="RESTRICT"), index=True
    )
    author_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    action: Mapped[str]
    occurred: Mapped[date] = mapped_column(Date)
    request_data: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int]


class CaseMaterial(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "selection_materials"
    __table_args__ = (
        CheckConstraint(
            " + ".join(
                f"(CASE WHEN {field}_id IS NULL THEN 0 ELSE 1 END)"
                for field in (
                    "event",
                    "interview",
                    "result",
                    "assessment",
                    "attempt",
                    "certificate",
                    "protocol",
                )
            )
            + " = 1",
            name="selection_single_material",
        ),
    )
    case_id: Mapped[UUID] = mapped_column(
        ForeignKey("selection_cases.id", ondelete="RESTRICT"), index=True
    )
    event_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), unique=True
    )
    interview_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("interview_protocols.id", ondelete="RESTRICT"), unique=True
    )
    result_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("test_results.id", ondelete="RESTRICT"), unique=True
    )
    assessment_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessments.id", ondelete="RESTRICT"), unique=True
    )
    attempt_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"), unique=True
    )
    certificate_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("ppv_certificates.id", ondelete="RESTRICT"), unique=True
    )
    protocol_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("ppv_protocols.id", ondelete="RESTRICT"), unique=True
    )


class CaseFile(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "selection_files"
    __table_args__ = (UniqueConstraint("case_id", "kind", "number"),)
    case_id: Mapped[UUID] = mapped_column(
        ForeignKey("selection_cases.id", ondelete="RESTRICT"), index=True
    )
    kind: Mapped[str]
    title: Mapped[str]
    number: Mapped[str | None]
    pages: Mapped[int]
    issued: Mapped[date]
    recipient: Mapped[str]
    mime: Mapped[str]
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class CaseRegistration(Base, UUID7IDMixin, DateTimeMixin):
    """One signed packet is addressed to one clerk. Recording its number preserves its bytes."""

    __tablename__ = "selection_registrations"
    file_id: Mapped[UUID] = mapped_column(
        ForeignKey("selection_files.id", ondelete="RESTRICT"), unique=True
    )
    registrar_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    number: Mapped[str | None] = mapped_column(unique=True)
    registered: Mapped[date | None] = mapped_column(Date)
    request_id: Mapped[UUID | None] = mapped_column(unique=True)
