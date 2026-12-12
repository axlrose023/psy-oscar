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
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.api.modules.events.enums import PersonnelCategory
from app.api.modules.users.enums import UserRole
from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class User(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "users"

    username: Mapped[str] = mapped_column(String, index=True, unique=True)
    password: Mapped[str] = mapped_column(String)
    registration_actor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    registration_fingerprint: Mapped[str | None] = mapped_column(String(128))
    role: Mapped[UserRole] = mapped_column(
        Enum(
            UserRole,
            name="user_role",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        default=UserRole.respondent,
    )
    is_active: Mapped[bool] = mapped_column(default=True)
    is_archived: Mapped[bool] = mapped_column(
        Boolean, server_default=text("false"), default=False
    )
    last_activity_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    inactivity_suspended_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    inactivity_restored_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    inactivity_warned_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    session_version: Mapped[int] = mapped_column(
        Integer, server_default=text("0"), default=0
    )

    login_failures: Mapped[int] = mapped_column(Integer, server_default=text("0"), default=0)
    login_blocked_until: Mapped[datetime.datetime | None] = mapped_column(DateTime(timezone=True))

    # --- Profile fields ---
    tax_number: Mapped[str | None] = mapped_column(
        String(10), unique=True, nullable=True
    )
    last_name: Mapped[str | None] = mapped_column(String(30), nullable=True)
    first_name: Mapped[str | None] = mapped_column(String(20), nullable=True)
    patronymic: Mapped[str | None] = mapped_column(String(20), nullable=True)
    photo: Mapped[str | None] = mapped_column(String, nullable=True)
    birth_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    phone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    email: Mapped[str | None] = mapped_column(String(50), nullable=True)
    department: Mapped[str | None] = mapped_column(String(160))
    department_key: Mapped[str | None] = mapped_column(String(480), index=True)
    family_relation: Mapped[str | None] = mapped_column(String(200))
    category_revision: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    personnel_category: Mapped[PersonnelCategory | None] = mapped_column(
        Enum(
            PersonnelCategory,
            name="personnel_category",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=True,
    )

    # --- Psychologist-specific fields ---
    military_rank: Mapped[str | None] = mapped_column(String(50), nullable=True)
    position: Mapped[str | None] = mapped_column(String(200), nullable=True)
    address: Mapped[str | None] = mapped_column(String(200), nullable=True)
    marital_status: Mapped[str | None] = mapped_column(String(100), nullable=True)
    social_accounts: Mapped[str | None] = mapped_column(String(200), nullable=True)
    combat_participation: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    reserve_status: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    housing: Mapped[str | None] = mapped_column(String(50), nullable=True)
    rating: Mapped[str | None] = mapped_column(String(5), nullable=True)
    contract_end_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    pz_direction: Mapped[str | None] = mapped_column(String(50), nullable=True)

    # --- Related entities ---
    family_members: Mapped[list["UserFamilyMember"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    education: Mapped[list["UserEducation"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    courses: Mapped[list["UserCourse"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    disciplines: Mapped[list["UserDiscipline"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    documents: Mapped[list["UserDocument"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class StaffAccessEvent(Base, UUID7IDMixin):
    __tablename__ = "staff_access_events"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(30))
    occurred_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    inactivity_days: Mapped[int | None] = mapped_column(Integer)


class PersonnelCategoryFact(Base):
    __tablename__ = "personnel_category_facts"
    __table_args__ = (UniqueConstraint("person_id", "revision"),)
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    person_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    author_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    revision: Mapped[int]
    previous: Mapped[str | None] = mapped_column(String(24))
    category: Mapped[str | None] = mapped_column(String(24))
    effective: Mapped[datetime.date]
    basis: Mapped[str] = mapped_column(String(300))
    relation: Mapped[str | None] = mapped_column(String(200))
    first_contract: Mapped[bool]
    recorded_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class UserFamilyMember(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "user_family_members"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    relation_type: Mapped[str] = mapped_column(String(20))
    last_name: Mapped[str] = mapped_column(String(30))
    first_name: Mapped[str] = mapped_column(String(20))
    patronymic: Mapped[str | None] = mapped_column(String(20), nullable=True)
    birth_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    address: Mapped[str | None] = mapped_column(String(200), nullable=True)

    user: Mapped["User"] = relationship(back_populates="family_members")


class UserEducation(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "user_education"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    institution: Mapped[str] = mapped_column(String(100))
    graduation_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    education_level: Mapped[str | None] = mapped_column(String(50), nullable=True)
    speciality: Mapped[str | None] = mapped_column(String(100), nullable=True)

    user: Mapped["User"] = relationship(back_populates="education")


class UserCourse(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "user_courses"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    institution: Mapped[str] = mapped_column(String(100))
    completion_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    topic: Mapped[str | None] = mapped_column(String(100), nullable=True)
    ect_hours: Mapped[int | None] = mapped_column(Integer, nullable=True)

    user: Mapped["User"] = relationship(back_populates="courses")


class UserDiscipline(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "user_disciplines"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    type: Mapped[str] = mapped_column(String(50))
    date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    authority: Mapped[str | None] = mapped_column(String(50), nullable=True)

    user: Mapped["User"] = relationship(back_populates="disciplines")


class UserDocument(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "user_documents"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(50))
    file_path: Mapped[str] = mapped_column(String)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    user: Mapped["User"] = relationship(back_populates="documents")


class RespondentAssignment(Base, UUID7IDMixin, DateTimeMixin):
    """Закріплення психолога за респондентом.

    Інструкція, рівень доступу 2: вносити зміни до картки психологічного супроводу
    психолог може «лише у разі його закріплення за конкретним військовослужбовцем…
    про що робить відповідну відмітку один із керівництва підрозділу психологічного
    забезпечення, із вказанням строку та для яких саме заходів (ППВ, ППсП, ПсС)».
    Заміна закріпленого спеціаліста робиться за зверненням респондента, із записом причини.
    """

    __tablename__ = "respondent_assignments"
    revision: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    request_id: Mapped[uuid.UUID | None] = mapped_column(unique=True)
    request_payload: Mapped[dict | None] = mapped_column(JSON)

    source_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("respondent_assignments.id", ondelete="RESTRICT")
    )

    respondent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # хто зробив відмітку — керівництво підрозділу (рівень доступу 1)
    assigned_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    start_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    end_date: Mapped[datetime.date | None] = mapped_column(Date, nullable=True)
    # перелік напрямів: ppv / ppsp / pss
    scopes: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, server_default=text("true"), default=True
    )

    respondent: Mapped["User"] = relationship(
        "User", foreign_keys=[respondent_id], lazy="joined"
    )
    psychologist: Mapped["User"] = relationship(
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    assigned_by: Mapped["User | None"] = relationship(
        "User", foreign_keys=[assigned_by_id], lazy="joined"
    )


class PsychologyUnit(Base, UUID7IDMixin):
    __tablename__ = "psychology_units"
    name: Mapped[str] = mapped_column(String(160))
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("psychology_units.id", ondelete="RESTRICT")
    )


class StaffPosting(Base, UUID7IDMixin):
    __tablename__ = "staff_postings"
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    unit_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psychology_units.id", ondelete="RESTRICT")
    )
    authority: Mapped[str] = mapped_column(String(16))
    start_date: Mapped[datetime.date]
    end_date: Mapped[datetime.date | None]
    basis: Mapped[str] = mapped_column(String(1000))


class AssignmentChange(Base, UUID7IDMixin):
    __tablename__ = "assignment_changes"
    assignment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("respondent_assignments.id", ondelete="RESTRICT")
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("CURRENT_TIMESTAMP")
    )
    action: Mapped[str] = mapped_column(String(24))
    previous: Mapped[dict | None] = mapped_column(JSON)
    current: Mapped[dict] = mapped_column(JSON)
    basis: Mapped[str | None] = mapped_column(String(1000))


class ProfessionalMandate(Base, UUID7IDMixin):
    __tablename__ = "professional_mandates"
    plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("care_plans.id", ondelete="RESTRICT")
    )
    period_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("adaptation_periods.id", ondelete="RESTRICT")
    )
    recipient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    issuer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    basis: Mapped[str] = mapped_column(String(1000))
    start_date: Mapped[datetime.date]
    end_date: Mapped[datetime.date]
    request_id: Mapped[uuid.UUID] = mapped_column(unique=True)
    expected_revision: Mapped[int]
    applied_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    revoked_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    review_reason: Mapped[str | None] = mapped_column(String(250))


class CardDeletionRecord(Base, UUID7IDMixin):
    __tablename__ = "card_deletion_records"
    person_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    collection: Mapped[str] = mapped_column(String(30))
    entry_id: Mapped[uuid.UUID]
    number: Mapped[str] = mapped_column(String(100))
    signed_on: Mapped[datetime.date]
    commission: Mapped[str] = mapped_column(Text)
    mime: Mapped[str] = mapped_column(String(30))
    scan: Mapped[bytes] = mapped_column(deferred=True)
    recorded_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("CURRENT_TIMESTAMP")
    )
