"""Optional workflow records. Existing attempts and clinical snapshots stay unchanged."""

import datetime
import uuid

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class AssessmentTemplate(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "assessment_templates"
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    version_ids: Mapped[list] = mapped_column(JSON)
    is_active: Mapped[bool] = mapped_column(default=True)


class Assessment(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "assessments"
    __table_args__ = (UniqueConstraint("owner_id", "request_id"),)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    respondent_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    request_id: Mapped[uuid.UUID] = mapped_column()
    name: Mapped[str] = mapped_column(String(200))
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), index=True
    )
    activity_type: Mapped[str] = mapped_column(String(30))
    specification: Mapped[dict] = mapped_column(JSON)
    conclusion: Mapped[str | None] = mapped_column(Text, nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    materials: Mapped[dict] = mapped_column(JSON, default=dict)


class AssessmentItem(Base):
    __tablename__ = "assessment_items"
    __table_args__ = (UniqueConstraint("attempt_id"),)
    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="RESTRICT"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    attempt_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT")
    )


class AssessmentHistory(Base, UUID7IDMixin):
    __tablename__ = "assessment_history"
    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="RESTRICT"), index=True
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.datetime.now(datetime.UTC)
    )
    changes: Mapped[dict] = mapped_column(JSON)
