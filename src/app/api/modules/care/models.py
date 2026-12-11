"""Private care records. Calendar listings never load these relationships."""

import datetime
from uuid import UUID

from sqlalchemy import JSON, Date, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class CarePlan(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "care_plans"
    respondent_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    primary_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    revision: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(16))
    details: Mapped[dict] = mapped_column(JSON)


class CareVisit(Base):
    __tablename__ = "care_visits"
    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    request_id: Mapped[UUID | None] = mapped_column(unique=True)
    created_by: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    respondent_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    previous_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("care_visits.event_id", ondelete="RESTRICT"), unique=True
    )
    plan_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("care_plans.id", ondelete="RESTRICT"), index=True
    )
    revision: Mapped[int] = mapped_column(Integer)
    occurred: Mapped[datetime.date | None] = mapped_column(Date)
    details: Mapped[dict] = mapped_column(JSON)
    initial_request: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class CareChange(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "care_changes"
    __table_args__ = (
        UniqueConstraint("event_id", "revision"),
        UniqueConstraint("plan_id", "revision"),
    )
    event_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("care_visits.event_id", ondelete="RESTRICT")
    )
    plan_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("care_plans.id", ondelete="RESTRICT")
    )
    author_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    revision: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[dict] = mapped_column(JSON)
    reason: Mapped[str] = mapped_column(String(500))


class CareCertificate(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "care_certificates"
    request_id: Mapped[UUID] = mapped_column(unique=True)
    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("care_visits.event_id", ondelete="RESTRICT"), index=True
    )
    registrar_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    registered_on: Mapped[datetime.date] = mapped_column(Date)
    register_number: Mapped[str] = mapped_column(String(100), unique=True)
    recipient: Mapped[str] = mapped_column(String(200))
    snapshot: Mapped[dict] = mapped_column(JSON)
    scan: Mapped[bytes]
    mime: Mapped[str] = mapped_column(String(40))
    fingerprint: Mapped[str] = mapped_column(String(64))


class CareRegistrationRequest(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "care_registration_requests"
    __table_args__ = (UniqueConstraint("event_id", "revision"),)
    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("care_visits.event_id", ondelete="RESTRICT")
    )
    revision: Mapped[int] = mapped_column(Integer)
    sender_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    registrar_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    certificate_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("care_certificates.id", ondelete="RESTRICT")
    )
