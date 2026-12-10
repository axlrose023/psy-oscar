import datetime
from uuid import UUID

from sqlalchemy import JSON, Date, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class AdaptationPeriod(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "adaptation_periods"
    respondent_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    psychologist_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    enrolled: Mapped[datetime.date | None] = mapped_column(Date)
    basis: Mapped[str]
    first_contract: Mapped[bool]
    revision: Mapped[int]
    closed: Mapped[bool]
    history: Mapped[list] = mapped_column(JSON)


class AdaptationStage(Base, UUID7IDMixin):
    __tablename__ = "adaptation_stages"
    __table_args__ = (UniqueConstraint("period_id", "ordinal"),)
    period_id: Mapped[UUID] = mapped_column(
        ForeignKey("adaptation_periods.id", ondelete="RESTRICT"), index=True
    )
    ordinal: Mapped[int]
    reason: Mapped[str]
    revision: Mapped[int]
    starts: Mapped[datetime.date | None] = mapped_column(Date)
    ends: Mapped[datetime.date | None] = mapped_column(Date)
    completed: Mapped[datetime.date | None] = mapped_column(Date)
    notes: Mapped[dict] = mapped_column(JSON)
    history: Mapped[list] = mapped_column(JSON)


class AdaptationMeeting(Base):
    __tablename__ = "adaptation_meetings"
    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    stage_id: Mapped[UUID] = mapped_column(
        ForeignKey("adaptation_stages.id", ondelete="RESTRICT"), index=True
    )
    request_id: Mapped[UUID] = mapped_column(unique=True)
    request: Mapped[dict] = mapped_column(JSON)


class AdaptationDocument(Base, UUID7IDMixin, DateTimeMixin):
    scan_id: Mapped[UUID] = mapped_column(
        ForeignKey("adaptation_scans.id", ondelete="RESTRICT"), unique=True
    )
    __tablename__ = "adaptation_documents"
    stage_id: Mapped[UUID] = mapped_column(
        ForeignKey("adaptation_stages.id", ondelete="RESTRICT"), index=True
    )
    request_id: Mapped[UUID] = mapped_column(unique=True)
    issuer_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    issued: Mapped[datetime.date] = mapped_column(Date)
    number: Mapped[str] = mapped_column(unique=True)
    recipient: Mapped[str]
    revision: Mapped[int]
    document: Mapped[bytes]


class AdaptationScan(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "adaptation_scans"
    stage_id: Mapped[UUID] = mapped_column(
        ForeignKey("adaptation_stages.id", ondelete="RESTRICT"), index=True
    )
    author_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    registrar_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    recipient: Mapped[str]
    revision: Mapped[int]
    content: Mapped[bytes]
    mime: Mapped[str]
    request_id: Mapped[UUID] = mapped_column(unique=True)
    report: Mapped[dict] = mapped_column(JSON)
