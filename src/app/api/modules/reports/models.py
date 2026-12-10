from uuid import UUID

from sqlalchemy import JSON, ForeignKey, LargeBinary, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, DateTimeMixin, UUID7IDMixin


class ReportCopy(Base, UUID7IDMixin, DateTimeMixin):
    __tablename__ = "report_copies"

    author_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    number: Mapped[str] = mapped_column(String(100), unique=True)
    recipient: Mapped[str]
    previous_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("report_copies.id"), unique=True
    )
    reason: Mapped[str]
    fingerprint: Mapped[str]
    snapshot: Mapped[dict] = mapped_column(JSON)
    word: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    doc: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    pdf: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
