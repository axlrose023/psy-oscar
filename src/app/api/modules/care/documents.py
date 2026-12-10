"""Fill and print the supplied clinical forms, preserving the original tables."""

import base64
import datetime
import re
from importlib.resources import files
from io import BytesIO
from xml.dom.minidom import parseString
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import HTTPException
from sqlalchemy import select

from app.api.modules.care.models import CareVisit
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.users.enums import UserRole

SERVICES = {
    "consultation": "Консультаційна бесіда",
    "express": "Експрес-діагностика",
    "assessment": "Поглиблене психологічне обстеження",
}
CONSENT = {
    "given": "Надано згоду",
    "withdrawn": "Згоду відкликано",
    "declined": "Відмова від участі",
}


def name(user):
    return (
        " ".join(filter(None, (user.last_name, user.first_name, user.patronymic)))
        or user.username
    )


def date_label(v):
    return datetime.date.fromisoformat(str(v)).strftime("%d.%m.%Y") if v else ""


async def snapshot(uow, event, visit, plan, user, form):
    if (
        not visit
        or (form in ("VIII", "XI") and not plan)
        or (form == "IX" and not visit.occurred)
    ):
        raise HTTPException(409, "Для цієї форми недостатньо збережених даних")
    person = await uow.users.get_by_id(event.respondent_id)
    staff = event.psychologist
    n = visit.details
    p = plan.details if plan else {}
    data = {
        **n,
        **p,
        "person": name(person),
        "birth": date_label(person.birth_date),
        "position": person.position or "",
        "rank": person.military_rank or "",
        "responsible": n["actual_specialist"] or name(staff),
        "staff_rank": "" if n["actual_specialist"] else staff.military_rank or "",
        "staff_position": "" if n["actual_specialist"] else staff.position or "",
        "unit": person.department or "",
        "diagnostics": "",
        "visit_date": date_label(visit.occurred or event.date),
        "consent_record": CONSENT.get(p.get("consent"), ""),
        "consent_date": date_label(p.get("consent_date")),
        "video_record": "Є окремий письмовий дозвіл"
        if p.get("video_consent")
        else "Окремий дозвіл не надано",
        "copy_label": "Проєкт для перевірки",
        "registration": "",
        "release_summary": n["intervention"],
        "basis": " ".join(
            filter(
                None,
                (
                    n["basis_detail"],
                    date_label(n["referral_date"]),
                    n["referral_number"],
                ),
            )
        ),
    }
    data["visits"] = []
    if form in ("VIII", "X"):
        query = (
            select(CareVisit, Event)
            .join(Event, Event.id == CareVisit.event_id)
            .where(
                CareVisit.plan_id == plan.id if plan else CareVisit.event_id == event.id
            )
        )
        if user.role != UserRole.admin:
            query = query.where(
                (Event.psychologist_id == user.id)
                | Event.assignees.any(EventAssignee.user_id == user.id)
            )
        for v, e in (
            await uow.session.execute(
                query.order_by(Event.date, Event.start_time, Event.id)
            )
        ).unique():
            data["visits"].append(
                v.details
                | {
                    "date": date_label(v.occurred or e.date),
                    "time": str(e.start_time or "")[:5],
                    "staff": v.details["actual_specialist"] or name(e.psychologist),
                }
            )
    return data


def node_text(doc, node, value):
    texts = node.getElementsByTagName("w:t")
    if not texts:
        p = node.getElementsByTagName("w:p")[0]
        r = p.appendChild(doc.createElement("w:r"))
        texts = [r.appendChild(doc.createElement("w:t"))]
    for t in texts:
        while t.firstChild:
            t.removeChild(t.firstChild)
    texts[0].appendChild(doc.createTextNode(str(value or "")))


def populate_rows(doc, form, d):
    tables = doc.getElementsByTagName("w:tbl")
    table = tables[4] if form == "VIII" else tables[0]
    rows = list(table.getElementsByTagName("w:tr"))
    if form == "VIII":
        template = rows[1].cloneNode(True)
        for row in rows[1:]:
            table.removeChild(row)
    else:
        template = rows[1].cloneNode(True)
    for v in d["visits"]:
        when = (v["date"] + " " + v["time"]).strip()
        values = (
            [
                when,
                SERVICES[v["service"]],
                v["observation"],
                d["goals"],
                v["intervention"],
                v["conclusion"],
                v["homework"],
            ]
            if form == "VIII"
            else [
                when,
                d["rank"] + " " + d["person"],
                " ".join(filter(None, (d["position"], d["unit"]))),
                v["observation"],
                v["circumstances"],
                v["staff"] + " " + v["intervention"],
                " ".join(filter(None, (v["recommendation"], v["conclusion"]))),
            ]
        )
        row = template.cloneNode(True)
        for cell, value in zip(row.getElementsByTagName("w:tc"), values, strict=True):
            node_text(doc, cell, value)
        table.appendChild(row)


def render(form, data, template=None):
    template = template or files("app.api.modules.care").joinpath("data", f"care_G_{form}.docx")
    output = BytesIO()
    with (
        template.open("rb") as file,
        ZipFile(file) as src,
        ZipFile(output, "w", ZIP_DEFLATED) as dst,
    ):
        for path in src.namelist():
            content = src.read(path)
            if path == "word/document.xml":
                doc = parseString(content)
                if form == "XI":
                    # Unsigned or declined permissions must not appear as affirmative declarations.
                    paras = list(doc.getElementsByTagName("w:body")[0].childNodes)
                    for paragraph in paras:
                        if paragraph.nodeName != "w:p":
                            continue
                        val = "".join(
                            t.firstChild.data
                            for t in paragraph.getElementsByTagName("w:t")
                            if t.firstChild
                        )
                        if (
                            val.startswith("Я, ___")
                            and "супервіз" in val
                            and not data["video_consent"]
                        ):
                            node_text(
                                doc,
                                paragraph,
                                "Окремий дозвіл на запис та перегляд для супервізії не надано.",
                            )
                        if data["consent"] != "given" and val.startswith(
                            (
                                "участь у заходах",
                                "ознайомлення спеціаліста",
                                "Зобов’язуюсь",
                                "Згоду на проходження",
                            )
                        ):
                            paragraph.parentNode.removeChild(paragraph)
                for t in doc.getElementsByTagName("w:t"):
                    if t.firstChild:
                        t.firstChild.data = re.sub(
                            r"\{\{(\w+)\}\}",
                            lambda m: str(data[m[1]]),
                            t.firstChild.data,
                        )
                if form in ("VIII", "X"):
                    populate_rows(doc, form, data)
                content = re.sub(
                    r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", doc.toxml()
                ).encode("utf-8")
            dst.writestr(path, content)
    return output.getvalue()


def download(form, data):
    return {
        "filename": f"Г-{form}.docx",
        "data": base64.b64encode(render(form, data)).decode("ascii"),
    }
