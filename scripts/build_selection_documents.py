"""Extract the unfilled consent and the inventory from the supplied Appendix G."""

import hashlib
import sys
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZipFile

from build_group_documents import SOURCE_SHA, elements, save_form, write_value

DEST = Path(__file__).resolve().parents[1] / "src/app/api/modules/selection/data"


def build(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError("Review the new edition before extracting these forms")
    with ZipFile(source) as z:
        for form, start, end in [("I", 15, 59), ("IV", 162, 182)]:
            doc = parseString(z.read("word/document.xml"))
            body = doc.getElementsByTagName("w:body")[0]
            parts = elements(body)
            if form == "IV":
                write_value(parts[171], "{{person}}")
                write_value(parts[167], "Проєкт для перевірки")
            for i, n in enumerate(parts):
                if not start <= i < end and n.tagName != "w:sectPr":
                    body.removeChild(n)
            save_form(z, doc, DEST / f"selection_G_{form}.docx")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
