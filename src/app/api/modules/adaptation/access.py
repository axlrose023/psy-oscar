from sqlalchemy import and_, case, func, literal, or_, select

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.models import (
    AdaptationMeeting,
    AdaptationPeriod,
    AdaptationStage,
)
from app.api.modules.care.access import (
    assigned_care_people,
    calendar_person_name,
    care_leader_has_scope,
)
from app.api.modules.events.enums import ActivityType
from app.api.modules.events.models import Event
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import ProfessionalMandate, User
from app.api.modules.users.services.professional_access import valid_dates


def period_access(user, day):
    grants = select(ProfessionalMandate.id).where(
        ProfessionalMandate.period_id == AdaptationPeriod.id,
        ProfessionalMandate.recipient_id == user.id,
        ProfessionalMandate.applied_at.is_not(None),
        ProfessionalMandate.revoked_at.is_(None),
        *valid_dates(ProfessionalMandate, day),
    )
    mandate = and_(
        literal(user.is_active and not user.is_archived),
        AdaptationPeriod.psychologist_id == user.id,
        User.is_archived.is_(False),
        grants.exists(),
    )
    ordinary = (
        literal(care_leader_has_scope(user))
        if user.role == UserRole.admin
        else and_(
            AdaptationPeriod.psychologist_id == user.id,
            AdaptationPeriod.respondent_id.in_(assigned_care_people(user.id)),
        )
    )
    return or_(mandate, and_(User.role == UserRole.respondent, ordinary))


def visible_period(user, day):
    if user.role == UserRole.admin:
        return literal(care_leader_has_scope(user))
    return period_access(user, day)


def calendar_meeting_names(user):
    """Use the period's access for linked meetings and the recorded label for standalone events."""
    label = case(
        (AdaptationMeeting.event_id.is_(None), Event.respondent_name),
        (
            visible_period(user, kyiv_day()),
            func.coalesce(
                func.nullif(Event.respondent_name, ""), calendar_person_name()
            ),
        ),
    )
    return (
        select(Event.id, label.label("name"))
        .select_from(Event)
        .outerjoin(AdaptationMeeting, AdaptationMeeting.event_id == Event.id)
        .outerjoin(AdaptationStage, AdaptationStage.id == AdaptationMeeting.stage_id)
        .outerjoin(AdaptationPeriod, AdaptationPeriod.id == AdaptationStage.period_id)
        .outerjoin(User, User.id == AdaptationPeriod.respondent_id)
        .where(Event.activity_type == ActivityType.ADAPTATION)
    )
