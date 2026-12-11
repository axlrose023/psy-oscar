"""Yearly service workload. Each count uses the source that confirms the activity."""

from collections import Counter
from datetime import date

from sqlalchemy import select

from app.api.modules.care.models import CareVisit
from app.api.modules.events.models import Event
from app.api.modules.selection.models import CaseEntry
from app.api.modules.testing.models import PpvCertificate
from app.api.modules.users.models import PersonnelCategoryFact

EXTRA = {
    "stress_group": "Групи контролю стресу",
    "children": "Підтримка дітей",
    "family_notification": "Робота у групі сповіщення родини",
    "supervision": "Супервізія та інтервізія",
    "psychologist_training": "Навчання психологів",
    "other": "Інша додаткова робота",
}


def workload_value(amount, unit):
    if amount is None:
        return "Дані не обліковувалися"
    forms = {
        "заходів": ("захід", "заходи"),
        "відвідувань": ("відвідування", "відвідування"),
        "висновків": ("висновок", "висновки"),
        "направлень": ("направлення", "направлення"),
        "прийомів": ("прийом", "прийоми"),
        "етапів": ("етап", "етапи"),
        "занять": ("заняття", "заняття"),
    }
    if unit in forms and not 11 <= amount % 100 <= 14:
        one, few = forms[unit]
        if amount % 10 == 1:
            unit = one
        elif 2 <= amount % 10 <= 4:
            unit = few
    number = str(int(amount) if amount == int(amount) else amount).replace(".", ",")
    return f"{number} {unit}"


async def annual_workload(db, worker, f, rows):
    if (
        not worker
        or f.start != date(f.start.year, 1, 1)
        or f.end != date(f.start.year, 12, 31)
    ):
        return None
    output = []

    def item(label, amount, unit):
        output.append({"label": label, "amount": amount, "unit": unit})

    ppv = "documents" in rows and f.direction in (None, "ppv")
    if ppv:
        cert = PpvCertificate
        category = (
            select(PersonnelCategoryFact.category)
            .where(
                PersonnelCategoryFact.person_id == cert.respondent_id,
                PersonnelCategoryFact.effective <= cert.certificate_date,
            )
            .order_by(
                PersonnelCategoryFact.effective.desc(),
                PersonnelCategoryFact.revision.desc(),
            )
            .limit(1)
            .correlate(cert)
            .scalar_subquery()
        )
        records = await db.execute(
            select(cert.verdict, category).where(
                cert.psychologist_id == worker,
                cert.certificate_date.between(f.start, f.end),
            )
        )
        counts = Counter()
        for verdict, cat in records:
            group = (
                "кандидати"
                if cat == "candidate"
                else "військовослужбовці"
                if cat in ("officer", "contract")
                else "інша категорія"
                if cat
                else "категорію на дату не встановлено"
            )
            counts[group, verdict] += 1
        for group in (
            "кандидати",
            "військовослужбовці",
            "інша категорія",
            "категорію на дату не встановлено",
        ):
            conditional = counts[group, "recommended_with_conditions"]
            if group in ("кандидати", "військовослужбовці") or any(
                g == group for g, _ in counts
            ):
                item(
                    "ППВ · " + group + " · рекомендовано",
                    counts[group, "recommended"] + conditional,
                    "висновків",
                )
                if conditional:
                    item(
                        "З них рекомендовано за умов · " + group,
                        conditional,
                        "висновків",
                    )
                item(
                    "ППВ · " + group + " · не рекомендовано",
                    counts[group, "not_recommended"],
                    "висновків",
                )
        issued = list(
            await db.scalars(
                select(CaseEntry.id).where(
                    CaseEntry.author_id == worker,
                    CaseEntry.action == "outgoing_referral",
                    CaseEntry.occurred.between(f.start, f.end),
                )
            )
        )
        item("ППВ · направлення на позачерговий огляд", len(issued), "направлень")
    if "visits" in rows and f.direction in (None, "aid"):
        for code, label in (
            ("consultation", "Консультації"),
            ("express", "Експрес-діагностика"),
            ("assessment", "Психологічне обстеження"),
        ):
            item(
                label, sum(r.get("service") == code for r in rows["visits"]), "прийомів"
            )
        to_psychiatrist = set()
        referral = CareVisit.details["outgoing_referral"]
        for packet in await db.scalars(
            select(CareVisit.details)
            .join(Event, Event.id == CareVisit.event_id)
            .where(
                Event.psychologist_id == worker,
                referral["issued_on"].as_string().between(str(f.start), str(f.end)),
            )
        ):
            fact = packet.get("outgoing_referral") or {}
            if fact.get("kind") == "psychiatrist" and fact.get("id"):
                to_psychiatrist.add(fact["id"])
        item(
            "ПсС · направлення до лікаря-психіатра", len(to_psychiatrist), "направлень"
        )
    if "adaptation" in rows and f.direction in (None, "adaptation"):
        item("Адаптація · завершені етапи", len(rows["adaptation"]), "етапів")
    if "screening" in rows and f.direction in (None, "spd", "screening"):
        item(
            "Групові дослідження",
            len({r["id"].split("/")[0] for r in rows["screening"]}),
            "заходів",
        )
    if "recovery" in rows and f.direction in (None, "recovery"):
        meetings = [row for row in rows["recovery"] if row.get("decompression")]
        item("Декомпресія", len(meetings), "заходів")
    if "training" in rows and f.direction in (None, "ppsp"):
        lessons = rows["training"]
        for kind, label in (
            ("training", "Тренінги"),
            ("lesson", "Заняття"),
            ("other", "Інші заходи підготовки"),
            (None, "Вид підготовки не вказано"),
        ):
            selected = [
                lesson for lesson in lessons if lesson.get("session_kind") == kind
            ]
            if selected or kind in ("training", "lesson"):
                item("ППсП · " + label, len(selected), "заходів")
                for minutes in sorted(
                    {lesson.get("minutes") for lesson in selected},
                    key=lambda value: value or 0,
                ):
                    known = [
                        float(lesson["hours"])
                        for lesson in selected
                        if lesson.get("minutes") == minutes
                        and lesson.get("hours") is not None
                    ]
                    duration = (
                        f"{minutes} хв" if minutes else "тривалість години не вказана"
                    )
                    item(
                        f"{label} · відомий обсяг ({duration})",
                        round(sum(known), 2) if known else None,
                        "навч. год",
                    )
        item("Іменна явка", sum(r.get("present", 0) for r in lessons), "відвідувань")
        if lessons:
            known = [r["civilian"] for r in lessons if r.get("civilian") is not None]
            item(
                "Цивільні учасники поза іменним списком",
                sum(known) if known else None,
                "відвідувань",
            )
            if len(known) != len(lessons):
                item(
                    "Цивільне охоплення не вказано", len(lessons) - len(known), "занять"
                )
    for kind, label in EXTRA.items():
        events = [r for r in rows.get("events", []) if r.get("subtype") == kind]
        if events:
            item(label, len(events), "заходів")
            minutes = [e["minutes"] for e in events if e.get("minutes") is not None]
            item(
                label + " · облікований час",
                round(sum(minutes) / 60, 2) if minutes else None,
                "год",
            )
            attendance = [
                e["attendance"] for e in events if e.get("attendance") is not None
            ]
            if kind != "stress_group" or attendance:
                item(
                    label + " · облікована участь",
                    sum(attendance) if attendance else None,
                    "відвідувань",
                )
    return (
        {"year": f.start.year, "lines": output, "denominator": None} if output else None
    )
