"""Scoring rules for the supplied editions of Appendix A."""

import re
from fractions import Fraction


def raven_age_group(birth_date, test_date):
    if birth_date is None or birth_date > test_date:
        return "none"
    age = (
        test_date.year
        - birth_date.year
        - ((test_date.month, test_date.day) < (birth_date.month, birth_date.day))
    )
    if 16 <= age <= 30:
        return "base"
    return str(age) if age in (35, 40, 45, 50, 55, 60) else "none"


RAVEN_REPORT_POLICY = "raven-safeguards-1"
RAVEN_LEGACY_REASON = (
    "Для збереженого розрахунку Равена не підтверджено підстави перетворення. "
    "Доступні сирі бали за серіями та сума."
)
RAVEN_NORM_REASON = "Для дати обстеження немає підтвердженої вікової норми."
RAVEN_ROW_REASON = "У таблиці 3 очікувані бали за серіями не дорівнюють сумі рядка."


def raven_calculation_view(calculation, code, version):
    if not calculation or (code, version) != ("raven", "annex-a-1"):
        return calculation
    if calculation.get("report_policy") == RAVEN_REPORT_POLICY:
        return calculation
    return {
        **calculation,
        "validity": "indeterminate",
        "norm_group": "none",
        "warnings": [RAVEN_LEGACY_REASON],
        "conclusions": [],
        "derived": [],
    }


def normalized_answer(value):
    value = " ".join(value.casefold().split()).strip(" .")
    number = value.replace(",", ".")
    if re.fullmatch(r"-?\d{1,14}(?:[./]\d{1,14})?", number):
        try:
            return str(Fraction(number))
        except ZeroDivisionError:
            pass
    return value


def kot_score(keys, answers):
    def correct(key, answer):
        if answer is None:
            return False
        if key in ("2–13", "3 та 5", "4 та 5", "1, 2, 4"):
            incoming = re.fullmatch(
                r"\s*\d+(?:(?:\s*[,;–-]\s*|\s+та\s+|\s+і\s+|\s+)\d+)+\s*", answer
            )
            return bool(
                incoming
                and sorted(re.findall(r"\d+", key))
                == sorted(re.findall(r"\d+", answer))
            )
        alternatives = key.split(" або ")
        if key.endswith((" м", " за дюжину")):
            alternatives.append(key.split()[0])
        return normalized_answer(answer) in {normalized_answer(a) for a in alternatives}

    score = sum(correct(v, answers.get(q)) for q, v in keys.items())
    level = next(
        label
        for limit, label in [
            (13, "Низький"),
            (18, "Нижче середнього"),
            (24, "Середній"),
            (29, "Вище середнього"),
            (50, "Високий"),
        ]
        if score <= limit
    )
    return {
        "engine": "kot_v1",
        "validity": "not_evaluated",
        "warnings": [],
        "scales": [
            {
                "id": "total",
                "label": "Правильні відповіді",
                "raw": score,
                "correction": None,
                "corrected": None,
                "t": None,
            }
        ],
        "conclusions": [{"id": "level", "title": "Рівень за методикою", "text": level}],
    }


def valid_answer(question, value):
    if not isinstance(value, str) or not value.strip() or len(value) > 80:
        return False
    if question.get("kind") == "text":
        return True
    if question.get("kind") == "points":
        pair = value.split("-")
        return (
            len(pair) == 2
            and len(set(pair)) == 2
            and all(v in {str(n) for n in range(1, 15)} for v in pair)
        )
    return any(o["value"] == value for o in question["options"])


def apply_tables(scoring, result, norm):
    rows = {row["id"]: row for row in result["scales"]}
    scores = {k: v["raw"] for k, v in rows.items()}
    adapter = scoring.get("adapter")

    def metric(code, label, value, unit, reason=None):
        result.setdefault("derived", []).append(
            {"id": code, "label": label, "value": value, "unit": unit, "issue": reason}
        )

    if adapter == "accent":
        result["profile_max"] = 24
    elif adapter == "ito":
        if min(scores["s1"], scores["s2"]) > 5:
            result["validity"] = "invalid"
            return result
        for sid, raw in scores.items():
            if sid in ("s1", "s2"):
                continue
            if raw in (5, 7):
                rows[sid]["issue"] = "Значення належить двом діапазонам у джерелі."
            else:
                level = 0 if raw <= 2 else 1 if raw < 5 else 2 if raw < 7 else 3
                result["conclusions"].append(
                    {
                        "id": sid + "_band",
                        "title": rows[sid]["label"],
                        "text": scoring["bands"][level],
                    }
                )
    elif adapter == "cattell":
        for sid, raw in scores.items():
            sten = scoring["norms"].get(norm, {}).get(sid, {}).get(str(raw))
            metric(
                sid,
                rows[sid]["label"],
                sten,
                "стен",
                "Немає однозначного значення в таблиці" if sten is None else None,
            )
    elif adapter == "raven":
        result["report_policy"] = RAVEN_REPORT_POLICY
        total = scores["total"]
        expected = scoring["expected"].get(str(total))
        factor = scoring["age_factors"].get(norm)
        reason = None
        if not expected:
            reason = "Для цієї суми в таблиці 3 немає рядка."
        elif sum(expected) != total:
            reason = RAVEN_ROW_REASON
        if reason or not factor:
            result["validity"] = "indeterminate"
            if reason:
                result["warnings"].append(reason)
            if not factor:
                result["warnings"].append(RAVEN_NORM_REASON)
            metric("variation", "Індекс варіабельності", None, "бали", reason or RAVEN_NORM_REASON)
            metric("iq", "Віковий показник", None, "IQ", reason or RAVEN_NORM_REASON)
            return result
        deviations = {
            code: scores[code] - value
            for code, value in zip("ABCDE", expected, strict=True)
        }
        for code, deviation in deviations.items():
            metric("deviation_" + code, "Відхилення · серія " + code, deviation, "бали")
        variation = sum(abs(v) for v in deviations.values())
        metric("variation", "Індекс варіабельності", variation, "бали")
        if variation >= 7:
            result["validity"] = "invalid"
            reason = "Індекс варіабельності 7 або більше. За джерелом результат ненадійний."
        elif any(abs(v) > 2 for v in deviations.values()):
            result["validity"] = "indeterminate"
            reason = "Відхилення за серією перевищує два бали. Потрібна оцінка психолога."
        if reason:
            result["warnings"].append(reason)
        base = scoring["iq"].get(str(total))
        metric(
            "iq",
            "Віковий показник",
            round(base / factor, 2) if base is not None and not reason else None,
            "IQ",
            reason or ("У таблиці 4 немає відповідного показника." if base is None else None),
        )
    elif adapter == "barko":
        d, k, s, o = (scores[code] for code in ("D", "K", "S", "O"))
        for code in scores:
            metric(code, rows[code]["label"], scores[code] * 5, "%")
        conditions = [
            (min(d, s, o) > 4 and k < o, "Авторитарний"),
            (d == k == s == o and d > 4, "Гнучкий"),
            (d < 4 and min(k, s, o) > 4, "Невтручання"),
            (max(d, k, s, o) > 10, "Однобічний"),
            (d + s >= k + o, "Ініціативний"),
            (k + o > d + s, "Виконавчий"),
            (d + k >= s + o, "Демократичний"),
            (max(d, k, s, o) < 3, "Невиражений"),
        ]
        result["conclusions"] = [
            {"id": f"style_{i}", "title": "Відповідність критерію", "text": style}
            for i, (matched, style) in enumerate(conditions, 1)
            if matched
        ]
        if len(result["conclusions"]) > 1:
            result["warnings"].append(
                "Виконано кілька критеріїв стилю. Висновок формулює психолог."
            )
    elif adapter == "koz":
        for code, raw in scores.items():
            metric(code, rows[code]["label"], raw / 20, "коеф.")
            bands = scoring["bands"][code]
            values = [level for low, high, level in bands if low <= raw / 20 <= high]
            metric(
                code + "_level",
                "Оцінка · " + rows[code]["label"],
                values[0] if len(values) == 1 else None,
                "рівень",
                "Для цього коефіцієнта у таблиці немає однозначної оцінки"
                if len(values) != 1
                else None,
            )
    elif adapter == "bdhi":
        for code, raw in scores.items():
            metric(
                code,
                rows[code]["label"],
                round(100 * raw / scoring["lengths"][code], 2),
                "%",
            )
        metric(
            "aggr",
            "Індекс агресивності",
            scores["s1"] + scores["s2"] + scores["s7"],
            "бали",
        )
        metric("hostility", "Індекс ворожості", scores["s5"] + scores["s6"], "бали")
        q = [
            scoring["q_scores"][code].get(str(scores[code]))
            for code in ("s4", "s5", "s8", "s3")
        ]
        known = None not in q and q[3] != 0
        metric(
            "auto",
            "Індекс аутоагресії",
            round(q[0] * q[1] * q[2] / q[3], 4) if known else None,
            "індекс",
            None if known else "У таблиці 36 відсутня потрібна поправка",
        )
    return result
