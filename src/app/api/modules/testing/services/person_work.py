"""Read-only projection of a person's work. Commands remain in their owning modules."""

from datetime import date
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import (
    Integer,
    String,
    and_,
    case,
    cast,
    exists,
    func,
    literal,
    or_,
    select,
    text,
    union_all,
)
from sqlalchemy.orm import aliased

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.models import AdaptationPeriod, AdaptationStage
from app.api.modules.adaptation.routes import status as stage_status
from app.api.modules.adaptation.routes import window as stage_window
from app.api.modules.care.access import has_care_scope
from app.api.modules.care.models import CarePlan, CareVisit
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.recovery.service import personal_event
from app.api.modules.selection.models import SelectionCase
from app.api.modules.selection.routes import visible as visible_case
from app.api.modules.testing.interactive.models import QuestionnaireAttempt as Attempt
from app.api.modules.testing.interactive.models import QuestionnaireVersion
from app.api.modules.testing.interactive.service import result_visibility, visibility
from app.api.modules.testing.models import (
    InterviewProtocol,
    Methodic,
    PpvCertificate,
    PpvProtocol,
    TestResult,
)
from app.api.modules.testing.services.report_access import person_scopes, report_access
from app.api.modules.testing.workflow.models import Assessment, AssessmentItem
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import ProfessionalMandate, User
from app.api.modules.users.services.professional_access import (
    valid_dates,
)
from app.settings import get_config


def row(kind, key, day, owner, direction, title, state, *, context=None):
    def column(value):
        return literal(value) if value is None or isinstance(value, str) else value

    return select(
        literal(kind).label("kind"),
        key.label("id"),
        cast(day, String).label("day"),
        owner.label("owner"),
        cast(column(direction), String).label("direction"),
        column(title).label("title"),
        cast(column(state), String).label("state"),
        cast(column(context), String).label("context"),
    )


async def timeline(
    uow,
    pid,
    user,
    *,
    history=False,
    kind=None,
    direction=None,
    since=None,
    until=None,
    cursor=None,
    limit=30,
):
    db = uow.session
    person = await db.get(User, pid)
    if not person or person.role != UserRole.respondent:
        raise HTTPException(404, "КПС не знайдено")
    if since and until and since > until:
        raise HTTPException(422, "Перевірте межі періоду")
    today = kyiv_day()
    care_scope = await has_care_scope(uow, pid, user)
    head = user.role == UserRole.admin and user.id in get_config().care_leaders
    granted_scopes = await person_scopes(db, user, pid)
    professional = head or user.role == UserRole.psychologist
    grant = select(ProfessionalMandate).where(
        ProfessionalMandate.recipient_id == user.id,
        ProfessionalMandate.applied_at.is_not(None),
        ProfessionalMandate.revoked_at.is_(None),
        *valid_dates(ProfessionalMandate, today),
        literal(not person.is_archived),
    )

    def dated(ts):
        # The business date of a timestamp follows Kyiv. Date columns already are local dates.
        return (
            func.to_char(func.timezone("Europe/Kyiv", ts), "YYYY-MM-DD")
            if db.get_bind().dialect.name == "postgresql"
            else func.date(ts)
        )

    def obj_right(model, owner, fk):
        return or_(
            literal(head),
            and_(
                owner == user.id,
                or_(literal(care_scope), grant.where(fk == model.id).exists()),
            ),
        )

    responsible = (Event.psychologist_id == user.id) | Event.assignees.any(
        EventAssignee.user_id == user.id
    )
    authorized_event = literal(head) | responsible
    open_event = ~Event.status.in_(
        [EventStatus.CANCELLED, EventStatus.COMPLETED]
    ) & Event.is_archived.is_(False)

    own_plan = exists(
        select(CareVisit.event_id)
        .join(CarePlan, CarePlan.id == CareVisit.plan_id)
        .where(
            CareVisit.event_id == Event.id,
            CarePlan.respondent_id == pid,
            CarePlan.primary_id == user.id,
            grant.where(ProfessionalMandate.plan_id == CarePlan.id).exists(),
        )
    )
    visit_right = (literal(care_scope) & authorized_event) | (
        (Event.psychologist_id == user.id) & own_plan
    )
    visits = row(
        "visit",
        Event.id,
        Event.date,
        Event.psychologist_id,
        "pss",
        "Індивідуальний прийом",
        Event.status,
        context=Event.start_time,
    ).where(
        Event.respondent_id == pid, Event.activity_type == ActivityType.AID, visit_right
    )
    events = row(
        "event",
        Event.id,
        Event.date,
        Event.psychologist_id,
        Event.activity_type,
        case(
            (
                Event.activity_type == ActivityType.RECOVERY,
                func.coalesce(func.nullif(Event.content, ""), "Відновлення"),
            ),
            else_="Захід",
        ),
        Event.status,
        context=Event.start_time,
    ).where(
        or_(
            and_(
                Event.activity_type != ActivityType.RECOVERY, Event.respondent_id == pid
            ),
            and_(
                Event.activity_type == ActivityType.RECOVERY,
                literal(care_scope),
                personal_event(db, pid),
            ),
        ),
        Event.activity_type != ActivityType.AID,
        authorized_event,
    )
    cases = row(
        "case",
        SelectionCase.id,
        SelectionCase.opened,
        SelectionCase.owner_id,
        "ppv",
        "Справа ППВ",
        SelectionCase.state,
    ).where(SelectionCase.respondent_id == pid, visible_case(user))
    plans = row(
        "plan",
        CarePlan.id,
        dated(CarePlan.created_at),
        CarePlan.primary_id,
        "pss",
        "План психологічної допомоги",
        CarePlan.state,
    ).where(
        CarePlan.respondent_id == pid,
        obj_right(CarePlan, CarePlan.primary_id, ProfessionalMandate.plan_id),
    )
    enrolled = AdaptationPeriod.enrolled
    if db.get_bind().dialect.name == "postgresql":
        tenth_month = func.date(enrolled + text("interval '10 months'"))
    else:
        last_day = func.strftime(
            "%d", func.date(enrolled, "start of month", "+11 months", "-1 day")
        )
        offset = (
            func.min(
                cast(func.strftime("%d", enrolled), Integer), cast(last_day, Integer)
            )
            - 1
        )
        tenth_month = func.date(
            enrolled, "start of month", "+10 months", func.printf("+%d days", offset)
        )
    stage_start = case(
        (AdaptationStage.ordinal == 1, enrolled),
        (AdaptationStage.ordinal == 2, tenth_month),
        else_=AdaptationStage.starts,
    )
    stages = (
        row(
            "stage",
            AdaptationStage.id,
            func.coalesce(
                AdaptationStage.completed,
                stage_start,
            ),
            AdaptationPeriod.psychologist_id,
            "pss",
            literal("Етап адаптації · ") + cast(AdaptationStage.ordinal, String),
            case((AdaptationStage.completed.is_not(None), "completed"), else_="open"),
            context=AdaptationPeriod.id,
        )
        .join(AdaptationPeriod, AdaptationPeriod.id == AdaptationStage.period_id)
        .where(
            AdaptationPeriod.respondent_id == pid,
            obj_right(
                AdaptationPeriod,
                AdaptationPeriod.psychologist_id,
                ProfessionalMandate.period_id,
            ),
            or_(
                AdaptationStage.completed.is_not(None),
                AdaptationStage.ordinal > 2,
                AdaptationPeriod.first_contract.is_(True),
            ),
        )
    )
    # A member of an examination has its own result, but only one assignment entry.
    attempts = (
        row(
            "attempt",
            Attempt.id,
            dated(Attempt.created_at),
            Attempt.assigned_by_id,
            Attempt.activity_type,
            QuestionnaireVersion.title,
            case(
                (
                    (Attempt.status == "scored") & Attempt.reviewed_at.is_(None),
                    "awaiting_review",
                ),
                else_=Attempt.status,
            ),
            context=Attempt.event_id,
        )
        .join(QuestionnaireVersion, QuestionnaireVersion.id == Attempt.version_id)
        .where(
            Attempt.respondent_id == pid,
            literal(professional),
            visibility(user),
            ~exists(
                select(AssessmentItem.attempt_id).where(
                    AssessmentItem.attempt_id == Attempt.id
                )
            ),
        )
    )
    total = func.count(Attempt.id)
    complete = func.sum(case((Attempt.status == "scored", 1), else_=0))
    active_tests = func.sum(
        case((Attempt.status.in_(("assigned", "in_progress")), 1), else_=0)
    )
    pending_tests = func.sum(
        case(((Attempt.status == "scored") & Attempt.reviewed_at.is_(None), 1), else_=0)
    )
    cancelled_tests = func.sum(case((Attempt.status == "cancelled", 1), else_=0))
    sets = (
        row(
            "assessment",
            Assessment.id,
            dated(Assessment.created_at),
            Assessment.owner_id,
            Assessment.activity_type,
            Assessment.name,
            case(
                (cancelled_tests > 0, "interrupted"),
                ((complete == total) & (pending_tests > 0), "awaiting_review"),
                (complete == total, "scored"),
                (
                    func.sum(case((Attempt.started_at.is_not(None), 1), else_=0)) > 0,
                    "in_progress",
                ),
                else_="assigned",
            ),
            context=Assessment.event_id,
        )
        .join(AssessmentItem, AssessmentItem.assessment_id == Assessment.id)
        .join(Attempt, Attempt.id == AssessmentItem.attempt_id)
        .where(Assessment.respondent_id == pid, literal(professional))
        .group_by(Assessment.id)
        .having(func.sum(case((visibility(user), 1), else_=0)) == total)
    )
    if history:
        results = (
            row(
                "result",
                TestResult.id,
                TestResult.test_date,
                TestResult.psychologist_id,
                TestResult.activity_type,
                Methodic.name,
                "completed",
            )
            .join(Methodic, Methodic.id == TestResult.methodic_id)
            .where(
                TestResult.respondent_id == pid,
                literal(professional),
                result_visibility(user),
                or_(
                    literal(head or bool(granted_scopes)),
                    TestResult.psychologist_id == user.id,
                ),
            )
        )
        sources = [visits, events, cases, plans, stages, attempts, sets, results]
        for tag, model, date_field, label in [
            (
                "interview",
                InterviewProtocol,
                InterviewProtocol.interview_date,
                "Бесіда",
            ),
            (
                "certificate",
                PpvCertificate,
                PpvCertificate.certificate_date,
                "Довідка ППВ",
            ),
            ("protocol", PpvProtocol, PpvProtocol.protocol_date, "Протокол ППВ"),
        ]:
            sources.append(
                row(
                    tag,
                    model.id,
                    date_field,
                    model.psychologist_id,
                    getattr(model, "activity_type", "ppv"),
                    label,
                    "recorded",
                ).where(
                    model.respondent_id == pid,
                    literal(professional),
                    or_(
                        literal(head),
                        model.psychologist_id == user.id,
                        literal("ppv" in granted_scopes)
                        if tag != "interview"
                        else case(
                            (
                                model.activity_type == "ppv",
                                literal("ppv" in granted_scopes),
                            ),
                            (
                                model.activity_type == "ppsp",
                                literal("ppsp" in granted_scopes),
                            ),
                            else_=literal("pss" in granted_scopes),
                        ),
                    ),
                )
            )
    else:
        sources = [
            visits.where(open_event),
            events.where(open_event),
            cases.where(SelectionCase.state.in_(("open", "paused"))),
            plans.where(CarePlan.state == "active"),
            stages.where(
                AdaptationPeriod.closed.is_(False), AdaptationStage.completed.is_(None)
            ),
            attempts.where(
                or_(
                    Attempt.status.in_(("assigned", "in_progress")),
                    (Attempt.status == "scored") & Attempt.reviewed_at.is_(None),
                )
            ),
            sets.having((active_tests > 0) | (pending_tests > 0)),
        ]
    entries = union_all(*sources).subquery()
    owner = aliased(User)
    key_day = func.coalesce(entries.c.day, "")
    query = select(
        entries, owner.username, owner.first_name, owner.last_name
    ).outerjoin(owner, owner.id == entries.c.owner)
    if kind:
        query = query.where(entries.c.kind == kind)
    if direction:
        direction_group = case(
            (entries.c.direction.in_(("ppv", "ppsp")), entries.c.direction), else_="pss"
        )
        query = query.where(direction_group == direction)
    if since:
        query = query.where(entries.c.day >= since.isoformat())
    if until:
        query = query.where(entries.c.day <= until.isoformat())
    clock = case(
        (entries.c.kind.in_(("visit", "event")), func.coalesce(entries.c.context, "")),
        else_="",
    )
    if cursor:
        try:
            day, tag, hour, raw = cursor.split("|")
            if day:
                date.fromisoformat(day)
            anchor = UUID(raw)
        except ValueError as exc:
            raise HTTPException(422, "Некоректний покажчик сторінки") from exc
        query = query.where(
            or_(
                key_day < day if history else key_day > day,
                and_(key_day == day, entries.c.kind > tag),
                and_(
                    key_day == day,
                    entries.c.kind == tag,
                    clock < hour if history else clock > hour,
                ),
                and_(
                    key_day == day,
                    entries.c.kind == tag,
                    clock == hour,
                    entries.c.id > anchor,
                ),
            )
        )
    records = (
        (
            await db.execute(
                query.order_by(
                    key_day.desc() if history else key_day.asc(),
                    entries.c.kind,
                    clock.desc() if history else clock.asc(),
                    entries.c.id,
                ).limit(limit + 1)
            )
        )
        .mappings()
        .all()
    )
    stage_ids = [r["id"] for r in records[:limit] if r["kind"] == "stage"]
    statuses = {}
    if stage_ids:
        pairs = await db.execute(
            select(AdaptationPeriod, AdaptationStage)
            .join(AdaptationStage, AdaptationStage.period_id == AdaptationPeriod.id)
            .where(AdaptationStage.id.in_(stage_ids))
        )
        for period, stage in pairs:
            statuses[stage.id] = stage_status(
                *stage_window(period, stage),
                stage.completed,
                standard=stage.ordinal <= 2,
                today=today,
            )
    items = []
    for item in records[:limit]:
        items.append(
            {
                key: item[key]
                for key in (
                    "id",
                    "kind",
                    "day",
                    "state",
                    "direction",
                    "title",
                    "context",
                )
            }
            | {
                "state": statuses.get(item["id"], item["state"]),
                "responsible": " ".join(
                    filter(None, (item["last_name"], item["first_name"]))
                )
                or item["username"],
            }
        )
    last = records[limit - 1] if len(records) > limit else None
    hour = last["context"] if last and last["kind"] in ("visit", "event") else None
    return {
        "items": items,
        "can_view_care": care_scope,
        **await report_access(db, user, pid, granted_scopes),
        "next": f"{last['day'] or ''}|{last['kind']}|{hour or ''}|{last['id']}"
        if last
        else None,
        "can_start_visit": care_scope
        and not person.is_archived
        and get_config().care_writes_enabled,
    }
