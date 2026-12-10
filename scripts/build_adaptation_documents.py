"""Build Appendix G XII and XIII from the verified source edition."""

import hashlib
import sys
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZipFile

from build_group_documents import SOURCE_SHA, elements, save_form, write_value

DEST = Path(__file__).resolve().parents[1] / "src/app/api/modules/adaptation/data"


def build(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError("Review Appendix G first")
    DEST.mkdir(exist_ok=True)
    with ZipFile(source) as z:
        for form, start, end in (("XII", 449, 461), ("XIII", 464, 491)):
            doc = parseString(z.read("word/document.xml"))
            body = doc.getElementsByTagName("w:body")[0]
            parts = elements(body)
            if form == "XII":
                rows = parts[457].getElementsByTagName("w:tr")
                for index, key in {
                    2: "person",
                    4: "birth",
                    6: "enrolled",
                    8: "position",
                    10: "period_1",
                    12: "dates_1",
                    14: "result_1",
                    16: "period_2",
                    18: "dates_2",
                    20: "result_2",
                    23: "extra_periods",
                    25: "extra_dates",
                    27: "extra_results",
                    28: "manager",
                    31: "evaluation",
                    33: "materials",
                    40: "verdict",
                    42: "recommendation",
                }.items():
                    write_value(
                        rows[index].getElementsByTagName("w:tc")[-1], "{{" + key + "}}"
                    )
                values = {458: "{{responsible}}  ____________________", 460: "{{date}}"}
            else:
                values = {
                    467: "{{identifier}}",
                    474: "{{person}} · {{birth}}",
                    475: "Період адаптації: {{period}}",
                    476: "Методики та показники: {{tests}}",
                    477: "Результати психологічної діагностики: {{diagnostics}}",
                    478: "Спостереження: {{observation}}",
                    479: "Характеристика безпосереднього керівника: {{manager}}. {{evaluation}}",
                    480: "Висновок: {{verdict}}. Рекомендації: {{recommendation}}",
                    481: "{{responsible}}  ____________________",
                    483: "{{date}}",
                    488: "Ознайомлені: {{recipient}}  ____________________",
                }
            for i, v in values.items():
                write_value(parts[i], v)
            for i, node in enumerate(parts):
                if not start <= i < end and node.tagName != "w:sectPr":
                    body.removeChild(node)
            save_form(z, doc, DEST / f"adaptation_G_{form}.docx")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
