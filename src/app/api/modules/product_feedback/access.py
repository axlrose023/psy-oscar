import hmac
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.modules.product_feedback.schema import FeedbackCapability
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.settings import Config

STAFF_ROLES = (UserRole.psychologist, UserRole.admin)


def can_read_feedback(user: User, config: Config) -> bool:
    return (
        user.id == config.product_feedback_recipient_id
        and user.role in STAFF_ROLES
        and user.is_active
        and not user.is_archived
    )


def may_send_feedback(user: User, config: Config) -> bool:
    return (
        config.product_feedback_writes_enabled
        and user.role == UserRole.psychologist
        and user.is_active
        and not user.is_archived
    )


async def active_recipient(
    session: AsyncSession, config: Config, *, lock: bool = False
) -> UUID | None:
    if config.product_feedback_recipient_id is None:
        return None
    query = select(User.id).where(
        User.id == config.product_feedback_recipient_id,
        User.role.in_(STAFF_ROLES),
        User.is_active.is_(True),
        User.is_archived.is_(False),
    )
    if lock:
        # Keep the recipient eligible until the submission commits.
        query = query.with_for_update(read=True)
    return await session.scalar(query)


def feedback_digest(config: Config, purpose: str, sender: UUID, value: UUID) -> str:
    return hmac.digest(
        config.jwt.secret_key.encode(),
        f"oscar:product-feedback:{purpose}:".encode() + sender.bytes + value.bytes,
        "sha256",
    ).hex()


async def feedback_capability(
    session: AsyncSession, user: User, config: Config
) -> FeedbackCapability | None:
    recipient = (
        await active_recipient(session, config)
        if may_send_feedback(user, config)
        else None
    )
    can_read = can_read_feedback(user, config)
    if recipient is None and not can_read:
        return None
    return FeedbackCapability(
        can_read=can_read,
        can_send=recipient is not None,
        binding=feedback_digest(config, "binding", user.id, recipient)
        if recipient
        else None,
    )
