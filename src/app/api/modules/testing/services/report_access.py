"""Access to a person's two reports, evaluated independently of single-object mandates."""

from sqlalchemy import false, or_, select, true

from app.api.modules.events.enums import ActivityType
from app.api.modules.testing.interactive.models import QuestionnaireAttempt
from app.api.modules.testing.interactive.service import result_visibility
from app.api.modules.testing.models import TestResult
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment
from app.api.modules.users.services.professional_access import current_assignment
from app.settings import get_config


async def person_scopes(db, user, pid):
    query = select(RespondentAssignment.scopes).where(
        RespondentAssignment.respondent_id == pid,
        RespondentAssignment.psychologist_id == user.id,
        *current_assignment(),
    )
    return {scope for group in await db.scalars(query) for scope in group}


async def dossier_access(db, user, person, scopes=None):
    if scopes is None:
        scopes = await person_scopes(db, user, person.id)
    return {
        **await report_access(db, user, person.id, scopes),
        "can_assign_questionnaires": person.is_active
        and not person.is_archived
        and (user.role == UserRole.admin or bool(scopes)),
    }


def report_result_filter(user, scopes):
    if user.role == UserRole.admin and user.id in get_config().care_leaders:
        return true()
    if user.role != UserRole.psychologist:
        return false()
    directions = [
        d
        for d in ActivityType
        if (d.value if d in ("ppv", "ppsp") else "pss") in scopes
    ]
    ordinary = or_(
        TestResult.attempt_id.is_(None),
        TestResult.attempt_id.in_(
            select(QuestionnaireAttempt.id).where(
                QuestionnaireAttempt.mandate_id.is_(None)
            )
        ),
    )
    return (
        ordinary
        & result_visibility(user)
        & or_(
            TestResult.psychologist_id == user.id,
            TestResult.activity_type.in_(directions),
        )
    )


async def report_access(db, user, pid, scopes=None):
    if scopes is None:
        scopes = await person_scopes(db, user, pid)
    head = user.role == UserRole.admin and user.id in get_config().care_leaders
    source = (
        select(TestResult.id)
        .where(TestResult.respondent_id == pid, report_result_filter(user, scopes))
        .limit(1)
    )
    return {
        "can_view_summary": head
        or (user.role == UserRole.psychologist and bool(scopes)),
        "can_view_testing_report": head or bool(await db.scalar(source)),
    }
