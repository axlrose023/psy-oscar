"""Pure, deterministic scoring adapters. No browser or network calculations."""

from app.api.modules.testing.interactive.annex import apply_tables, kot_score


def calculate(scoring: dict, answers: dict, norm_group: str | None) -> dict:
    engine = scoring["engine"]
    if engine == "kot_v1":
        return kot_score(scoring["keys"], answers)
    if engine in ("weighted_sum_v1", "weighted_sum_v2"):
        result = {
            "engine": engine,
            "validity": "not_evaluated",
            "warnings": [],
            "scales": [
                {
                    "id": s["id"],
                    "label": s.get("label", s["id"]),
                    "raw": sum(
                        mapping.get(answers[qid], 0)
                        for qid, mapping in s["weights"].items()
                    ),
                    "correction": None,
                    "corrected": None,
                    "t": None,
                }
                for s in scoring["scales"]
            ],
        }
        if engine == "weighted_sum_v1":
            return result
        by_id = {scale["id"]: scale["raw"] for scale in result["scales"]}
        conclusions = []
        for rule in scoring.get("conclusions", []):
            matches = [
                (
                    condition.get("min") is None
                    or by_id[condition["scale_id"]] >= condition["min"]
                )
                and (
                    condition.get("max") is None
                    or by_id[condition["scale_id"]] <= condition["max"]
                )
                for condition in rule["conditions"]
            ]
            if any(matches) if rule.get("mode", "all") == "any" else all(matches):
                conclusions.append({key: rule[key] for key in ("id", "title", "text")})
        result["conclusions"] = conclusions
        return apply_tables(scoring, result, norm_group)
    if engine != "mbdo_source_v1":
        raise ValueError("Непідтримуваний алгоритм розрахунку")
    raw = {
        scale: sum(
            answers[q] == option for option, questions in key.items() for q in questions
        )
        for scale, key in scoring["keys"].items()
    }
    warnings = []
    if not scoring.get("verified"):
        warnings.append(
            "Попередній розрахунок за неперевіреною редакцією. Потрібна перевірка психологом-методистом."
        )
    scales = []
    corrections = scoring["corrections"].get(str(raw["K"]))
    for code in ["L", "F", "K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]:
        value = raw.get(code)
        correction = 0
        issue = None
        if code == "5":
            issue = "Не підтверджено відповідність варіанта ключа групі норм"
        elif code in ("1", "4", "9"):
            correction = corrections.get(code) if corrections else None
        elif code in ("7", "8"):
            correction = raw["K"]
        corrected = (
            value + correction if value is not None and correction is not None else None
        )
        t = scoring["norms"].get(norm_group, {}).get(str(corrected), {}).get(code)
        if correction is None:
            issue = "У джерелі відсутня поправка для цього K"
        if t is None and not issue:
            issue = "У вибраній таблиці немає T-бала для цього значення"
        row = {
            "id": code,
            "label": code,
            "raw": value,
            "correction": correction,
            "corrected": corrected,
            "t": t,
            "issue": issue,
        }
        if code == "5":
            row["alternatives"] = {k: v for k, v in raw.items() if k.startswith("5_")}
        if issue:
            warnings.append(f"Шкала {code}: {issue}")
        scales.append(row)
    by_code = {s["id"]: s["t"] for s in scales}
    flags = []
    if by_code["L"] is not None and by_code["L"] > 70:
        flags.append("L > 70 T за правилом наданого джерела")
    if by_code["F"] is not None and by_code["F"] > 80:
        flags.append("F > 80 T за правилом наданого джерела")
    # Missing data or unverified keys can never become a valid profile.
    validity = (
        "indeterminate" if warnings else ("invalid" if flags else "not_evaluated")
    )
    return {
        "engine": engine,
        "norm_group": norm_group,
        "scales": scales,
        "warnings": warnings,
        "flags": flags,
        "validity": validity,
    }
