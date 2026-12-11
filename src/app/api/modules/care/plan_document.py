"""A plan belongs to a person across contacts. Only released contact fields follow a handover."""

from datetime import UTC, datetime, time
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.api.modules.care.documents import CONSENT, date_label, name
from app.api.modules.care.models import CareChange, CareVisit
from app.api.modules.events.enums import EventStatus
from app.api.modules.events.models import Event
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.interactive.service import result_visibility
from app.api.modules.testing.models import TestResult
from app.api.modules.users.models import User
from app.api.modules.users.services.professional_access import is_centre_leader

KYIV = ZoneInfo("Europe/Kyiv")
GAP = "Бракує підтверджених відомостей"
CONTACT_FIELDS = ("observation", "intervention", "conclusion", "homework")


def local_moment(stamp):
    return (stamp if stamp.tzinfo else stamp.replace(tzinfo=UTC)).astimezone(KYIV)


def goal_history(changes):
    result = []
    for change in changes:
        notes = change.snapshot.get("notes", {})
        values = (notes.get("goals", ""), notes.get("indicators", ""))
        if not result or values != result[-1][2:]:
            result.append((local_moment(change.created_at), change.revision, *values))
    return result


def goals_at(history, day, hour):
    if not hour and any(row[0].date() == day for row in history):
        return "", None
    cutoff = datetime.combine(day, hour or time.min, tzinfo=KYIV)
    last = next((row for row in reversed(history) if row[0] <= cutoff), None)
    return (last[2], last[1]) if last else ("", None)


async def changes_for(db, plan):
    return (
        await db.scalars(
            select(CareChange)
            .where(CareChange.plan_id == plan.id)
            .order_by(CareChange.revision)
        )
    ).all()


async def results_for(db, plan, user):
    query = (
        select(
            TestResult, QuestionnaireVersion.version, QuestionnaireAttempt.conclusion
        )
        .join(CareVisit, CareVisit.event_id == TestResult.event_id)
        .join(Event, Event.id == CareVisit.event_id)
        .outerjoin(
            QuestionnaireAttempt, QuestionnaireAttempt.id == TestResult.attempt_id
        )
        .outerjoin(
            QuestionnaireVersion,
            QuestionnaireVersion.id == QuestionnaireAttempt.version_id,
        )
        .where(
            CareVisit.plan_id == plan.id,
            TestResult.respondent_id == plan.respondent_id,
            result_visibility(user),
        )
        .order_by(TestResult.test_date, TestResult.id)
    )
    if not is_centre_leader(user):
        query = query.where(Event.psychologist_id == user.id)
    return [
        {
            "id": str(result.id),
            "title": result.methodic.name,
            "date": str(result.test_date),
            "version": version,
            "conclusion": conclusion if result.attempt_id else result.notes,
        }
        for result, version, conclusion in (await db.execute(query)).unique()
    ]


async def actual_contacts(db, plan, user, changes):
    query = (
        select(CareVisit, Event)
        .join(Event, Event.id == CareVisit.event_id)
        .where(
            CareVisit.plan_id == plan.id,
            Event.respondent_id == plan.respondent_id,
            CareVisit.occurred.is_not(None),
            Event.status == EventStatus.COMPLETED,
        )
    )
    if not is_centre_leader(user):
        query = query.where(Event.psychologist_id == user.id)
    rows = {}
    history = goal_history(changes)
    for change in changes:
        packet = change.snapshot.get("released_contacts")
        if packet and packet["recipient_id"] == str(user.id):
            for record in packet["contacts"]:
                rows[record["event_id"]] = {**record, "released": True}
    actual = (await db.execute(query)).unique().all()
    snapshots = {}
    if actual:
        revisions = await db.execute(
            select(CareChange.event_id, CareChange.snapshot)
            .where(CareChange.event_id.in_([v.event_id for v, _ in actual]))
            .order_by(CareChange.revision)
        )
        for event_id, snapshot in revisions:
            saved = snapshot.get("contact_goals")
            if saved and saved["plan_id"] == str(plan.id):
                snapshots[event_id] = (saved["goals"], saved["revision"])
    for visit, event in actual:
        goals, goal_revision = goals_at(history, visit.occurred, event.start_time)
        if event.id in snapshots:
            goals, goal_revision = snapshots[event.id]
        key = str(event.id)
        rows[key] = {
            "event_id": key,
            "revision": visit.revision,
            "day": str(visit.occurred),
            "date": date_label(visit.occurred),
            "time": str(event.start_time or "")[:5],
            "service": visit.details["service"],
            "staff": visit.details.get("actual_specialist") or name(event.psychologist),
            "staff_id": str(event.psychologist_id),
            "goals": goals,
            "goal_revision": goal_revision,
            **{field: visit.details.get(field, "") for field in CONTACT_FIELDS},
            "outgoing_referral": visit.details.get("outgoing_referral"),
            "released": False,
        }
    return sorted(
        rows.values(), key=lambda row: (row["day"], row["time"], row["event_id"])
    )


def release_contact(row, fields):
    base = {
        key: row[key]
        for key in (
            "event_id",
            "revision",
            "day",
            "date",
            "time",
            "service",
            "staff",
            "staff_id",
        )
    }
    for key in fields:
        if key in row:
            base[key] = row[key]
    if "goals" in fields:
        base["goal_revision"] = row.get("goal_revision")
    return base


async def assemble(uow, plan, user):
    db = uow.session
    changes = await changes_for(db, plan)
    visits = await actual_contacts(db, plan, user, changes)
    person = await db.get(User, plan.respondent_id)
    p = plan.details
    owners = []
    transitions = []
    for change in changes:
        snap = change.snapshot
        for key in ("previous_owner", "primary_id"):
            item = snap.get(key)
            if item and (not owners or owners[-1] != item):
                owners.append(item)
        if snap.get("previous_owner"):
            transitions.append(change)
    known = {
        str(s.id): s
        for s in await db.scalars(
            select(User).where(User.id.in_([UUID(v) for v in set(owners)]))
        )
    }
    first = known.get(owners[0]) if owners and changes[0].revision == 1 else None
    extra = next(
        (
            known[o]
            for o in reversed(owners)
            if o in known and first and o != str(first.id)
        ),
        None,
    )

    def owner_label(key):
        return name(known[key]) if key in known else GAP

    selected = set(p.get("result_ids", []))
    results = [r for r in await results_for(db, plan, user) if r["id"] in selected]
    diagnoses = "\n".join(
        " · ".join(
            [
                r["title"],
                date_label(r["date"]),
                r["version"] or "Редакцію не вказано",
                r["conclusion"] or "Висновок ще не внесено",
            ]
        )
        for r in results
    )
    if p.get("diagnostics_status") == "not_performed":
        diagnoses = "Не проводилась"
    goal_changes = goal_history(changes)
    reviews = "\n".join(
        f"{at:%d.%m.%Y %H:%M} · {goals} · {indicators}"
        for at, _, goals, indicators in goal_changes[1:]
    )
    transfers = "\n".join(
        f"{local_moment(c.created_at):%d.%m.%Y} · {owner_label(c.snapshot['previous_owner'])} → {owner_label(c.snapshot['primary_id'])}"
        for c in transitions
    )
    referrals = [v["outgoing_referral"] for v in visits if v.get("outgoing_referral")]
    control_query = (
        select(Event.date, CareVisit.initial_request)
        .join(CareVisit, CareVisit.event_id == Event.id)
        .where(
            CareVisit.plan_id == plan.id,
            Event.status.not_in([EventStatus.CANCELLED, EventStatus.POSTPONED]),
        )
        .order_by(Event.date, Event.id)
    )
    if not is_centre_leader(user):
        control_query = control_query.where(Event.psychologist_id == user.id)
    controls = [
        f"Контроль · {date_label(day)} · {details['control_reason']}"
        for day, details in await db.execute(control_query)
        if details and details.get("control_reason")
    ]
    data = {
        **p,
        "person": name(person),
        "birth": date_label(person.birth_date),
        "position": person.position or "",
        "rank": person.military_rank or "",
        "responsible": name(first) if first else GAP,
        "staff_position": first.position or "" if first else "",
        "staff_rank": first.military_rank or "" if first else "",
        "additional_specialist": name(extra)
        if extra
        else p.get("additional_specialist", ""),
        "additional_position": extra.position or "" if extra else "",
        "additional_rank": extra.military_rank or "" if extra else "",
        "consent_record": " · ".join(
            filter(
                None, [date_label(p.get("consent_date")), CONSENT.get(p.get("consent"))]
            )
        ),
        "diagnostics": diagnoses or GAP,
        "formulation": p.get("formulation") or GAP,
        "reviews": reviews,
        "outcome": " · ".join(
            filter(None, [p.get("outcome"), p.get("prevention"), *controls])
        ),
        "tracking": f"Редакція {plan.revision}"
        + ("\n" + transfers if transfers else ""),
        "supervision": " · ".join(
            filter(None, [date_label(p.get("supervision_on")), p.get("supervision")])
        ),
        "referrals": "\n".join(
            " · ".join([date_label(r["issued_on"]), r["recipient"], r["reason"]])
            for r in referrals
        ),
        "visits": visits,
    }
    gaps = []
    if not first:
        gaps.append("Перший відповідальний")
    if not p.get("formulation"):
        gaps.append("Формулювання випадку")
    if not diagnoses or len(results) != len(selected):
        gaps.append("Відомості для психодіагностики")
    if not visits or transitions or any(not v.get("goals") for v in visits):
        gaps.append("Повнота графіка допомоги")
    data["draft_note"] = "Проєкт для перевірки" + (
        ". Потребує уточнення: " + ", ".join(gaps) if gaps else ""
    )
    return data, gaps
