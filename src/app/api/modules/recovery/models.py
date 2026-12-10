from uuid import UUID

from sqlalchemy import JSON, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class RecoveryRecord(Base):
    __tablename__ = "recovery_records"
    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), primary_key=True
    )
    revision: Mapped[int]
    data: Mapped[dict] = mapped_column(JSON)
    changes: Mapped[list] = mapped_column(JSON)
