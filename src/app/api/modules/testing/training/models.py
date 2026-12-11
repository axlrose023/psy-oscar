import datetime
import uuid
from decimal import Decimal

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class TrainingPlan(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "training_plans"
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    year: Mapped[int] = mapped_column(Integer, index=True)
    unit: Mapped[str] = mapped_column(String(200))
    topic: Mapped[str] = mapped_column(String(300))
    unit_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    planned_units: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    plan_key: Mapped[str] = mapped_column(String(64), unique=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)


class TrainingRecord(Base, DateTimeMixin):
    __tablename__ = "training_records"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("training_plans.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    session_date: Mapped[datetime.date] = mapped_column(Date, index=True)
    unit: Mapped[str] = mapped_column(String(200))
    topic: Mapped[str] = mapped_column(String(300))
    method: Mapped[str] = mapped_column(String(200))
    location: Mapped[str] = mapped_column(String(200))
    leader_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    leader_name: Mapped[str] = mapped_column(String(200))
    unit_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    planned_units: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    actual_units: Mapped[Decimal | None] = mapped_column(Numeric(10, 2), nullable=True)
    session_kind: Mapped[str | None] = mapped_column(String(16))
    civilian_count: Mapped[int | None] = mapped_column(Integer)
    attendance: Mapped[list] = mapped_column(JSON, default=list)
    revision: Mapped[int] = mapped_column(Integer, default=0)


class TrainingHistory(Base, UUID7IDMixin):
    __tablename__ = "training_history"
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("training_plans.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.datetime.now(datetime.UTC)
    )
    changes: Mapped[dict] = mapped_column(JSON)


class TopicMaterial(Base, UUID7IDMixin):
    __tablename__ = "training_materials"
    plan_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("training_plans.id", ondelete="RESTRICT"), index=True
    )
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    position: Mapped[int]
    kind: Mapped[str]
    title: Mapped[str]
    value: Mapped[str]
    digest: Mapped[str]
    mime: Mapped[str]
    attachment: Mapped[bytes | None] = mapped_column(deferred=True)


class TrainingHomework(Base, UUID7IDMixin):
    __tablename__ = "training_homework"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), index=True
    )
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    description: Mapped[str]
    deadline: Mapped[datetime.date]


class HomeworkRecipient(Base):
    __tablename__ = "training_homework_recipients"
    homework_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("training_homework.id"), primary_key=True
    )
    respondent_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id"), primary_key=True
    )
    completed: Mapped[datetime.date | None]
    revision: Mapped[int]
    marked_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class TrainingFeedback(Base):
    __tablename__ = "training_feedback"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("training_records.event_id"), primary_key=True
    )
    revision: Mapped[int]
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    leader_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    collection: Mapped[str | None]
    source: Mapped[str]
    lower: Mapped[int]
    topic: Mapped[str]
    leader: Mapped[str]
    topic_counts: Mapped[dict] = mapped_column(JSON)
    leader_counts: Mapped[dict] = mapped_column(JSON)


class ScheduledTopic(Base):
    __tablename__ = "training_scheduled_topics"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("events.id", ondelete="CASCADE"), primary_key=True
    )
    plan_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("training_plans.id", ondelete="RESTRICT"), index=True
    )
