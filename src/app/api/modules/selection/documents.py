from io import BytesIO
from xml.dom.minidom import parseString
from zipfile import ZIP_DEFLATED, ZipFile

from app.api.modules.care.documents import date_label, node_text


def replace_rows(doc, table, values):
    rows = list(table.getElementsByTagName("w:tr"))
    template = rows[1].cloneNode(True)
    for old in rows[1:]:
        table.removeChild(old)
    for fields in values:
        row = template.cloneNode(True)
        for cell, value in zip(row.getElementsByTagName("w:tc"), fields, strict=True):
            node_text(doc, cell, value)
        table.appendChild(row)


def inventory(template, data, person):
    out = BytesIO()
    with (
        ZipFile(BytesIO(template.read_bytes())) as src,
        ZipFile(out, "w", ZIP_DEFLATED) as dst,
    ):
        for member in src.namelist():
            content = src.read(member)
            if member == "word/document.xml":
                doc = parseString(content)
                for t in doc.getElementsByTagName("w:t"):
                    if t.firstChild and t.firstChild.data == "{{person}}":
                        t.firstChild.data = " · ".join(
                            filter(
                                None, (data["person"], date_label(person.birth_date))
                            )
                        )
                events, files = doc.getElementsByTagName("w:tbl")
                history = [e for e in data["history"] if e["action"] == "stage"]
                replace_rows(
                    doc,
                    events,
                    [
                        (e["basis"], date_label(e["occurred"]), e["author"])
                        for e in history
                    ]
                    or [("Записів про проведені етапи немає", "", "")],
                )
                replace_rows(
                    doc,
                    files,
                    [
                        (
                            f["title"] + (" · № " + f["number"] if f["number"] else ""),
                            str(f["pages"]),
                        )
                        for f in data["files"]
                    ]
                    or [("Долучених документів немає", "")],
                )
                content = doc.toxml(encoding="UTF-8")
            dst.writestr(member, content)
    return out.getvalue()
