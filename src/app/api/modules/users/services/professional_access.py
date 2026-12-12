"""Dated professional authority, independent of login administration."""

from datetime import date
from uuid import UUID

from sqlalchemy import or_, select

from app.api.common.dates import kyiv_day
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import (
    PsychologyUnit,
    RespondentAssignment,
    StaffPosting,
    User,
)
from app.settings import get_config


def valid_dates(model, day: date):
    return model.start_date <= day, or_(model.end_date.is_(None), model.end_date >= day)


def current_assignment(on=None):
    row = RespondentAssignment
    return (
        row.is_active.is_(True),
        row.respondent.has(User.is_archived.is_(False)),
        *valid_dates(row, on or kyiv_day()),
    )


def is_centre_leader(user: User) -> bool:
    return (
        user.role in (UserRole.admin, UserRole.psychologist)
        and user.is_active
        and not user.is_archived
        and user.id in get_config().care_leaders
    )


async def subordinate_ids(db, actor: User, on: date) -> set[UUID] | None:
    """None denotes the configured centre mandate. Empty denotes no area."""
    if is_centre_leader(actor):
        return None
    if not actor.is_active or actor.is_archived or actor.role == UserRole.respondent:
        return set()
    posting = (
        await db.execute(
            select(StaffPosting.unit_id, StaffPosting.authority).where(
                StaffPosting.user_id == actor.id,
                StaffPosting.authority.in_(("head", "deputy")),
                *valid_dates(StaffPosting, on),
            )
        )
    ).one_or_none()
    if posting is None:
        return set()
    unit, authority = posting
    area = (
        select(PsychologyUnit.id).where(PsychologyUnit.id == unit).cte(recursive=True)
    )
    area = area.union(
        select(PsychologyUnit.id).join(area, PsychologyUnit.parent_id == area.c.id)
    )
    staff = select(StaffPosting.user_id).where(
        StaffPosting.unit_id.in_(select(area.c.id)), *valid_dates(StaffPosting, on)
    )
    if authority == "deputy":
        staff = staff.where(
            or_(StaffPosting.unit_id != unit, StaffPosting.authority != "head")
        )
    return set(await db.scalars(staff))


def selection_review_owners(actor: User, area: set[UUID] | None) -> set[UUID] | None:
    """None retains the configured centre mandate, including the actor's cases."""
    return None if area is None else area - {actor.id}


async def may_manage_staff(db, actor: User, target_id: UUID) -> bool:
    covered = await subordinate_ids(db, actor, kyiv_day())
    return covered is None or target_id in covered and target_id != actor.id


async def process_workspace(db, user):
    cfg = get_config()
    if (
        not cfg.workspace_processes_enabled
        or user.role == UserRole.respondent
        or not user.is_active
        or user.is_archived
    ):
        return False
    if user.id in cfg.workspace_process_users:
        return True
    if not cfg.workspace_process_units:
        return False
    return bool(
        await db.scalar(
            select(StaffPosting.id).where(
                StaffPosting.user_id == user.id,
                StaffPosting.unit_id.in_(cfg.workspace_process_units),
                *valid_dates(StaffPosting, kyiv_day()),
            )
        )
    )
