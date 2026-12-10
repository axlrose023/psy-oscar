from datetime import date

from sqlalchemy import select

from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.settings import get_config


async def _psychologist_care_people(uow, person_ids, user_id):
    assignments = await uow.assignments.get_all(
        respondent_ids=list(person_ids), psychologist_id=user_id, active_only=True
    )
    today = date.today()
    return [
        assignment.respondent
        for assignment in assignments
        if "pss" in assignment.scopes
        and assignment.start_date <= today
        and (not assignment.end_date or assignment.end_date >= today)
    ]


async def has_care_scope(uow, person_id, user):
    if user.role == UserRole.admin:
        return user.id in get_config().care_leaders
    return bool(await _psychologist_care_people(uow, [person_id], user.id))


async def care_calendar_names(uow, person_ids, user):
    if user.role == UserRole.admin:
        if user.id not in get_config().care_leaders:
            return {}
        people = await uow.session.scalars(
            select(User).where(
                User.id.in_(person_ids), User.role == UserRole.respondent
            )
        )
    else:
        people = await _psychologist_care_people(uow, person_ids, user.id)
    return {
        person.id: " ".join(
            part
            for part in (person.last_name, person.first_name, person.patronymic)
            if part
        )
        or person.username
        for person in people
    }
