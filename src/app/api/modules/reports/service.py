"""Clinical reporting from confirmed source records, scoped before presentation."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal
from hashlib import sha256
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, or_, select

from app.api.modules.adaptation.models import (
    AdaptationDocument,
    AdaptationPeriod,
    AdaptationStage,
)
from app.api.modules.care.models import CareCertificate, CareVisit
from app.api.modules.events.models import (
    Event,
    EventAssignee,
    EventHistory,
    ScheduleChange,
)
from app.api.modules.recovery.models import RecoveryRecord
from app.api.modules.reports.schema import LABELS
from app.api.modules.reports.workload import EXTRA, annual_workload
from app.api.modules.selection.models import (
    CaseEntry,
    CaseFile,
    CaseRegistration,
    SelectionCase,
)
from app.api.modules.selection.routes import leader
from app.api.modules.testing.interactive.models import QuestionnaireAttempt
from app.api.modules.testing.models import (
    GroupProtocol,
    InterviewProtocol,
    Methodic,
    PpvCertificate,
    PpvProtocol,
    TestResult,
)
from app.api.modules.testing.services.report_access import (
    report_access,
    report_result_filter,
)
from app.api.modules.testing.training.models import TrainingRecord
from app.api.modules.testing.training.service import label
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import (
    current_assignment,
    may_manage_staff,
)

DIRECTIONS = {
    "ppv": "ППВ",
    "ppsp": "ППсП",
    "adaptation": "Адаптація",
    "screening": "Скринінг",
    "aid": "Психологічна допомога",
    "spd": "Дослідження підрозділу",
    "other": "Додаткові заходи",
    "recovery": "Відновлення",
}
STATES = {
    "draft": "Чернетка",
    "planned": "Заплановано",
    "completed": "Проведено",
    "postponed": "Перенесено",
    "overdue": "Прострочено",
    "cancelled": "Скасовано",
}


def digest(value):
    return sha256(
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode()
    ).hexdigest()


def as_instant(value):
    moment = datetime.fromisoformat(value)
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def now():
    return datetime.now(ZoneInfo("Europe/Kyiv"))


def scope_for(direction):
    return direction if direction in ("ppv", "ppsp") else "pss"


def direction_label(filters):
    return ", ".join(DIRECTIONS[direction] for direction in filters.selected_directions)


async def authorize(db, user, f):
    head = leader(user)
    staff_report = (
        f.scope == "psychologist"
        and f.psychologist is not None
        and f.psychologist != user.id
        and await may_manage_staff(db, user, f.psychologist)
    )
    if not staff_report and not head and user.role != UserRole.psychologist:
        raise HTTPException(403, "Потрібні повноваження психолога")
    if (
        not staff_report
        and not head
        and (f.scope in {"unit", "centre"} or f.psychologist not in (None, user.id))
    ):
        raise HTTPException(
            403, "Зведення за підрозділ або іншого психолога доступне керівнику"
        )
    rights = {}
    if not head:
        a = RespondentAssignment
        today = now().date()
        query = select(a.respondent_id, a.scopes).where(
            a.psychologist_id == user.id,
            *current_assignment(today),
        )
        if f.person:
            query = query.where(a.respondent_id == f.person)
        for pid, scopes in (await db.execute(query)).all():
            rights.setdefault(pid, set()).update(scopes)
    title = "Центр"
    if f.person:
        if not head and (
            f.person not in rights
            or any(
                scope_for(direction) not in rights[f.person]
                for direction in f.selected_directions
            )
        ):
            raise HTTPException(403, "Потрібне чинне закріплення за напрямом")
        person = await db.get(User, f.person)
        if not person or person.role != UserRole.respondent:
            raise HTTPException(404, "Картку не знайдено")
        title = label(person)
    elif f.scope == "psychologist":
        person = await db.get(User, f.psychologist or user.id)
        if not person or person.role == UserRole.respondent:
            raise HTTPException(404, "Психолога не знайдено")
        title = label(person)
    elif f.scope == "unit":
        title = f.unit or "Підрозділ не вказано"
    return head, rights, title


async def personal_sections(db, user, pid, head, scopes):
    available = set(LABELS) - {"screening"}
    if not head:
        required = {
            "visits": "pss",
            "recovery": "pss",
            "adaptation": "pss",
            "training": "ppsp",
        }
        available -= {key for key, scope in required.items() if scope not in scopes}
        if not (await report_access(db, user, pid, scopes))["can_view_testing_report"]:
            available.discard("tests")
    return available


async def snapshot(db, user, f):
    head, rights, title = await authorize(db, user, f)
    worker = (f.psychologist or user.id) if f.scope == "psychologist" else None
    personal = f.scope == "person"
    sections = set(f.sections)
    if personal:
        sections &= await personal_sections(
            db, user, f.person, head, rights.get(f.person, set())
        )
    rows = {k: [] for k in LABELS if k in sections}
    people = set()
    named_screening = set()
    directions = set(f.selected_directions)

    def allows(pid, activity):
        return head or scope_for(activity) in rights.get(pid, set())

    def add(
        section,
        key,
        day,
        direction,
        text,
        unit=None,
        pid=None,
        detail="",
        url="",
        fact=False,
        extra=None,
    ):
        if (
            section not in sections
            or not f.start <= day <= f.end
            or (directions and direction not in directions)
        ):
            return
        if personal and (pid != f.person or not allows(pid, direction)):
            return
        if f.scope == "unit" and (unit or None) != (f.unit or None):
            return
        row = {
            "id": str(key),
            "date": day.isoformat(),
            "direction": str(direction),
            "title": text,
            "unit": unit or None,
            "detail": detail,
            "url": url,
        }
        if extra:
            row.update(extra)
        rows[section].append(row)
        if fact and pid:
            people.add(pid)
            if section == "tests" and direction == "screening":
                named_screening.add(pid)

    def authority(q, author):
        if worker:
            return q.where(author == worker)
        return q

    def individual(q, pid):
        return q.where(pid == f.person) if personal else q

    evt = Event

    def event_scope(q):
        who = worker or (None if head else user.id)
        return (
            q.where(
                or_(
                    evt.psychologist_id == who,
                    evt.assignees.any(EventAssignee.user_id == who),
                )
            )
            if who
            else q
        )

    eq = (
        select(
            evt.id,
            evt.date,
            evt.activity_type,
            evt.status,
            evt.target_unit,
            evt.respondent_id,
            evt.is_archived,
            evt.actual_count,
            evt.extra_work,
            evt.is_controlled,
            evt.execution_deadline,
            RecoveryRecord.data.label("recovery_data"),
            TrainingRecord.unit.label("training_unit"),
            TrainingRecord.attendance.label("training_attendance"),
        )
        .outerjoin(TrainingRecord, TrainingRecord.event_id == evt.id)
        .outerjoin(RecoveryRecord, RecoveryRecord.event_id == evt.id)
    )
    schedule_counts = None
    if "events" in sections:
        from app.api.modules.events.schedule import DUE_STATES
        from app.api.modules.recovery.service import attended, personal_event

        calendar = event_scope(eq).where(evt.date.between(f.start, f.end))
        if personal:
            calendar = calendar.where(
                or_(
                    and_(
                        evt.activity_type != "recovery", evt.respondent_id == f.person
                    ),
                    and_(evt.activity_type == "recovery", personal_event(db, f.person)),
                )
            )
        events = (await db.execute(calendar)).all()
        changes = {}
        if events:
            history = (
                await db.execute(
                    select(EventHistory.event_id, ScheduleChange.details)
                    .join(ScheduleChange)
                    .where(EventHistory.event_id.in_(calendar.with_only_columns(evt.id, maintain_column_froms=True)))
                    .order_by(EventHistory.id)
                )
            ).all()
            for eid, change in history:
                changes.setdefault(eid, change["before"])
        current = now()
        for e in events:
            deadline = e.execution_deadline
            if deadline and deadline.tzinfo is None:
                deadline = deadline.replace(tzinfo=UTC)
            state = (
                "overdue"
                if (
                    e.is_controlled
                    and not e.is_archived
                    and e.status in DUE_STATES
                    and deadline
                    and deadline <= current
                )
                else e.status
            )
            detail = [STATES[state] + (" · Архів" if e.is_archived else "")]
            initial = changes.get(e.id)
            if initial and (
                initial["date"] != e.date.isoformat() or initial["status"] != str(state)
            ):
                detail.append(
                    f"Попередній план: {initial['date']} · {STATES[initial['status']]}"
                )
            if (
                initial
                and initial["deadline"]
                and (not deadline or as_instant(initial["deadline"]) != deadline)
            ):
                detail.append("Попередній строк: " + initial["deadline"])
            if deadline:
                qualifier = "Строк" if e.is_controlled else "Орієнтовний строк"
                detail.append(
                    qualifier
                    + " "
                    + deadline.astimezone(current.tzinfo).strftime("%d.%m.%Y %H:%M")
                )
            elif e.is_controlled:
                detail.append("Строк не вказано")
            u = e.training_unit or e.target_unit
            add(
                "events",
                e.id,
                e.date,
                e.activity_type,
                EXTRA.get((e.extra_work or {}).get("kind"), DIRECTIONS[e.activity_type])
                if e.activity_type == "other" else DIRECTIONS[e.activity_type],
                u,
                f.person if personal else e.respondent_id,
                " · ".join(detail),
                fact=e.status == "completed"
                and e.actual_count != 0
                and (e.activity_type != "other" or e.actual_count == 1)
                and e.activity_type not in ("recovery", "ppsp"),
                extra={
                    "status": str(state),
                    "archived": e.is_archived,
                    **(
                        {
                            "subtype": e.extra_work.get("kind"),
                            "minutes": e.extra_work.get("minutes"),
                            "attendance": e.actual_count,
                        }
                        if e.extra_work and not personal and e.status == "completed"
                        else {}
                    ),
                },
            )
            if (
                e.activity_type in ("recovery", "ppsp")
                and state == "completed"
                and rows["events"]
                and rows["events"][-1]["id"] == str(e.id)
            ):
                named = (
                    attended(e, e.recovery_data)
                    if e.activity_type == "recovery"
                    else {
                        UUID(a["respondent_id"])
                        for a in e.training_attendance or []
                        if a["status"] == "present"
                    }
                )
                people.update(({f.person} & named) if personal else named)
        planned = [
            r
            for r in rows["events"]
            if r["status"] == "completed"
            or (
                not r["archived"] and r["status"] in {"planned", "postponed", "overdue"}
            )
        ]
        done = sum(r["status"] == "completed" for r in planned)
        schedule_counts = {
            "total": len(planned),
            "completed": done,
            "percent": round(100 * done / len(planned)) if planned else None,
        }
    if "recovery" in sections:
        from app.api.modules.recovery.service import (
            attended,
            completed_meetings,
            involving,
        )

        q = event_scope(completed_meetings()).where(evt.date.between(f.start, f.end))
        if personal:
            q = involving(q, f.person)
        for event, data in (await db.execute(q)).all():
            names = attended(event, data)
            if personal and f.person not in names:
                continue
            detail = event.result or ""
            if personal and event.respondent_id == f.person and data:
                detail = " · ".join(
                    filter(
                        None,
                        [detail, data.get("conclusion"), data.get("recommendation")],
                    )
                )
            elif not personal and event.actual_count is not None:
                detail = " · ".join(
                    filter(None, [detail, f"Присутні: {event.actual_count}"])
                )
            before = len(rows["recovery"])
            add(
                "recovery",
                event.id,
                event.date,
                event.activity_type,
                (data or {}).get("method") or event.content or "Відновлення",
                event.target_unit,
                f.person if personal else None,
                detail,
                fact=personal,
                extra={
                    "attendance": 1 if personal else event.actual_count,
                    "decompression": (data or {}).get("decompression"),
                    "minutes": (data or {}).get("minutes"),
                },
            )
            if not personal and len(rows["recovery"]) > before:
                people.update(names)
    if "visits" in sections:
        v = CareVisit
        q = (
            select(
                v.event_id,
                v.occurred,
                v.respondent_id,
                v.details,
                evt.target_unit,
                evt.psychologist_id,
            )
            .join(evt, evt.id == v.event_id)
            .where(v.occurred.between(f.start, f.end))
        )
        for key, day, pid, data, unit, performer in (
            await db.execute(individual(event_scope(q), v.respondent_id))
        ).all():
            own_contact = head or performer == user.id
            if personal and not allows(pid, "aid"):
                continue
            detail = (
                " ".join(
                    str(data[k])
                    for k in ("conclusion", "recommendation")
                    if data.get(k)
                )
                if personal and own_contact
                else ""
            )
            add(
                "visits",
                key,
                day,
                "aid",
                "Прийом",
                unit,
                pid,
                detail,
                "/care/visits/" + str(key) if personal and own_contact else "",
                True,
                {"service": data.get("service")} if not personal else None,
            )
    if "tests" in sections:
        t = TestResult
        q = (
            select(
                t.id,
                t.test_date,
                t.activity_type,
                t.respondent_id,
                Methodic.name,
                evt.target_unit,
                t.attempt_id,
                t.is_valid,
                t.notes,
                t.scale_results,
                t.scan_type,
                QuestionnaireAttempt.source_mode,
                QuestionnaireAttempt.calculation["validity"].as_string(),
            )
            .join(Methodic, Methodic.id == t.methodic_id)
            .outerjoin(evt, evt.id == t.event_id)
            .outerjoin(QuestionnaireAttempt, QuestionnaireAttempt.id == t.attempt_id)
            .where(t.test_date.between(f.start, f.end))
        )
        if personal:
            q = q.where(report_result_filter(user, rights.get(f.person, set())))
        for key, day, d, pid, name, unit, attempt, valid, notes, scales, scan, source, validity in (
            await db.execute(
                individual(authority(q, t.psychologist_id), t.respondent_id)
            )
        ).all():
            if personal and not allows(pid, d):
                continue
            detail = "Електронна спроба" if attempt else "Ручний запис"
            if source == "paper":
                detail = "Паперовий бланк · перенесено відповіді"
            elif scan:
                detail = "Паперовий бланк · готові показники"
            if personal:
                if attempt:
                    detail += " · " + {
                        "valid": "Оцінено за правилами методики",
                        "invalid": "Є ознаки недостовірності",
                        "indeterminate": "Потрібна методична перевірка",
                    }.get(validity, "Достовірність не оцінено автоматично")
                elif valid is False:
                    detail += " · Позначено як недостовірний"
                if notes:
                    detail += ". " + notes
                if isinstance(scales, dict):
                    detail += ". " + ", ".join(
                        f"{k}: {v}"
                        for k, v in scales.items()
                        if isinstance(v, (str, float, int))
                    )
            add(
                "tests",
                key,
                day,
                d,
                name,
                unit,
                pid,
                detail,
                "/questionnaires/" + str(attempt) if attempt and personal else "",
                True,
            )
    if "interviews" in sections:
        i = InterviewProtocol
        q = (
            select(
                i.id,
                i.interview_date,
                i.activity_type,
                i.respondent_id,
                i.conclusion,
                evt.target_unit,
            )
            .outerjoin(evt, evt.id == i.event_id)
            .where(i.interview_date.between(f.start, f.end))
        )
        for key, day, d, pid, note, unit in (
            await db.execute(
                individual(authority(q, i.psychologist_id), i.respondent_id)
            )
        ).all():
            add(
                "interviews",
                key,
                day,
                d,
                "Психодіагностична бесіда",
                unit,
                pid,
                note or "" if personal else "",
                fact=True,
            )
    if "training" in sections:
        t = TrainingRecord
        q = (
            select(
                t.event_id,
                t.session_date,
                t.topic,
                t.unit,
                t.unit_minutes,
                t.actual_units,
                t.attendance,
                t.civilian_count,
                t.session_kind,
            )
            .join(evt, evt.id == t.event_id)
            .where(t.session_date.between(f.start, f.end), evt.status == "completed")
        )
        for (
            key,
            day,
            topic,
            unit,
            minutes,
            hours,
            attendance,
            civilians,
            session_kind,
        ) in (
            await db.execute(
                q.where(t.leader_id == worker) if worker else event_scope(q)
            )
        ).all():
            present = {
                p["respondent_id"]: p for p in attendance if p["status"] == "present"
            }
            if personal and str(f.person) not in present:
                continue
            person = present.get(str(f.person), {})
            amount = person.get("credited_units") if personal else hours
            detail = f"{amount if amount is not None else '—'} навч. год · " + (
                f"{minutes} хв / год" if minutes else "тривалість не вказано"
            )
            before = len(rows["training"])
            add(
                "training",
                key,
                day,
                "ppsp",
                topic,
                unit,
                f.person,
                detail,
                "/planning/ppsp?event=" + str(key),
                True,
                {
                    **(
                        {
                            "present": len(present),
                            "civilian": civilians,
                            "session_kind": session_kind,
                        }
                        if not personal
                        else {}
                    ),
                    "minutes": minutes,
                    "hours": str(amount) if amount is not None else None,
                },
            )
            if not personal and len(rows["training"]) > before:
                people.update(present)
    if "screening" in sections:
        g = GroupProtocol
        q = (
            select(g.event_id, g.method, g.recorded, evt.activity_type)
            .join(evt, evt.id == g.event_id)
            .where(g.finalized_at.is_not(None))
        )
        for key, method, data, d in (await db.execute(event_scope(q))).all():
            day = date.fromisoformat(data["ends"])
            accepted = data["received"] - data["excluded"]
            listed = data["listed"]
            add(
                "screening",
                f"{key}/{method}",
                day,
                d,
                "Груповий протокол",
                data["unit"],
                detail=f"Прийнято бланків: {accepted}. Отримано: {data['received']}. Чисельність: {listed if listed is not None else 'невідома'}.",
                extra={
                    "accepted": accepted,
                    "received": data["received"],
                    "population": listed,
                },
            )
    keys = set()
    if "adaptation" in sections or "documents" in sections:
        a = AdaptationPeriod
        s = AdaptationStage

        if "adaptation" in sections:
            q = (
                select(
                    s.id,
                    s.completed,
                    s.ordinal,
                    s.notes,
                    a.respondent_id,
                    s.history,
                    a.psychologist_id,
                )
                .join(a, a.id == s.period_id)
                .where(s.completed.between(f.start, f.end))
            )
            for key, day, n, notes, pid, history, current_owner in await db.execute(
                individual(q, a.respondent_id)
            ):
                author = next(
                    (
                        x.get("author")
                        for x in reversed(history or [])
                        if x.get("values", {}).get("verdict")
                        and x.get("values", {}).get("last_day") == day.isoformat()
                    ),
                    None,
                )
                if worker and author != str(worker):
                    continue
                add(
                    "adaptation",
                    key,
                    day,
                    "adaptation",
                    f"Етап {n}",
                    pid=pid,
                    detail=notes.get("recommendation", "")
                    if personal and (head or current_owner == user.id)
                    else ("Виконавця не встановлено" if not author else ""),
                    fact=True,
                )
        if "documents" in sections:
            doc = AdaptationDocument
            q = (
                select(doc.id, doc.issued, doc.number, a.respondent_id)
                .join(s, s.id == doc.stage_id)
                .join(a, a.id == s.period_id)
                .where(doc.issued.between(f.start, f.end))
            )
            for key, day, num, pid in (
                await db.execute(
                    individual(authority(q, doc.issuer_id), a.respondent_id)
                )
            ).all():
                add(
                    "documents",
                    key,
                    day,
                    "adaptation",
                    "Документ адаптації",
                    pid=pid,
                    detail=num if personal else "",
                )
            c = SelectionCase
            doc = CaseFile
            q = (
                select(
                    doc.id,
                    CaseRegistration.registered,
                    doc.title,
                    c.respondent_id,
                    c.id,
                    CaseEntry.request_data,
                )
                .join(c, c.id == doc.case_id)
                .join(CaseRegistration, CaseRegistration.file_id == doc.id)
                .outerjoin(CaseEntry, CaseEntry.id == doc.id)
                .where(
                    CaseRegistration.registered.between(f.start, f.end),
                    doc.kind.in_(("signed_final", "signed_stage", "certificate")),
                )
            )
            packets = (await db.execute(individual(q, c.respondent_id))).all()
            keys = {
                UUID(v)
                for *_, entry in packets
                if (v := (entry or {}).get("source_certificate_id"))
            }
            authors = (
                dict(
                    (
                        await db.execute(
                            select(
                                PpvCertificate.id, PpvCertificate.psychologist_id
                            ).where(PpvCertificate.id.in_(keys))
                        )
                    ).all()
                )
                if keys
                else {}
            )
            for key, day, doc_title, pid, case, entry in packets:
                source = (entry or {}).get("source_certificate_id")
                author = authors.get(UUID(source)) if source else None
                if worker and author != worker:
                    continue
                add(
                    "documents",
                    key,
                    day,
                    "ppv",
                    doc_title if personal else "Зареєстрована довідка ППВ",
                    pid=pid,
                    detail="" if personal or author else "Виконавця не встановлено",
                    url="/selection/" + str(case) if personal else "",
                )
            doc = CareCertificate
            q = (
                select(
                    doc.id,
                    doc.registered_on,
                    doc.register_number,
                    evt.respondent_id,
                    evt.target_unit,
                )
                .join(evt, evt.id == doc.event_id)
                .where(doc.registered_on.between(f.start, f.end))
            )
            for key, day, num, pid, unit in (
                await db.execute(individual(event_scope(q), evt.respondent_id))
            ).all():
                add(
                    "documents",
                    key,
                    day,
                    "aid",
                    "Зареєстрована довідка",
                    unit,
                    pid,
                    num if personal else "",
                )
    if "documents" in sections:
        for model, field, title_doc in (
            (PpvCertificate, PpvCertificate.certificate_date, "Довідка ППВ"),
            (PpvProtocol, PpvProtocol.protocol_date, "Протокол ППВ"),
        ):
            q = select(
                model.id, field, model.respondent_id, evt.target_unit
            ).select_from(model)
            if model is PpvProtocol:
                q = q.outerjoin(
                    PpvCertificate, PpvCertificate.id == model.certificate_id
                )
            q = q.outerjoin(evt, evt.id == PpvCertificate.event_id).where(
                field.between(f.start, f.end)
            )
            for key, day, pid, unit in (
                await db.execute(
                    individual(authority(q, model.psychologist_id), model.respondent_id)
                )
            ).all():
                # This source is a clinical finding. Registration of signed copies is
                # counted separately above. Keep the historical protocol in the inventory.
                if model is PpvProtocol or personal and key not in keys:
                    add(
                        "documents",
                        key,
                        day,
                        "ppv",
                        title_doc if model is PpvProtocol else "Висновок ППВ",
                        unit,
                        pid,
                    )
    for values in rows.values():
        values.sort(key=lambda r: (r["date"], r["id"]), reverse=True)
    training_hours = {}
    for r in rows.get("training", []):
        k = str(r["minutes"] or "unknown")
        agg = training_hours.setdefault(
            k, {"minutes": r["minutes"], "sum": None, "missing": 0}
        )
        if r["hours"] is None:
            agg["missing"] += 1
        else:
            agg["sum"] = str(Decimal(agg["sum"] or "0") + Decimal(r["hours"]))
    person_row = await db.get(User, f.person) if personal else None
    return {
        "family_relation": (person_row.family_relation or "Не вказано")
        if person_row and person_row.personnel_category == "family"
        else None,
        "recovery_attendance": {
            "visits": sum(row["attendance"] or 0 for row in rows["recovery"]),
            "unknown": sum(row["attendance"] is None for row in rows["recovery"]),
        }
        if "recovery" in rows
        else None,
        "schedule_counts": schedule_counts,
        "event_statuses": {
            status: sum(r["status"] == status for r in rows["events"])
            for status in STATES
        }
        if "events" in rows
        else None,
        "training_hours": training_hours,
        "named_screening": len(named_screening) if "tests" in rows else None,
        "layout": 1,
        "workload": await annual_workload(db, worker, f, rows),
        "filters": {
            **f.model_dump(mode="json"),
            "psychologist": str(worker) if worker else None,
        },
        "title": title,
        "rows": rows,
        "people": len({str(p) for p in people}),
        "counts": {k: len(v) for k, v in rows.items()},
    }
