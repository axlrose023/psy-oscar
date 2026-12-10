from datetime import UTC, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.modules.notifications.models import Notification
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import StaffAccessEvent, User
from app.api.modules.users.schema import StaffAccessStatus
from app.settings import InactivityConfig


def warning_window(days: int) -> timedelta:
    return timedelta(days=min(7, max(1, days // 4)))


def psychologist_account():
    return User.role == UserRole.psychologist, User.is_archived.is_(False)


async def record_staff_activity(db: AsyncSession, user: User) -> None:
    if user.role != UserRole.psychologist:
        return
    now = datetime.now(UTC)
    await db.execute(
        update(User)
        .where(
            User.id == user.id,
            User.session_version == user.session_version,
            User.is_active.is_(True),
            *psychologist_account(),
            or_(
                User.last_activity_at.is_(None),
                User.last_activity_at <= now - timedelta(minutes=15),
            ),
        )
        .values(last_activity_at=now, inactivity_warned_at=None)
        .execution_options(synchronize_session=False)
    )


async def apply_inactivity_policy(
    db: AsyncSession, policy: InactivityConfig, now: datetime | None = None
) -> int:
    if not policy.days or policy.starts_at is None:
        return 0
    now = now or datetime.now(UTC)
    duration = timedelta(days=policy.days)
    cutoff = now - duration
    warning_cutoff = cutoff + warning_window(policy.days)

    def eligible(since: datetime):
        return and_(
            *psychologist_account(),
            User.is_active.is_(True),
            User.created_at <= since,
            or_(User.last_activity_at.is_(None), User.last_activity_at <= since),
            or_(
                User.inactivity_restored_at.is_(None),
                User.inactivity_restored_at <= since,
            ),
        )

    # Conditional updates recheck the policy after concurrent activity or restoration.
    suspended = []
    if policy.starts_at <= cutoff:
        suspended = (
            await db.scalars(
                update(User)
                .where(eligible(cutoff))
                .values(
                    is_active=False,
                    inactivity_suspended_at=now,
                    session_version=User.session_version + 1,
                )
                .returning(User.id)
                .execution_options(synchronize_session=False)
            )
        ).all()
        db.add_all(
            [
                StaffAccessEvent(
                    user_id=user_id,
                    action="inactivity_suspended",
                    occurred_at=now,
                    inactivity_days=policy.days,
                )
                for user_id in suspended
            ]
        )
    if policy.starts_at <= warning_cutoff:
        warned = (
            await db.execute(
                update(User)
                .where(eligible(warning_cutoff), User.inactivity_warned_at.is_(None))
                .values(inactivity_warned_at=now)
                .returning(
                    User.id,
                    User.created_at,
                    User.last_activity_at,
                    User.inactivity_restored_at,
                )
                .execution_options(synchronize_session=False)
            )
        ).all()
        for user_id, created, activity, restored in warned:
            deadline = (
                max(
                    timestamp.replace(tzinfo=UTC)
                    if timestamp.tzinfo is None
                    else timestamp
                    for timestamp in (policy.starts_at, created, activity, restored)
                    if timestamp is not None
                )
                + duration
            )
            local_deadline = deadline.astimezone(ZoneInfo("Europe/Kyiv"))
            db.add(
                Notification(
                    user_id=user_id,
                    type="account_inactivity",
                    title="Наближається деактивація облікового запису",
                    body=f"Якщо не працювати в Oscar, доступ може бути призупинено з {local_deadline:%d.%m.%Y}.",
                )
            )
    await db.commit()
    return len(suspended)


async def list_staff_access(
    db: AsyncSession, ids: list[UUID], policy: InactivityConfig
) -> list[StaffAccessStatus]:
    rows = await db.scalars(
        select(User).where(User.role == UserRole.psychologist, User.id.in_(ids))
    )
    now = datetime.now(UTC)
    output = []
    for user in rows:
        deadline = None
        if policy.days and policy.starts_at and user.is_active and not user.is_archived:
            deadline = max(
                timestamp.replace(tzinfo=UTC) if timestamp.tzinfo is None else timestamp
                for timestamp in (
                    policy.starts_at,
                    user.created_at,
                    user.last_activity_at,
                    user.inactivity_restored_at,
                )
                if timestamp is not None
            ) + timedelta(days=policy.days)
        output.append(
            StaffAccessStatus(
                id=user.id,
                last_activity_at=user.last_activity_at,
                suspended_at=user.inactivity_suspended_at,
                deadline=deadline,
                warning=deadline is not None
                and deadline <= now + warning_window(policy.days),
            )
        )
    return output


async def restore_staff_access(db: AsyncSession, user_id: UUID, actor_id: UUID) -> None:
    now = datetime.now(UTC)
    restored = await db.scalar(
        update(User)
        .where(
            User.id == user_id,
            *psychologist_account(),
            User.is_active.is_(False),
            User.inactivity_suspended_at.is_not(None),
        )
        .values(
            is_active=True,
            inactivity_suspended_at=None,
            inactivity_restored_at=now,
            inactivity_warned_at=None,
        )
        .returning(User.id)
        .execution_options(synchronize_session=False)
    )
    if restored is None:
        raise HTTPException(
            409, "Доступ можна відновити лише після деактивації за неактивність"
        )
    db.add(
        StaffAccessEvent(
            user_id=user_id,
            actor_id=actor_id,
            action="access_restored",
            occurred_at=now,
        )
    )
    await db.commit()
