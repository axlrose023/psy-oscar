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
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    case,
    func,
    or_,
    select,
    text,
)
from sqlalchemy.ext.hybrid import hybrid_method
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from app.api.modules.events.enums import ActivityType
from app.api.modules.testing.enums import MethodicCategory, PpvVerdict
from app.api.modules.testing.interactive.annex import RAVEN_REPORT_POLICY
from app.api.modules.testing.interactive.editions import (
    MBDO_LEGACY_WARNING,
    RAVEN_MANUAL_HOLD,
)
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.result_view import (
    has_manual_scales,
    manual_kind,
    reports_invalid,
    review_state,
)
from app.database.base import Base, DateTimeMixin, UUID7IDMixin


def _activity_type_column(default: ActivityType = ActivityType.PPV) -> Mapped[ActivityType]:
    """Напрям ПЗ, у рамках якого проводився захід (тестування ППВ / тестування ПсС тощо)."""
    return mapped_column(
        Enum(
            ActivityType,
            name="activity_type",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=False,
        server_default=text(f"'{default.value}'"),
        default=default,
    )


class Methodic(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "methodics"

    name: Mapped[str] = mapped_column(String(300), nullable=False)
    short_name: Mapped[str | None] = mapped_column(String(50), nullable=True)
    category: Mapped[MethodicCategory] = mapped_column(
        Enum(
            MethodicCategory,
            name="methodic_category",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=False,
    )
    scales: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    manual_test_restriction: Mapped[str | None] = mapped_column(String(300))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"), default=True)

    @property
    def manual_result_hold(self):
        if self.manual_raven:
            return RAVEN_MANUAL_HOLD


Methodic.manual_raven = column_property(
    select(QuestionnaireVersion.id)
    .where(
        QuestionnaireVersion.methodic_id == Methodic.id,
        QuestionnaireVersion.code == "raven",
        QuestionnaireVersion.version == "annex-a-1",
    )
    .correlate_except(QuestionnaireVersion)
    .exists()
)


class InterviewProtocol(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "interview_protocols"

    respondent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )
    interview_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    activity_type: Mapped[ActivityType] = _activity_type_column()
    questions: Mapped[str | None] = mapped_column(Text, nullable=True)
    observations: Mapped[str | None] = mapped_column(Text, nullable=True)
    conclusion: Mapped[str | None] = mapped_column(Text, nullable=True)

    # --- Relationships ---
    respondent: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[respondent_id], lazy="joined"
    )
    psychologist: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    history: Mapped[list["InterviewProtocolHistory"]] = relationship(
        back_populates="interview", cascade="all, delete-orphan"
    )


class TestResult(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "test_results"

    respondent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )
    methodic_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("methodics.id", ondelete="RESTRICT"), nullable=False
    )
    attempt_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("questionnaire_attempts.id", ondelete="RESTRICT"), nullable=True, unique=True
    )
    test_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    activity_type: Mapped[ActivityType] = _activity_type_column()
    scale_results: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # Інструкція: «окремо зазначається, за якими методиками результати визначено як недостовірні»
    scan_type: Mapped[str | None] = mapped_column(String(30))
    is_valid: Mapped[bool] = mapped_column(Boolean, server_default=text("true"), default=True)
    manual_validity: Mapped[str | None] = mapped_column(String(20))
    manual_scale_basis: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    legacy_raven = column_property(
        select(QuestionnaireVersion.id)
        .join(QuestionnaireAttempt, QuestionnaireAttempt.version_id == QuestionnaireVersion.id)
        .where(
            QuestionnaireAttempt.id == attempt_id,
            QuestionnaireVersion.code == "raven",
            QuestionnaireVersion.version == "annex-a-1",
            QuestionnaireAttempt.calculation["report_policy"].as_string().is_distinct_from(RAVEN_REPORT_POLICY),
        )
        .correlate_except(QuestionnaireVersion, QuestionnaireAttempt)
        .exists()
    )
    attempt_validity = column_property(case(
        (legacy_raven.expression, "indeterminate"),
        else_=select(QuestionnaireAttempt.calculation["validity"].as_string())
        .where(QuestionnaireAttempt.id == attempt_id)
        .correlate_except(QuestionnaireAttempt)
        .scalar_subquery(),
    ))
    validity_flags = column_property(
        select(QuestionnaireAttempt.calculation["flags"])
        .where(QuestionnaireAttempt.id == attempt_id)
        .correlate_except(QuestionnaireAttempt)
        .scalar_subquery()
    )
    reviewed_at = column_property(
        select(QuestionnaireAttempt.reviewed_at)
        .where(QuestionnaireAttempt.id == attempt_id)
        .correlate_except(QuestionnaireAttempt)
        .scalar_subquery()
    )
    attempt_conclusion = column_property(
        select(QuestionnaireAttempt.conclusion)
        .where(QuestionnaireAttempt.id == attempt_id)
        .correlate_except(QuestionnaireAttempt)
        .scalar_subquery()
    )
    source_mode = column_property(
        select(QuestionnaireAttempt.source_mode)
        .where(QuestionnaireAttempt.id == attempt_id)
        .correlate_except(QuestionnaireAttempt)
        .scalar_subquery()
    )

    legacy_mbdo = column_property(
        select(QuestionnaireVersion.id)
        .join(QuestionnaireAttempt, QuestionnaireAttempt.version_id == QuestionnaireVersion.id)
        .where(
            QuestionnaireAttempt.id == attempt_id,
            or_(
                func.lower(QuestionnaireVersion.code) == "mbdo",
                QuestionnaireVersion.scoring["engine"].as_string() == "mbdo_source_v1",
            ),
        )
        .correlate_except(QuestionnaireVersion, QuestionnaireAttempt)
        .exists()
    )

    @property
    def scale_basis(self):
        return self.manual_scale_basis if self.manual_scale_basis is not None else self.methodic.scales

    @property
    def record_kind(self):
        if self.attempt_id:
            return "automatic"
        return manual_kind(self.scale_results, self.notes, self.scale_basis)

    @property
    def public_scales(self):
        if not isinstance(self.scale_results, dict):
            return None
        if self.legacy_raven:
            return {
                label: value for label, value in self.scale_results.items()
                if label.endswith(" (сирі бали)")
            }
        if not self.attempt_id and self.methodic.manual_raven:
            return None
        return self.scale_results

    @property
    def record_warning(self):
        if self.legacy_mbdo:
            return MBDO_LEGACY_WARNING
        if not self.attempt_id and self.methodic.manual_raven and self.record_kind not in ("empty", "note"):
            return "Історичні показники Равена не відображено. Потрібно звірити бланк, редакцію та одиниці."
        if self.record_kind == "partial" and self.manual_validity == "manual_valid":
            return "Попередню оцінку психолога збережено. Повноту початкової форми не підтверджено."

    @hybrid_method
    def reported_invalid(self, dialect=None):
        return reports_invalid(
            automatic_invalid=self.attempt_id is not None and self.attempt_validity == "invalid",
            manual_indicators=self.attempt_id is None and self.record_kind in ("manual", "partial"),
            explicit_negative=self.manual_validity == "manual_invalid",
            legacy_negative=self.manual_validity is None and self.is_valid is False,
            allow_legacy_flag=not self.methodic.manual_raven,
        )

    @reported_invalid.expression
    @classmethod
    def reported_invalid(cls, dialect):
        return reports_invalid(
            automatic_invalid=cls.attempt_id.is_not(None) & (cls.attempt_validity == "invalid"),
            manual_indicators=cls.attempt_id.is_(None) & has_manual_scales(cls.scale_results, dialect),
            explicit_negative=cls.manual_validity == "manual_invalid",
            legacy_negative=cls.manual_validity.is_(None) & cls.is_valid.is_(False),
            allow_legacy_flag=~cls.methodic.has(Methodic.manual_raven),
        )

    @property
    def validity(self):
        if self.attempt_id:
            return self.attempt_validity or "not_evaluated"
        if self.reported_invalid():
            return "manual_invalid"
        kind = self.record_kind
        if kind in ("empty", "note") or self.methodic.manual_raven:
            return "not_evaluated"
        if kind == "partial" and self.manual_validity == "manual_valid":
            return "not_evaluated"
        return self.manual_validity or "not_evaluated"

    @property
    def specialist_status(self):
        if self.attempt_id:
            return review_state(self.reviewed_at, self.attempt_conclusion)

    # --- Relationships ---
    respondent: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[respondent_id], lazy="joined"
    )
    psychologist: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    methodic: Mapped["Methodic"] = relationship("Methodic", lazy="joined")
    history: Mapped[list["TestResultHistory"]] = relationship(
        back_populates="test_result", cascade="all, delete-orphan"
    )


class PaperScan(Base):
    __tablename__ = "paper_scans"
    __table_args__ = (UniqueConstraint("psychologist_id", "request_id"),)
    result_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_results.id", ondelete="CASCADE"), primary_key=True
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[uuid.UUID] = mapped_column()
    fingerprint: Mapped[str] = mapped_column(String(64))
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class TestResultHistory(Base):
    __tablename__ = "test_result_history"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    test_result_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("test_results.id", ondelete="CASCADE"), nullable=False
    )
    changed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    test_result: Mapped["TestResult"] = relationship(back_populates="history")
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])  # noqa: F821


class InterviewProtocolHistory(Base):
    __tablename__ = "interview_protocol_history"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    interview_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("interview_protocols.id", ondelete="CASCADE"), nullable=False
    )
    changed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    interview: Mapped["InterviewProtocol"] = relationship(back_populates="history")
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])  # noqa: F821


class PpvCertificate(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "ppv_certificates"

    respondent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )
    interview_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("interview_protocols.id", ondelete="SET NULL"), nullable=True
    )
    certificate_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    basis_and_purpose: Mapped[str | None] = mapped_column(Text, nullable=True)
    psychological_portrait: Mapped[str | None] = mapped_column(Text, nullable=True)
    contraindications: Mapped[str | None] = mapped_column(Text, nullable=True)
    verdict: Mapped[PpvVerdict] = mapped_column(
        Enum(
            PpvVerdict,
            name="ppv_verdict",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
        ),
        nullable=False,
    )
    recommended_activity: Mapped[str | None] = mapped_column(String(300), nullable=True)
    legal_reference: Mapped[str | None] = mapped_column(Text, nullable=True)
    recommendations: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_repeat: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)
    previous_certificate_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ppv_certificates.id", ondelete="SET NULL"), nullable=True
    )
    commission_decision: Mapped[str | None] = mapped_column(Text, nullable=True)

    # --- Relationships ---
    respondent: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[respondent_id], lazy="joined"
    )
    psychologist: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    interview: Mapped["InterviewProtocol | None"] = relationship(
        "InterviewProtocol", foreign_keys=[interview_id], lazy="joined"
    )
    previous_certificate: Mapped["PpvCertificate | None"] = relationship(
        "PpvCertificate",
        foreign_keys=[previous_certificate_id],
        remote_side=lambda: PpvCertificate.id,
        lazy="joined",
        join_depth=1,
    )
    history: Mapped[list["PpvCertificateHistory"]] = relationship(
        back_populates="certificate", cascade="all, delete-orphan"
    )


class PpvCertificateHistory(Base):
    __tablename__ = "ppv_certificate_history"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    certificate_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ppv_certificates.id", ondelete="CASCADE"), nullable=False
    )
    changed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    certificate: Mapped["PpvCertificate"] = relationship(back_populates="history")
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])  # noqa: F821


class PpvProtocol(Base, UUID7IDMixin, DateTimeMixin):
    """Протокол ППВ (додаток 10) — опис комплектності зібраних матеріалів.

    Інструкція перелічує склад протоколу і прямо допускає, що аудіо-/відеозаписи
    зберігаються поза системою: у протоколі фіксуються «назва відео-, аудіофайлу,
    обліковий номер комп'ютера, на якому зберігається».
    """

    __tablename__ = "ppv_protocols"

    respondent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    psychologist_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    certificate_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ppv_certificates.id", ondelete="SET NULL"), nullable=True
    )
    protocol_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    # {"referral": {"present": true, "note": "..."}, ...} за переліком складу протоколу
    items: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    media_file_name: Mapped[str | None] = mapped_column(String(300), nullable=True)
    media_computer_number: Mapped[str | None] = mapped_column(String(100), nullable=True)
    additional_info: Mapped[str | None] = mapped_column(Text, nullable=True)

    respondent: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[respondent_id], lazy="joined"
    )
    psychologist: Mapped["User"] = relationship(  # noqa: F821
        "User", foreign_keys=[psychologist_id], lazy="joined"
    )
    certificate: Mapped["PpvCertificate | None"] = relationship(
        "PpvCertificate", foreign_keys=[certificate_id], lazy="joined"
    )
    history: Mapped[list["PpvProtocolHistory"]] = relationship(
        back_populates="protocol", cascade="all, delete-orphan"
    )


class PpvProtocolHistory(Base):
    __tablename__ = "ppv_protocol_history"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    protocol_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ppv_protocols.id", ondelete="CASCADE"), nullable=False
    )
    changed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp()
    )

    protocol: Mapped["PpvProtocol"] = relationship(back_populates="history")
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])  # noqa: F821

class GroupProtocol(Base):
    __tablename__ = "group_study_protocols"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    method: Mapped[str] = mapped_column(primary_key=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    revision: Mapped[int] = mapped_column()
    recorded: Mapped[dict] = mapped_column(JSON)
    finalized_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True)
    )


# Register interactive tables for metadata and Alembic discovery.
from app.api.modules.testing.interactive.models import (  # noqa: E402, F401
    QuestionnaireAttempt,
    QuestionnaireAudit,
    QuestionnaireVersion,
)


class ClimateCollection(Base):
    __tablename__ = "climate_collections"

    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    edition: Mapped[str] = mapped_column(String(80))
    totals: Mapped[dict] = mapped_column(JSON)
    received: Mapped[int] = mapped_column(default=0)
    closed_at: Mapped[datetime.datetime | None] = mapped_column(DateTime(timezone=True))


class ClimatePass(Base):
    __tablename__ = "climate_passes"
    __table_args__ = (Index("ix_climate_passes_event_id", "event_id"),)

    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("climate_collections.event_id", ondelete="CASCADE")
    )
    spent: Mapped[bool] = mapped_column(default=False)
