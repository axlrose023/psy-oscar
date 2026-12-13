from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Index, String, Text, desc, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, UUID7IDMixin


class ProductFeedback(Base, UUID7IDMixin):
    __tablename__ = "product_feedback"

    recipient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[str] = mapped_column(String(64), unique=True)
    module: Mapped[str | None] = mapped_column(String(16))
    message: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        Index("ix_product_feedback_inbox", recipient_id, created_at.desc(), desc("id")),
    )
