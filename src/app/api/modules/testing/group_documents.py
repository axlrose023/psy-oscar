"""Fill saved group protocol data into the three original Appendix G layouts."""

import datetime
import re
from importlib.resources import files
from io import BytesIO
from xml.dom.minidom import parseString
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

METHOD_NAMES = {
    "climate": "Соціально-психологічний клімат",
    "sociometry": "Соціометричне дослідження",
    "morale": "Морально-психологічний стан",
    "readiness": "Готовність до виконання обов’язків",
    "leadership": "Авторитет і лідерство",
}


def percentage(count, total):
    # The protocol column already carries its percent unit.
    if count is None or not total:
        return ""
    return f"{100 * count / total:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def add_indicators(xml, record):
    doc = parseString(xml)
    table = doc.getElementsByTagName("w:tbl")[-1]
    rows = list(table.getElementsByTagName("w:tr"))
    template = rows[53]
    for row in rows[52:]:
        table.removeChild(row)

    for indicator in record.get("indicators", []):
        new = template.cloneNode(True)
        cells = new.getElementsByTagName("w:tc")
        previous = indicator["previous_count"]
        values = [
            indicator["question"] + " · " + indicator["option"],
            previous,
            percentage(previous, record["previous_total"]),
            indicator["count"],
            percentage(indicator["count"], record["accepted"]),
            "",
            "",
        ]
        for cell, value in zip(cells, values, strict=True):
            if value is None:
                continue
            p = cell.getElementsByTagName("w:p")[0]
            for node in list(p.childNodes):
                if node.nodeName != "w:pPr":
                    p.removeChild(node)
            run = p.appendChild(doc.createElement("w:r"))
            if cell is not cells[0] and value != "":
                # The source uses narrow numeric columns. Keep decimal values on one line.
                margins = cell.getElementsByTagName("w:tcPr")[0].appendChild(
                    doc.createElement("w:tcMar")
                )
                for side in ("left", "right"):
                    edge = margins.appendChild(doc.createElement("w:" + side))
                    edge.setAttribute("w:w", "15")
                    edge.setAttribute("w:type", "dxa")
                props = run.appendChild(doc.createElement("w:rPr"))
                props.appendChild(doc.createElement("w:sz")).setAttribute("w:val", "18")
            run.appendChild(doc.createElement("w:t")).appendChild(
                doc.createTextNode(
                    re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", str(value))
                )
            )
        table.appendChild(new)
    return doc.toxml(encoding="UTF-8")


def render_group_document(form, record, year=None):
    start, end = (datetime.date.fromisoformat(record[k]) for k in ("starts", "ends"))
    year = year or start.year
    if not start.year <= year <= end.year:
        raise ValueError("Рік не належить до періоду дослідження")
    values = {
        **record,
        "starts": start.strftime("%d.%m.%Y"),
        "ends": end.strftime("%d.%m.%Y"),
        "participation": percentage(record["received"], record["listed"]) or "—",
        "year": year,
        "method": METHOD_NAMES[record["method"]],
        "coverage": f"{record['coverage']}%"
        if record["coverage"] is not None
        else "не визначено",
        "exclusion": f"Виключено {record['excluded']}. {record['exclusion_reason']}"
        if record["excluded"]
        else "",
    }
    for month in range(1, 13):
        values[f"month_{month}"] = (
            "+"
            if (start.year, start.month) <= (year, month) <= (end.year, end.month)
            else ""
        )

    def replace(match):
        field = values[match.group(1)]
        value = "" if field is None else str(field)
        clean = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", value)
        return escape(clean).replace("\n", "</w:t><w:br/><w:t>")

    template = files("app.api.modules.testing").joinpath(f"data/group_G_{form}.docx")
    result = BytesIO()
    with (
        ZipFile(BytesIO(template.read_bytes())) as source,
        ZipFile(result, "w", ZIP_DEFLATED) as output,
    ):
        for name in source.namelist():
            data = source.read(name)
            if name == "word/document.xml":
                data = re.sub(r"\{\{(\w+)\}\}", replace, data.decode()).encode()
                if form == "VI":
                    data = add_indicators(data, record)
            output.writestr(name, data)
    return result.getvalue()
