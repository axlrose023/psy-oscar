"""Extract the individual care forms of the verified Appendix G edition."""

import hashlib
import sys
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZipFile

from build_group_documents import SOURCE_SHA, elements, save_form, write_value

DEST = Path(__file__).resolve().parents[1] / "src/app/api/modules/care/data"


def fill_table(table, rows):
    for row, entries in zip(table.getElementsByTagName("w:tr"), rows, strict=False):
        for cell, value in zip(row.getElementsByTagName("w:tc"), entries, strict=False):
            if value:
                write_value(cell, "{{" + value + "}}")


def build(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError("Review the new Appendix G edition first")
    DEST.mkdir(exist_ok=True)
    with ZipFile(source) as original:
        for form, start, end in (
            ("VIII", 304, 348),
            ("IX", 351, 374),
            ("X", 390, 403),
            ("XI", 418, 448),
        ):
            doc = parseString(original.read("word/document.xml"))
            body = doc.getElementsByTagName("w:body")[0]
            parts = elements(body)
            fields = {}
            if form == "VIII":
                fill_table(
                    parts[320],
                    [(None, x) for x in ["position", "rank", "person", "birth"]],
                )
                fill_table(
                    parts[325],
                    [
                        (None, x)
                        for x in ["staff_position", "staff_rank", "responsible"]
                    ],
                )
                fill_table(parts[328], [(), (), (None, "additional_specialist")])
                fill_table(
                    parts[332],
                    [
                        (),
                        *(
                            (None, None, x)
                            for x in [
                                "consent_record",
                                "request",
                                "diagnostics",
                                "goals",
                                "indicators",
                            ]
                        ),
                    ],
                )
                fill_table(
                    parts[337],
                    [(), (None, None, "coordination"), (None, None, "outcome")],
                )
            if form == "IX":
                fields = {
                    355: "{{copy_label}}",
                    360: "{{rank}} {{person}}",
                    361: "Підстава і дата проведення заходів: {{basis}} {{visit_date}}",
                    362: "Результати заходів: {{release_summary}}",
                    363: "Висновок і рекомендації: {{conclusion}} {{recommendation}}",
                    364: "{{staff_rank}} {{responsible}}  ____________________",
                    367: "{{registration}}",
                }
            if form == "XI":
                fields = {
                    424: "Я, {{rank}} {{person}},",
                    426: "{{birth}} року народження. Рішення щодо участі: {{consent_record}}.",
                    437: "{{consent_date}}  ___________________________",
                    441: "{{staff_position}} {{staff_rank}} {{responsible}}  ____________________",
                    443: "{{consent_date}}",
                    446: "{{video_record}}  ___________________________",
                }
            for index, value in fields.items():
                write_value(parts[index], value)
            for i, node in enumerate(parts):
                if node.tagName != "w:sectPr" and (
                    not start <= i < end or (form == "XI" and i == 425)
                ):
                    body.removeChild(node)
            save_form(original, doc, DEST / f"care_G_{form}.docx")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
