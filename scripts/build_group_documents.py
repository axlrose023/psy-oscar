"""Extract the three group study forms from the supplied edition of Appendix G."""

import hashlib
import sys
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

SOURCE_SHA = "396d48db22eef9dce2ecd4772995f0754e97a64688347f5d763f65915e863f2d"
DEST = Path(__file__).resolve().parents[1] / "src/app/api/modules/testing/data"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def elements(node):
    return [c for c in node.childNodes if c.nodeType == c.ELEMENT_NODE]


def write_value(node, value):
    doc = node.ownerDocument
    texts = node.getElementsByTagName("w:t")
    if not texts:
        p = node if node.tagName == "w:p" else node.getElementsByTagName("w:p")[0]
        run = p.appendChild(doc.createElementNS(W, "w:r"))
        texts = [run.appendChild(doc.createElementNS(W, "w:t"))]
    for t in texts:
        while t.firstChild:
            t.removeChild(t.firstChild)
    texts[0].appendChild(doc.createTextNode(value))


def build(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError("Review the new source layout before extracting forms.")
    with ZipFile(source) as original:
        for name, start, end in (("V", 199, 219), ("VI", 233, 254), ("VII", 262, 299)):
            doc = parseString(original.read("word/document.xml"))
            body = doc.getElementsByTagName("w:body")[0]
            parts = elements(body)
            if name == "V":
                values = {
                    204: "Начальник Управління державної охорони України {{approved_by}}",
                    210: "в Управлінні державної охорони України на {{year}} рік",
                }
                cells = (
                    parts[212]
                    .getElementsByTagName("w:tr")[3]
                    .getElementsByTagName("w:tc")
                )
                for i, value in {
                    1: "{{unit}}",
                    14: "{{author}}",
                    15: "{{basis}}",
                }.items():
                    write_value(cells[i], value)
                for month in range(1, 13):
                    write_value(cells[1 + month], "{{month_" + str(month) + "}}")
            elif name == "VI":
                values = {
                    242: "узагальнення результатів соціально-психологічного дослідження в {{unit}}",
                    251: "{{author}}     ____________________",
                }
                rows = parts[247].getElementsByTagName("w:tr")
                for r, col, marker in (
                    (1, 3, "listed"),
                    (2, 3, "received"),
                    (2, 4, "participation"),
                ):
                    write_value(
                        rows[r].getElementsByTagName("w:tc")[col], "{{" + marker + "}}"
                    )
                write_value(
                    parts[246], "Дата останнього дослідження {{ends}}. {{comparison}}"
                )
            else:
                values = {
                    270: "{{recipient}}",
                    273: "про узагальнені результати соціально-психологічного дослідження в {{unit}}",
                    276: "Мною, {{author}},",
                    278: "відповідно до завдання {{basis}} застосовано методику «{{method}}»",
                    280: "з {{starts}} по {{ends}} в {{unit}}",
                    283: "У дослідженні взяли участь {{received}} осіб. Прийнято {{accepted}} бланків. Охоплення {{coverage}}. За списком на {{ends}} — {{listed}} осіб.",
                    286: "{{comparison}} {{exclusion}}",
                    287: "Висновки: {{conclusion}}",
                    294: "{{author}}     ____________________",
                    296: "Реєстрація звіту: {{registration}}",
                }
            if name == "VII":
                # The two notes are instructions for filling out the official form.
                for para in (parts[297], parts[298]):
                    for run in para.getElementsByTagName("w:r"):
                        props = next(
                            (p for p in elements(run) if p.tagName == "w:rPr"), None
                        )
                        if props is None:
                            props = doc.createElementNS(W, "w:rPr")
                            run.insertBefore(props, run.firstChild)
                        for tag in ("w:sz", "w:szCs"):
                            size = next(iter(props.getElementsByTagName(tag)), None)
                            if size is None:
                                size = props.appendChild(doc.createElementNS(W, tag))
                            size.setAttributeNS(W, "w:val", "18")
            for i, value in values.items():
                write_value(parts[i], value)
            for i, node in enumerate(parts):
                filled_hint = name == "VII" and i in (271, 274, 277, 279, 281, 284)
                if (
                    not (start <= i < end) or filled_hint
                ) and node.tagName != "w:sectPr":
                    body.removeChild(node)
            # Template fields and tables retain the original layout and styles.
            # Removing original package properties avoids redistributing its author metadata.
            save_form(original, doc, DEST / f"group_G_{name}.docx")


def save_form(original, doc, path):
    with ZipFile(path, "w") as out:
        for member in original.namelist():
            if member == "word/header1.xml":
                hdr = parseString(original.read(member))
                for node in hdr.getElementsByTagName("w:t"):
                    while node.firstChild:
                        node.removeChild(node.firstChild)
                data = hdr.toxml(encoding="UTF-8")
            elif member == "word/document.xml":
                data = doc.toxml(encoding="UTF-8")
            elif (
                member.startswith(("docProps/", "customXml/"))
                or member.endswith(".rels")
                or member == "[Content_Types].xml"
            ):
                if member.startswith(("docProps/", "customXml/")):
                    continue
                xml = parseString(original.read(member))
                for item in elements(xml.documentElement):
                    target = item.getAttribute("Target") + item.getAttribute("PartName")
                    if "docProps/" in target or "customXml/" in target:
                        xml.documentElement.removeChild(item)
                data = xml.toxml(encoding="UTF-8")
            else:
                data = original.read(member)
            out.writestr(
                ZipInfo(member, date_time=(2026, 11, 27, 0, 0, 0)),
                data,
                compress_type=ZIP_DEFLATED,
            )


if __name__ == "__main__":
    build(Path(sys.argv[1]))
