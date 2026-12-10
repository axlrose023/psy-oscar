"""Rebuild the versioned, server-only forms from the supplied Appendix A."""

import hashlib
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

SOURCE_SHA = "be8c5f03065be87fcb2765424edc2593376f75ce3d2dd83b16bac9b2b56a4f14"
OUTPUT = (
    Path(__file__).resolve().parents[1]
    / "src/app/api/modules/testing/data/annex_a_v1.json"
)
YES_NO = [{"value": "yes", "label": "Так"}, {"value": "no", "label": "Ні"}]


def numbers(line):
    return [int(v) for v in re.findall(r"-?\d+", line)]


def question(number, line, options=YES_NO, **extra):
    return {"id": str(number), "text": line, "options": options, **extra}


def numbered(lines, start, count, options=YES_NO):
    questions = []
    for i in range(count):
        number, text = re.split(r"\.\s*", lines[start + i], maxsplit=1)
        if int(number) != i + 1:
            raise ValueError(f"Unexpected numbering at {start + i}")
        questions.append(question(number, text, options))
    return questions


def scale(code, label, weights):
    return {"id": code, "label": label, "weights": weights}


def binary_key(yes, no, weight=1):
    if set(yes) & set(no):
        raise ValueError("Overlapping keys")
    return {
        **{str(i): {"yes": weight} for i in yes},
        **{str(i): {"no": weight} for i in no},
    }


def conclusion(code, label, conditions, text):
    return {"id": code, "title": label, "conditions": conditions, "text": text}


def build(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError(
            "Source edition changed. Verify the page layout and scoring keys first."
        )
    with ZipFile(source) as doc:
        root = ElementTree.fromstring(doc.read("word/document.xml"))
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines = [
        " ".join("".join(t.text or "" for t in p.iter(w + "t")).split())
        for p in root.iter(w + "p")
    ]
    forms = []

    def add(
        code,
        short_name,
        section,
        title,
        instructions,
        questions,
        scales,
        rules=(),
        warnings=(),
    ):
        forms.append(
            {
                "short_name": short_name,
                "code": code,
                "version": "annex-a-1",
                "title": title,
                "source": f"Додаток А, розділ {section}. SHA256 {SOURCE_SHA}",
                "content": {
                    "instructions": instructions,
                    "questions": questions,
                    "requires_consent": True,
                    "record_response_time": True,
                },
                "scoring": {
                    "engine": "weighted_sum_v2",
                    "scales": scales,
                    "conclusions": list(rules),
                },
                "warnings": list(warnings),
            }
        )

    questions, scales, rules = [], [], []
    for block, start in enumerate((4674, 4701, 4728), 1):
        label = f"Т{block}"
        weights = {}
        for i, q in enumerate(numbered(lines, start, 25), 1):
            q.update(id=f"t{block}_{i}", block=label)
            questions.append(q)
            sign = 1 if i % 2 else -1
            weights[q["id"]] = {"yes": sign, "no": -sign}
        scale_id = f"t{block}"
        traits = (
            ("Сила", "Слабкість"),
            ("Рухливість", "Інертність"),
            ("Врівноваженість", "Неврівноваженість"),
        )[block - 1]
        scales.append(
            scale(scale_id, f"{label} · {traits[0]} — {traits[1].lower()}", weights)
        )
        for trait, bound, value in ((traits[0], "min", 1), (traits[1], "max", -1)):
            rules.append(
                conclusion(
                    f"{scale_id}_{bound}",
                    label,
                    [{"scale_id": scale_id, bound: value}],
                    trait,
                )
            )
    for n, signs in enumerate(((1, 1, 1), (1, -1, 1), (1, 1, -1), (-1, 1, -1))):
        conditions = [
            {"scale_id": f"t{i}", "min" if sign > 0 else "max": sign}
            for i, sign in enumerate(signs, 1)
        ]
        rules.append(
            conclusion(
                f"type_{n + 1}",
                "Поєднання властивостей",
                conditions,
                lines[4768 + n] + " " + lines[4772],
            )
        )
    add(
        "podoliak",
        "Т1/Т2/Т3",
        "V",
        lines[4662].split(". ", 1)[1],
        lines[4671].split("Якщо Ваша")[0].strip("«» "),
        questions,
        scales,
        rules,
    )

    options = [{"value": str(i), "label": lines[6185 + i]} for i in range(6)]
    questions = []
    for i in range(45):
        row = 6191 + 8 * i
        assert int(lines[row]) == i + 1
        questions.append(question(i + 1, lines[row + 1], options))
    scales, total = [], {}
    for i, row in enumerate((6560, 6563, 6566), 1):
        weights = {}
        for reverse in (False, True):
            for num in numbers(lines[row + 1 + int(reverse)]):
                assert str(num) not in weights and str(num) not in total
                weights[str(num)] = {
                    str(n): (5 - n if reverse else n) for n in range(6)
                }
        assert len(weights) == 15
        total.update(weights)
        scales.append(scale(f"s{i}", lines[row].split(". ", 1)[1], weights))
    assert set(total) == {q["id"] for q in questions}
    scales.append(
        scale("total", "Стійкість до бойової психологічної травматизації", total)
    )
    add(
        "trauma_experience",
        "Травматичність бойового досвіду",
        "XI",
        lines[6173].split(". ", 1)[1],
        lines[6181],
        questions,
        scales,
        warnings=[
            "Загальна шкала відображає стійкість. Вищий бал відповідає вищій стійкості."
        ],
    )

    scales, rules = [], []
    for i, row in enumerate(range(4886, 4897), 1):
        name, key = lines[row].split(":", 1)
        values = numbers(key)
        weights = binary_key(
            [n for n in values[:-1] if n > 0],
            [-n for n in values[:-1] if n < 0],
            values[-1],
        )
        sid = f"s{i}"
        scales.append(scale(sid, name, weights))
        for lo, hi, explanation in [
            (0, 9, 4912),
            (10, 14, 4914),
            (15, 24, 4910),
            (21, 24, 4916),
        ]:
            rules.append(
                conclusion(
                    f"{sid}_{lo}",
                    name,
                    [{"scale_id": sid, "min": lo, "max": hi}],
                    lines[explanation],
                )
            )
    add(
        "accent_2_90",
        "Акцент 2-90",
        "VI",
        "Опитувальник «Акцент 2-90»",
        "Оберіть «Так», якщо погоджуєтесь, або «Ні», якщо не згодні.",
        [question(i + 1, lines[4792 + i]) for i in range(90)],
        scales,
        rules,
    )

    scales = []
    for i, row in enumerate(range(7098, 7128, 3), 1):
        scales.append(
            scale(
                f"s{i}",
                lines[row],
                binary_key(numbers(lines[row + 1]), numbers(lines[row + 2])),
            )
        )
    add(
        "ito",
        "ІТО",
        "XIII",
        lines[6985].split(". ", 1)[1],
        lines[6994],
        numbered(lines, 6997, 91),
        scales,
        [
            conclusion(
                "validity",
                "Контроль достовірності",
                [{"scale_id": "s1", "min": 6}, {"scale_id": "s2", "min": 6}],
                lines[7135],
            )
        ],
        [
            "У таблиці інтерпретації значення 5 і 7 належать суміжним діапазонам. Оцінку на межі розглядає психолог."
        ],
    )

    options = [{"value": str(i + 1), "label": lines[6131 + 4 * i]} for i in range(5)]
    weights = {}
    for reverse in (False, True):
        for num in numbers(lines[6156 + int(reverse)]):
            weights[str(num)] = {str(n): (6 - n if reverse else n) for n in range(1, 6)}
    assert len(weights) == 35
    add(
        "mississippi",
        "Міссісіпська шкала ПТСР",
        "X",
        lines[6074].split(". ", 1)[1],
        lines[6083],
        numbered(lines, 6085, 35, options),
        [scale("total", "Загальний бал", weights)],
        warnings=[
            "Варіант відповіді 2 потребує звірки інструкції з таблицею 1 перед публікацією."
        ],
    )

    scales, rules = [], []
    for sid, row in (("communication", 7486), ("organization", 7490)):
        weights = binary_key(numbers(lines[row + 1]), numbers(lines[row + 3]))
        scales.append(scale(sid, lines[row], weights))
        for i in range(5):
            lo, hi = numbers(lines[7501 + i].replace("–", " "))
            rules.append(
                conclusion(
                    f"{sid}_{lo}",
                    lines[row],
                    [{"scale_id": sid, "min": lo, "max": hi}],
                    lines[7507 + i],
                )
            )
    add(
        "koz_2",
        "КОЗ-2",
        "XV",
        lines[7427].split(". ", 1)[1],
        lines[7436] + " " + lines[7437],
        [question(i + 1, lines[7440 + i]) for i in range(40)],
        scales,
        rules,
        [
            "Таблиці 11 і 12 описують два способи оброблення. У таблиці 12 є спільні межі інтервалів."
        ],
    )

    scales = []
    for i, row in enumerate(range(5762, 5786, 3), 1):
        scales.append(
            scale(
                f"s{i}",
                lines[row].rsplit(" (", 1)[0],
                binary_key(numbers(lines[row + 1]), numbers(lines[row + 2])),
            )
        )
    add(
        "bdhi",
        "BDHI",
        "VIII",
        lines[5670].split(". ", 1)[1],
        lines[5676],
        numbered(lines, 5678, 75),
        scales,
        warnings=[
            "Для окремих балів у таблиці 36 відсутня поправка. У такому разі індекс аутоагресії недоступний."
        ],
    )
    # External figures are copied verbatim, so embedded alternatives and scale
    # markings stay identical to the printed edition.
    with ZipFile(source) as archive:
        import base64

        def figure(n, ext):
            data = archive.read(f"word/media/image{n}.{ext}")
            return f"data:image/{ext};base64," + base64.b64encode(data).decode("ascii")

        paragraphs = list(root.iter(w + "p"))

        def table(start):
            tbl = next(
                t
                for t in root.iter(w + "tbl")
                if next(t.iter(w + "p")) is paragraphs[start]
            )
            return [
                [
                    " ".join("".join(n.text or "" for n in c.iter(w + "t")).split())
                    for c in r.findall(w + "tc")
                ]
                for r in tbl.findall(w + "tr")
            ]

        scales, questions, total = [], [], {}
        for b, series in enumerate("ABCDE"):
            weights = {}
            for i, row in enumerate(table(445)[1:], 1):
                assert int(row[0]) == i
                qid = f"{series}{i}"
                options = [
                    {"value": str(n), "label": str(n)}
                    for n in range(1, 7 if b < 2 else 9)
                ]
                questions.append(
                    question(
                        qid,
                        "Оберіть фрагмент, якого бракує.",
                        options,
                        block=f"Серія {series}",
                        image=figure(5 + b * 12 + i - 1, "png"),
                    )
                )
                assert row[b + 1] in {o["value"] for o in options}
                weights[qid] = {row[b + 1]: 1}
            total.update(weights)
            scales.append(scale(series, f"Серія {series}", weights))
        scales.append(scale("total", "Загальна сума", total))
        add(
            "raven",
            "Равен",
            "II",
            "Прогресивні матриці Дж. Равена",
            lines[287],
            questions,
            scales,
        )
        raven = forms[-1]
        raven["content"]["norm_groups"] = {
            "base": "16–30 років",
            **{k: f"{k} років" for k in table(982)[0][2:]},
            "none": "Немає відповідної вікової норми",
        }
        lookup = {}
        for row in table(813)[1:]:
            for col in (0, 3):
                if row[col].isdigit() and row[col + 1].isdigit():
                    lookup[row[col]] = int(row[col + 1])
        raven["scoring"].update(
            adapter="raven",
            expected={r[0]: list(map(int, r[1:])) for r in table(528)[2:]},
            iq=lookup,
            age_factors=dict(
                zip(
                    ["base", *table(982)[0][2:]],
                    [float(v.replace(",", ".")) for v in table(982)[1][1:]],
                    strict=True,
                )
            ),
        )

        starts = [
            i
            for i in range(33, 135)
            if (node := paragraphs[i].find(".//" + w + "numId")) is not None
            and node.get(w + "val") == "1"
        ]
        assert len(starts) == 50
        keys = {row[c]: row[c + 1] for row in table(143)[1:] for c in (0, 2)}
        questions = []
        for i, (start, end) in enumerate(
            zip(starts, starts[1:] + [135], strict=True), 1
        ):
            qid = str(i)
            text = "\n".join(lines[n] for n in range(start, end) if lines[n])
            if i == 8:
                pairs = []
                for para in paragraphs[start + 1 : end]:
                    words = "".join(
                        (node.text or "") if node.tag == w + "t" else "    "
                        for node in para.iter()
                        if node.tag in (w + "t", w + "tab")
                    )
                    if words.strip():
                        pairs.append(words.strip())
                text = "\n".join([lines[start], *pairs])
            if i == 13:
                text = (
                    lines[start]
                    + "\n"
                    + "\n".join(f"{r[0]} — {r[2]}" for r in table(51))
                )
            if i == 47:
                text = (
                    lines[start]
                    + "\n"
                    + "\n".join(f"{n}. {lines[start + n]}" for n in range(1, 6))
                )
            img = {17: 1, 29: 2, 32: 3, 49: 4}.get(i)
            q = question(qid, text, [], kind="points" if i == 29 else "text")
            if img:
                q["image"] = figure(img, "jpeg")
            if i == 20:
                q = question(
                    qid,
                    text,
                    [{"value": "В", "label": "В"}, {"value": "Н", "label": "Н"}],
                )
            if i == 4:
                q = question(
                    qid,
                    text,
                    [{"value": "так", "label": "Так"}, {"value": "ні", "label": "Ні"}],
                )
            questions.append(q)
        add(
            "kot",
            "КОТ",
            "I",
            "Короткий орієнтувальний тест (КОТ)",
            "\n".join(lines[23:30]),
            questions,
            [],
        )
        forms[-1]["content"]["time_limit_seconds"] = 900
        forms[-1]["scoring"] = {"engine": "kot_v1", "keys": keys}

    scales, questions = [], []
    for i in range(20):
        start = 7155 + i * 6
        assert numbers(lines[start]) == [i + 1]
        options = [
            {"value": letter, "label": lines[start + 2 + n]}
            for n, letter in enumerate("АБВГ")
        ]
        assert all(o["label"].startswith(o["value"]) for o in options)
        questions.append(question(i + 1, lines[start + 1], options))
    for i, label in enumerate(
        (
            "Орієнтація на справу",
            "Орієнтація на контакти",
            "Орієнтація на себе",
            "Орієнтація на субординацію",
        )
    ):
        scales.append(
            scale(
                ("D", "K", "S", "O")[i],
                label,
                {str(n + 1): {lines[7289 + 5 * n + i]: 1} for n in range(20)},
            )
        )
    add(
        "barko",
        "Стиль керівництва (Барко)",
        "XIV",
        lines[7146].split(". ", 1)[1],
        "Оберіть один із чотирьох варіантів відповіді на кожну ситуацію.",
        questions,
        scales,
    )
    forms[-1]["scoring"]["adapter"] = "barko"

    questions = []
    for i in range(1, 188):
        start = next(j for j in range(1191, 1567) if re.match(rf"^{i}\.\s", lines[j]))
        body = lines[start].split(".", 1)[1].strip()
        if i == 70:
            body += " " + lines[start + 1]
        options = re.split(
            r"(?:^|\s+)[аaвbбсc123][.)]\s*",
            lines[start + (2 if i == 70 else 1)],
            flags=re.I,
        )[1:]
        assert len(options) == 3, (i, options)
        questions.append(
            question(
                i,
                body,
                [
                    {"value": key, "label": val.rstrip(";").strip()}
                    for key, val in zip("abc", options, strict=True)
                ],
            )
        )
    normalize = str.maketrans("аАвВСсЕНМО", "aAbBCcEHMO")
    scales = []
    for row in range(1577, 1593):
        header, items = lines[row].split(":", 1)
        factor = header.split()[-1].translate(normalize)
        weights = {}
        for num, letters in re.findall(
            r"(\d+)\s*([аaвbсc]+)", items.translate(normalize), re.I
        ):
            weights[num] = {
                letter: 1 if factor == "B" or letter == "b" else 2
                for letter in letters.lower()
            }
        scales.append(scale(factor, f"Фактор {factor}", weights))
    add(
        "cattell_16pf",
        "16PF",
        "III",
        "Багатофакторний особистісний опитувальник Р. Кеттела (16PF)",
        lines[1188],
        questions,
        scales,
        warnings=[
            "Окремі діапазони сирих балів у таблицях норм мають пропуски або перетини. Звірте також ваги однолітерних ключів за затвердженим еталоном."
        ],
    )
    norms = {}
    groups = {}
    for i, start in enumerate((1597, 1788, 1979, 2170, 2362, 2554), 1):
        group = f"g{i}"
        groups[group] = lines[start - 1]
        norms[group] = {}
        for row in table(start)[1:]:
            factor = row[0].translate(normalize).strip()
            scores = {}
            for sten, cell in enumerate(row[1:], 1):
                limits = re.findall(r"\d+", cell)
                if not limits:
                    continue
                assert len(limits) <= 2, (factor, cell)
                lo, hi = int(limits[0]), int(limits[-1])
                for n in range(lo, hi + 1):
                    scores[str(n)] = None if str(n) in scores else sten
            norms[group][factor] = scores
    forms[-1]["content"]["norm_groups"] = groups
    forms[-1]["scoring"].update(adapter="cattell", norms=norms)
    for form in forms:
        if form["code"] == "accent_2_90":
            form["scoring"]["adapter"] = "accent"
        if form["code"] == "ito":
            form["scoring"].update(
                adapter="ito",
                bands=[lines[n].split("–")[-1].strip(" ;.") for n in range(7130, 7134)],
            )
        if form["code"] == "koz_2":
            form["scoring"].update(adapter="koz", bands={})
            for sid, col in (("communication", 0), ("organization", 1)):
                bands = []
                for offset in range(0, 15, 3):
                    limits = [
                        float(n.replace(",", "."))
                        for n in re.findall(r"\d+,\d+", lines[7531 + offset + col])
                    ]
                    bands.append([*limits, int(lines[7533 + offset])])
                form["scoring"]["bands"][sid] = bands
        if form["code"] == "bdhi":
            form["scoring"].update(
                adapter="bdhi",
                lengths={s["id"]: len(s["weights"]) for s in form["scoring"]["scales"]},
                q_scores={},
            )
            for sid, a, b, n in (
                ("s8", 5808, 5818, 9),
                ("s5", 5828, 5838, 8),
                ("s4", 5849, 5859, 5),
                ("s3", 5868, 5878, 8),
            ):
                form["scoring"]["q_scores"][sid] = {
                    lines[a + i]: float(lines[b + i].replace(",", "."))
                    for i in range(n)
                }
        if form["code"] == "mississippi":
            form["scoring"]["conclusions"] = [
                conclusion(
                    f"range_{lo}",
                    "Сумарний показник",
                    [{"scale_id": "total", "min": lo, "max": hi}],
                    lines[row],
                )
                for lo, hi, row in ((35, 77, 6169), (78, 97, 6170), (98, 175, 6171))
            ]
    return forms


if __name__ == "__main__":
    forms = build(Path(sys.argv[1]))
    OUTPUT.write_text(json.dumps(forms, ensure_ascii=False, indent=2) + "\n")
