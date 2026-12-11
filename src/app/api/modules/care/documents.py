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
    if form == "X":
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
                " · ".join((SERVICES[v["service"]], v["staff"])),
                v.get("observation", ""),
                v.get("goals") or "Бракує відомостей на дату прийому",
                v.get("intervention", ""),
                v.get("conclusion", ""),
                v.get("homework", ""),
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


def fill_plan_sections(doc, data):
    tables = doc.getElementsByTagName("w:tbl")

    def field(table, row, value):
        cell = (
            tables[table]
            .getElementsByTagName("w:tr")[row]
            .getElementsByTagName("w:tc")[-1]
        )
        node_text(doc, cell, value)

    field(2, 0, data["additional_position"])
    field(2, 1, data["additional_rank"])
    field(3, 4, data["formulation"])
    field(3, 5, " · ".join(filter(None, (data["goals"], data["indicators"]))))
    for row, key in enumerate(
        ("reviews", "coordination", "outcome", "tracking", "supervision", "referrals")
    ):
        field(5, row, data.get(key))
    body = doc.getElementsByTagName("w:body")[0]
    paragraph = doc.createElement("w:p")
    run = paragraph.appendChild(doc.createElement("w:r"))
    run.appendChild(doc.createElement("w:t")).appendChild(
        doc.createTextNode(data["draft_note"])
    )
    body.insertBefore(paragraph, body.firstChild)
    signatures = [
        p
        for p in body.childNodes
        if p.nodeName == "w:p"
        and re.fullmatch(
            r"_+\s+_+\s+_+",
            "".join(
                t.firstChild.data for t in p.getElementsByTagName("w:t") if t.firstChild
            ).strip(),
        )
    ]
    for paragraph, role, rank, person in zip(
        signatures,
        (data["staff_position"], data["additional_position"]),
        (data["staff_rank"], data["additional_rank"]),
        (data["responsible"], data["additional_specialist"]),
        strict=True,
    ):
        if person:
            # Keep long names inside their printed column and the signature line clear.
            table = doc.createElement("w:tbl")
            props = table.appendChild(doc.createElement("w:tblPr"))
            width = props.appendChild(doc.createElement("w:tblW"))
            width.setAttribute("w:w", "9900")
            width.setAttribute("w:type", "dxa")
            props.appendChild(doc.createElement("w:tblLayout")).setAttribute(
                "w:type", "fixed"
            )
            grid = table.appendChild(doc.createElement("w:tblGrid"))
            line = table.appendChild(doc.createElement("w:tr"))
            for size, value in zip(
                ("4650", "2500", "2750"),
                (" ".join(filter(None, (role, rank))), "__________", person),
                strict=True,
            ):
                grid.appendChild(doc.createElement("w:gridCol")).setAttribute(
                    "w:w", size
                )
                cell = line.appendChild(doc.createElement("w:tc"))
                width = cell.appendChild(doc.createElement("w:tcPr")).appendChild(
                    doc.createElement("w:tcW")
                )
                width.setAttribute("w:w", size)
                width.setAttribute("w:type", "dxa")
                para = cell.appendChild(doc.createElement("w:p"))
                run = para.appendChild(doc.createElement("w:r"))
                run.appendChild(doc.createElement("w:t")).appendChild(
                    doc.createTextNode(value)
                )
            body.replaceChild(table, paragraph)
    for row in tables[3].getElementsByTagName("w:tr"):
        props = row.getElementsByTagName("w:trPr")
        props = (
            props[0]
            if props
            else row.insertBefore(doc.createElement("w:trPr"), row.firstChild)
        )
        if not props.getElementsByTagName("w:cantSplit"):
            props.appendChild(doc.createElement("w:cantSplit"))


def render(form, data, template=None):
    template = template or files("app.api.modules.care").joinpath(
        "data", f"care_G_{form}.docx"
    )
    output = BytesIO()
    with (
        template.open("rb") as file,
        ZipFile(file) as src,
        ZipFile(output, "w", ZIP_DEFLATED) as dst,
    ):
        for member in src.infolist():
            content = src.read(member)
            if member.filename == "word/document.xml":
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
                if form == "VIII":
                    fill_plan_sections(doc, data)
                content = re.sub(
                    r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", doc.toxml()
                ).encode("utf-8")
            dst.writestr(member, content)
    return output.getvalue()


def download(form, data):
    return {
        "filename": f"Г-{form}.docx",
        "data": base64.b64encode(render(form, data)).decode("ascii"),
    }
