"""Extract the supplied .doc without filling gaps or guessing scale-5 variants.

Run on macOS: python3 scripts/import_mbdo_source.py /path/to/МБДО.doc
The resulting server-only draft still requires methodical verification.
"""

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

source = Path(sys.argv[1])
text = subprocess.check_output(
    ["textutil", "-convert", "txt", "-stdout", str(source)], text=True
)
question_text = text.split("Текст опитувальника:")[1].split(
    "Оброблення та інтерпретація"
)[0]
questions = [
    {
        "id": n,
        "text": t.strip(),
        "options": [
            {"value": "true", "label": "Правильно"},
            {"value": "false", "label": "Неправильно"},
        ],
    }
    for n, t in re.findall(r"(?m)^\s*(\d+)\.\s*(.*)$", question_text)
]
assert [q["id"] for q in questions] == [str(i) for i in range(1, 378)]
key_text = text.split("Ключ до тесту МБДО\n")[1].split("3. Отримані")[0]
blocks = re.split(r"(?m)^Шкала\s+", key_text)[1:]
keys = {}
for block in blocks:
    lines = block.splitlines()
    label = lines[0].strip().replace("К", "K")
    match = re.match(r"([LFK]|\d+)", label)
    if not match:
        continue
    code = match[1]
    if code == "5":
        code += "_variant_" + str(1 + sum(k.startswith("5_") for k in keys))
    # L has an explicitly empty direct column in the source extraction.
    nums = [
        list(map(int, re.findall(r"\d+", line)))
        for line in lines[1:]
        if re.search(r"\d", line)
    ]
    yes, no = ([], nums[0]) if code == "L" else nums
    assert not set(yes) & set(no)
    assert all(1 <= n <= 377 for n in yes + no)
    assert len(yes + no) == len(set(yes + no))
    keys[code] = {"true": [str(n) for n in yes], "false": [str(n) for n in no]}
assert len(keys) == 14
scales = ["L", "F", "K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]
norms = {}
for name, marker in [("female", "(ЖІНКИ)"), ("male", "(ЧОЛОВІКИ)")]:
    section = text.split(marker)[1].split("ТАБЛИЦА ПОПРАВОК")[0]
    if name == "female":
        section = section.split("(ЧОЛОВІКИ)")[0]
    table = {}
    for line in section.splitlines():
        cells = line.split("│")
        if len(cells) == 15 and cells[0].strip().isdigit():
            raw = str(int(cells[0].strip()))
            assert raw not in table, f"Duplicate raw score {raw} in {name} table"
            table[raw] = {
                scale: int(value.strip()) if value.strip() else None
                for scale, value in zip(scales, cells[1:14], strict=True)
            }
    assert len(table) == 66
    norms[name] = table
corrections = {}
for line in (
    text.split("ТАБЛИЦА ПОПРАВОК")[1].split("Принцип розрахунку")[0].splitlines()
):
    cells = line.split("│")
    if len(cells) == 5 and cells[0].strip().isdigit():
        corrections[str(int(cells[0].strip()))] = dict(
            zip(["1", "4", "9"], [int(v.strip()) for v in cells[1:4]], strict=True)
        )
assert len(corrections) == 30 and corrections["8"] == {"1": 4, "4": 3, "9": 2}
output = {
    "code": "mbdo",
    "version": "source-2026-10-draft-2",
    "title": "Міннесотський багатоаспектний діагностичний опитувальник (МБДО), адаптація М. Вигдорчика",
    "source": "МБДО.doc; SHA256 " + hashlib.sha256(source.read_bytes()).hexdigest(),
    "warnings": [
        "Перенесено з наданого документа. Потрібна методична перевірка тексту, ключів і таблиць.",
        "Не підтверджено відповідність двох варіантів ключа шкали 5 групам норм; її T-бал не обчислюється.",
        "У таблицях є порожні клітинки; їх не замінено нулями або граничними значеннями.",
        "У таблиці поправок немає K=0. Для цього випадку скориговані показники недоступні.",
    ],
    "content": {
        "instructions": text.split("Інструкція до тесту")[1]
        .split("Текст опитувальника:")[0]
        .strip(),
        "questions": questions,
        "norm_groups": {
            "female": "Жіноча таблиця норм",
            "male": "Чоловіча таблиця норм",
        },
    },
    "scoring": {
        "engine": "mbdo_source_v1",
        "verified": False,
        "keys": keys,
        "norms": norms,
        "corrections": corrections,
    },
}
path = (
    Path(__file__).resolve().parents[1] / "src/app/api/modules/testing/data/mbdo.json"
)
path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n")
print(
    f"Saved {len(questions)} questions, {len(keys)} keys and two norm tables to {path}"
)
