"""Render one text-only snapshot locally. A failed conversion never registers a copy."""

import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from xml.sax.saxutils import escape

from fastapi import HTTPException

from app.api.modules.reports.schema import LABELS
from app.api.modules.reports.workload import workload_value
from app.settings import get_config


def safe(value):
    return escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value)))


def paragraph(text, style="Standard"):
    return f'<text:p text:style-name="{style}">{safe(text)}</text:p>'


def source(data):
    part = [
        paragraph(
            "Картка психологічного супроводу"
            if "number" not in data
            else "Витяг з облікових записів"
            if data["filters"]["scope"] == "person"
            else "Зведений робочий звіт",
            "Title",
        ),
        paragraph(data["title"]),
        *(
            [paragraph("Родинний зв’язок — " + data["family_relation"])]
            if data.get("family_relation")
            else []
        ),
        paragraph(f"{data['filters']['start']} — {data['filters']['end']}"),
        *(
            [
                paragraph(f"№ {data['number']} · {data['issued']}"),
                paragraph("Отримувач — " + data["recipient"]),
            ]
            if "number" in data
            else []
        ),
        paragraph(f"Підтверджено осіб за обраними розділами — {data['people']}"),
    ]
    from app.api.modules.reports.service import STATES

    if work := data.get("workload"):
        part.append(
            paragraph(
                f"Контроль службового навантаження за {work['year']} рік", "Heading"
            )
        )
        for row in work["lines"]:
            value = workload_value(row["amount"], row["unit"])
            part.append(paragraph(row["label"] + " — " + value))
        part.append(paragraph("Річну чисельність для розрахунку відсотків не вказано."))
    if visits := data.get("recovery_attendance"):
        part.append(
            paragraph(
                f"Відвідування відновлювальних зустрічей: {visits['visits']}. Зустрічей без відомої чисельності: {visits['unknown']}."
            )
        )
    if plan := data.get("schedule_counts"):
        part.append(
            paragraph(
                f"Виконання плану за період: {plan['completed']} із {plan['total']}. У розрахунку проведені та активні заплановані, перенесені й прострочені заходи."
            )
        )
    if data.get("event_statuses"):
        part.append(
            paragraph(
                " · ".join(
                    f"{STATES[k]}: {v}" for k, v in data["event_statuses"].items()
                )
            )
        )
    for volume in data.get("training_hours", {}).values():
        amount = volume["sum"]
        hours = "Години не вказано" if amount is None else workload_value(float(amount), "навч. год")
        unit = (
            f"{volume['minutes']} хв / год"
            if volume["minutes"]
            else "тривалість невідома"
        )
        part.append(
            paragraph(
                f"ППсП · {hours} · {unit}"
                + (" · є незаповнені години" if amount is not None and volume["missing"] else "")
            )
        )
    if data.get("named_screening"):
        part.append(paragraph(f"Іменний скринінг · кількість осіб — {data['named_screening']}"))
    if data["direction_label"]:
        heading = "Напрями" if data["filters"].get("directions") else "Напрям"
        part.append(paragraph(f"{heading} — {data['direction_label']}"))
    if data.get("reason"):
        part.append(paragraph("Підстава нової редакції — " + data["reason"]))

    def cell(text):
        return (
            '<table:table-cell office:value-type="string">'
            + paragraph(text)
            + "</table:table-cell>"
        )

    for key, rows in data["rows"].items():
        part.append(paragraph(f"{LABELS[key]} ({len(rows)})", "Heading"))
        if not rows:
            part.append(paragraph("За вибраними умовами записів немає."))
            continue
        part.append(
            f'<table:table table:name="{key}"><table:table-column table:style-name="DateCol"/><table:table-column table:style-name="ContentCol"/><table:table-header-rows><table:table-row>'
            + cell("Дата")
            + cell("Запис")
            + "</table:table-row></table:table-header-rows>"
        )
        for r in rows:
            desc = " · ".join(filter(None, (r["title"], r["unit"], r["detail"])))
            if key == "screening":
                desc += " " + (
                    f"Охоплення: {r['received']} / {r['population']} ({100 * r['received'] / r['population']:.0f}%)"
                    if r["population"]
                    else "Охоплення не визначено"
                )
            part.append(
                "<table:table-row>"
                + cell(r["date"])
                + cell(desc)
                + "</table:table-row>"
            )
        part.append("</table:table>")
    part.append(paragraph("Сформував(ла) — " + data["author"]))
    return (
        """<?xml version="1.0" encoding="UTF-8"?>
<office:document office:mimetype="application/vnd.oasis.opendocument.text" office:version="1.2" xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0">
<office:styles><style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.10cm"/><style:text-properties fo:font-family="Liberation Sans" fo:font-size="10.5pt"/></style:default-style>
<style:style style:name="Title" style:family="paragraph"><style:paragraph-properties fo:keep-with-next="always" fo:margin-bottom="0.3cm"/><style:text-properties fo:font-size="19pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Heading" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.4cm" fo:keep-with-next="always"/><style:text-properties fo:font-weight="bold" fo:font-size="13pt"/></style:style></office:styles>
<office:automatic-styles><style:style style:name="DateCol" style:family="table-column"><style:table-column-properties style:column-width="2.9cm"/></style:style><style:style style:name="ContentCol" style:family="table-column"><style:table-column-properties style:column-width="13cm"/></style:style></office:automatic-styles><office:body><office:text>"""
        + "".join(part)
        + "</office:text></office:body></office:document>"
    ).encode()


_conversion_slots = BoundedSemaphore(2)


def render(data, formats=("docx", "pdf", "doc")):
    if not _conversion_slots.acquire(blocking=False):
        raise HTTPException(503, "Конвертація зайнята. Спробуйте ще раз за хвилину.")
    try:
        return _render(data, formats)
    finally:
        _conversion_slots.release()


def _render(data, formats):
    binary = get_config().report_converter or shutil.which("soffice")
    if not binary:
        binary = next(
            (
                p
                for base in (Path("/Applications"), Path.home() / "Applications")
                if (p := base / "LibreOffice.app/Contents/MacOS/soffice").is_file()
            ),
            None,
        )
    if not binary or not Path(binary).is_file():
        raise HTTPException(503, "Для конвертації потрібен локальний LibreOffice.")
    with TemporaryDirectory(prefix="oscar-report-") as tmp:
        root = Path(tmp)
        original = root / "report.fodt"
        original.write_bytes(source(data))
        try:
            output = {}
            for ext, fmt in [
                ("docx", "Office Open XML Text"),
                ("pdf", "writer_pdf_Export"),
                ("doc", "MS Word 97"),
            ]:
                if ext not in formats:
                    continue
                subprocess.run(
                    [
                        str(binary),
                        "-env:UserInstallation=" + (root / "profile").as_uri(),
                        "--headless",
                        "--norestore",
                        "--convert-to",
                        ext + ":" + fmt,
                        "--outdir",
                        tmp,
                        str(original),
                    ],
                    cwd=tmp,
                    timeout=19,
                    check=True,
                    capture_output=True,
                )
                path = root / ("report." + ext)
                blob = path.read_bytes()
                if not blob.startswith(
                    {"pdf": b"%PDF", "docx": b"PK", "doc": bytes.fromhex("d0cf11e0")}[
                        ext
                    ]
                ):
                    raise ValueError(ext)
                output[ext] = blob
            return output
        except (OSError, ValueError, subprocess.SubprocessError):
            raise HTTPException(
                503, "Конвертацію перервано. Можна повторити видачу."
            ) from None
