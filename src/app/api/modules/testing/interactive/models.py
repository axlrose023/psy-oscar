"""Versioned questionnaires and attempts. Keys never belong in respondent DTOs."""

import datetime
import uuid

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class QuestionnaireVersion(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "questionnaire_versions"
    __table_args__ = (UniqueConstraint("code", "version"),)

    methodic_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("methodics.id", ondelete="RESTRICT"), index=True
    )
    code: Mapped[str] = mapped_column(String(80))
    version: Mapped[str] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(20), default="draft")
    # Public content and private scoring are intentionally separate.
    content: Mapped[dict] = mapped_column(JSON)
    scoring: Mapped[dict] = mapped_column(JSON)
    checksum: Mapped[str] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(Text)
    warnings: Mapped[list] = mapped_column(JSON, default=list)
    authoring: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))


class QuestionnaireEditionAudit(Base, UUID7IDMixin):
    __tablename__ = "questionnaire_edition_audit"

    version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_versions.id", ondelete="RESTRICT"), index=True
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(20))
    checksum: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.datetime.now(datetime.UTC)
    )


class QuestionnaireAttempt(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "questionnaire_attempts"
    __table_args__ = (
        UniqueConstraint("assigned_by_id", "request_id"),
        CheckConstraint("revision >= 0", name="attempt_revision"),
        Index(
            "questionnaire_one_active_idx",
            "respondent_id",
            "version_id",
            unique=True,
            postgresql_where=text("status IN ('assigned', 'in_progress')"),
            sqlite_where=text("status IN ('assigned', 'in_progress')"),
        ),
    )

    version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_versions.id", ondelete="RESTRICT")
    )
    respondent_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    assigned_by_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    mandate_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("professional_mandates.id", ondelete="RESTRICT")
    )
    request_id: Mapped[uuid.UUID] = mapped_column()
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), index=True
    )
    activity_type: Mapped[str] = mapped_column(String(30))
    deadline_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), index=True
    )
    source_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    norm_group: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="assigned", index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    # Replaced atomically using compare-and-swap; never mutated in place.
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    calculation: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    conclusion: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    submitted_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )


class QuestionPresentation(Base):
    __tablename__ = "questionnaire_presentations"
    attempt_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="CASCADE"), primary_key=True
    )
    question_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    view_id: Mapped[uuid.UUID] = mapped_column()
    presented_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    interrupted: Mapped[bool] = mapped_column(default=False)


class QuestionnaireAudit(Base, UUID7IDMixin):
    __tablename__ = "questionnaire_audit"
    attempt_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"), index=True
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    action: Mapped[str] = mapped_column(String(40))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.datetime.now(datetime.UTC)
    )


class QuestionnaireHandoff(Base, UUID7IDMixin):
    """Restricted device session; the originating staff JWT family stays revoked."""

    __tablename__ = "questionnaire_handoffs"

    attempt_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"), index=True
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    owner_session_id: Mapped[uuid.UUID] = mapped_column(unique=True)
    secret_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    return_failures: Mapped[int] = mapped_column(Integer, default=0)
    blocked_until: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
