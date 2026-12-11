import datetime
import uuid

from sqlalchemy import (
    JSON,
    UUID,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    func,
    select,
    text,
)
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from app.api.modules.events.enums import ActivityType, EventStatus, PersonnelCategory
from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class EventAssignee(Base):
    __tablename__ = "event_assignees"

    event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    assigned_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    user: Mapped["User"] = relationship("User", lazy="joined")  # noqa: F821


class EventParticipant(Base):
    """Особовий склад, що брав участь у заході.

    Інструкція вимагає фіксувати «участь в них особового складу» для групових
    заходів (ППсП: тренінги, заняття) — лічильника плану/факту для цього замало.
    """

    __tablename__ = "event_participants"

    event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    added_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    user: Mapped["User"] = relationship("User", lazy="joined")  # noqa: F821


class Event(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "events"
    extra_work: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    specialist_recipient_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )

    date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    start_time: Mapped[datetime.time | None] = mapped_column(Time, nullable=True)
    end_time: Mapped[datetime.time | None] = mapped_column(Time, nullable=True)
    activity_type: Mapped[ActivityType] = mapped_column(
        Enum(
            ActivityType,
            name="activity_type",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=False,
    )
    content: Mapped[str | None] = mapped_column(Text, nullable=True)

    target_unit: Mapped[str | None] = mapped_column(String(200), nullable=True)
    respondent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    respondent_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # колонка 9 реєстраційного журналу — кадровик, якому надається довідка з результатами ППВ
    hr_officer_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    personnel_category: Mapped[PersonnelCategory | None] = mapped_column(
        Enum(
            PersonnelCategory,
            name="personnel_category",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=True,
    )

    planned_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actual_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    is_controlled: Mapped[bool] = mapped_column(
        Boolean, server_default=text("false"), default=False
    )
    control_source: Mapped[str | None] = mapped_column(String(200), nullable=True)
    execution_deadline: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    status: Mapped[EventStatus] = mapped_column(
        Enum(
            EventStatus,
            name="event_status",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        server_default="draft",
        default=EventStatus.DRAFT,
    )
    result: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    created_by_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    task_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )

    is_archived: Mapped[bool] = mapped_column(
        Boolean, server_default=text("false"), default=False
    )
    archived_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # --- Relationships ---
    psychologist: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    created_by: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[created_by_id], lazy="joined"
    )
    task: Mapped["Task | None"] = relationship(  # noqa: F821
        "Task", foreign_keys=[task_id]
    )
    assignees: Mapped[list["EventAssignee"]] = relationship(
        cascade="all, delete-orphan", lazy="joined"
    )
    participants: Mapped[list["EventParticipant"]] = relationship(
        cascade="all, delete-orphan", lazy="joined"
    )
    history: Mapped[list["EventHistory"]] = relationship(
        back_populates="event", cascade="all, delete-orphan"
    )

    def includes_respondent(self, user_id: uuid.UUID) -> bool:
        return self.respondent_id == user_id or any(
            participant.user_id == user_id for participant in self.participants
        )

    def is_assigned_to(self, user_id: uuid.UUID) -> bool:
        return any(a.user_id == user_id for a in self.assignees)


class EventHistory(Base):
    __tablename__ = "event_history"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    changed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    event: Mapped["Event"] = relationship(back_populates="history")
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])  # noqa: F821


class ScheduleChange(Base):
    __tablename__ = "event_schedule_changes"
    __table_args__ = (Index("ix_schedule_command", "command_id"),)
    history_id: Mapped[int] = mapped_column(
        ForeignKey("event_history.id", ondelete="CASCADE"), primary_key=True
    )
    author_id: Mapped[uuid.UUID]
    command_id: Mapped[uuid.UUID | None]
    fingerprint: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict] = mapped_column(JSON)


Event.schedule_revision = column_property(
    select(func.coalesce(func.max(EventHistory.id), 0))
    .where(EventHistory.event_id == Event.id)
    .correlate_except(EventHistory)
    .scalar_subquery()
)
EventHistory.schedule_change = relationship(
    ScheduleChange, uselist=False, lazy="joined", passive_deletes=True
)
