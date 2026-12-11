from uuid import UUID

from sqlalchemy import JSON, ForeignKey, String, Text, delete
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PersonalNote(Base):
    __tablename__ = "workspace_personal_notes"

    author_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int]
    text: Mapped[str] = mapped_column(Text)


class ProfessionalDraft(Base):
    __tablename__ = "professional_drafts"

    author_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(24), primary_key=True)
    subject_id: Mapped[UUID] = mapped_column(primary_key=True)
    source_revision: Mapped[int]
    version: Mapped[int]
    fields: Mapped[dict] = mapped_column(JSON)


async def discard_submitted_draft(db, user, subject, *kinds):
    await db.execute(
        delete(ProfessionalDraft).where(
            ProfessionalDraft.author_id == user.id,
            ProfessionalDraft.subject_id == subject,
            ProfessionalDraft.kind.in_(kinds),
        )
    )
