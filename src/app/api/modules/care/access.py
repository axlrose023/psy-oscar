from fastapi import HTTPException
from sqlalchemy import String, cast, func, or_, select

from app.api.modules.care.models import CareVisit
from app.api.modules.events.enums import EventStatus
from app.api.modules.events.models import Event
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import current_assignment
from app.api.modules.workspace.models import ProfessionalDraft
from app.settings import get_config


def assigned_care_people(user_id):
    a = RespondentAssignment
    return select(a.respondent_id).where(
        a.psychologist_id == user_id,
        *current_assignment(),
        cast(a.scopes, String).contains('"pss"'),
    )


def care_leader_has_scope(user):
    return user.id in get_config().care_leaders


async def has_care_scope(uow, person_id, user):
    if user.role == UserRole.admin:
        return care_leader_has_scope(user)
    assigned = assigned_care_people(user.id).where(
        RespondentAssignment.respondent_id == person_id
    )
    return bool(await uow.session.scalar(select(assigned.exists())))


def calendar_person_name():
    name = func.trim(
        func.coalesce(func.nullif(User.last_name, "") + " ", "")
        + func.coalesce(func.nullif(User.first_name, "") + " ", "")
        + func.coalesce(User.patronymic, "")
    )
    return func.coalesce(func.nullif(name, ""), User.username)


def care_calendar_people(user):
    people = select(User.id, calendar_person_name().label("name")).where(
        User.role == UserRole.respondent
    )
    if user.role == UserRole.admin:
        return people.where(user.id in get_config().care_leaders)
    return people.where(User.id.in_(assigned_care_people(user.id)))


async def care_calendar_names(uow, person_ids, user):
    rows = await uow.session.execute(
        care_calendar_people(user).where(User.id.in_(person_ids))
    )
    return {row.id: row.name for row in rows}


async def guard_unfinished_visit(db, person_id, responsible_id, day, *, plan_id=None):
    private_draft = (
        select(ProfessionalDraft.subject_id)
        .where(
            ProfessionalDraft.kind == "visit",
            ProfessionalDraft.author_id == responsible_id,
            ProfessionalDraft.subject_id == Event.id,
            ProfessionalDraft.source_revision == func.coalesce(CareVisit.revision, 0),
            cast(ProfessionalDraft.fields, String) != "{}",
        )
        .correlate(Event, CareVisit)
        .exists()
    )
    query = (
        select(Event.id)
        .outerjoin(CareVisit, Event.id == CareVisit.event_id)
        .where(
            Event.respondent_id == person_id,
            Event.psychologist_id == responsible_id,
            CareVisit.occurred.is_(None),
            or_(CareVisit.revision > 1, private_draft),
            Event.date <= day,
            Event.is_archived.is_(False),
            Event.status.notin_([EventStatus.CANCELLED, EventStatus.COMPLETED]),
        )
    )
    if plan_id:
        query = query.where(CareVisit.plan_id == plan_id)
    if await db.scalar(query.limit(1)):
        raise HTTPException(
            409,
            "unfinished_work: залишився незавершений запис прийому. Завершіть його або оберіть пізнішу дату.",
        )
