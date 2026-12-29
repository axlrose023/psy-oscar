"""Staff-only presentation of the stored calculation; never recalculate history."""

MBDO_LABELS = {
    "L": "L · Брехня",
    "F": "F · Вірогідність",
    "K": "K · Корекція",
    "1": "1 (Hs)",
    "2": "2 (D)",
    "3": "3 (Hy)",
    "4": "4 (Pd)",
    "5": "5 (ММ / Mf)",
    "6": "6 (Pa)",
    "7": "7 (Pt)",
    "8": "8 (Sc)",
    "9": "9 (Ma)",
    "0": "0 (Si)",
}
MBDO_CORRECTIONS = {
    "1": "+0,5K за таблицею поправок",
    "4": "+0,4K за таблицею поправок",
    "7": "+K (ціле значення)",
    "8": "+K (ціле значення)",
    "9": "+0,2K за таблицею поправок",
}


def build_report(calculation: dict | None) -> dict | None:
    if not calculation or not isinstance(calculation.get("scales"), list):
        return None
    is_mbdo = calculation.get("engine") == "mbdo_source_v1"
    rows = [
        {
            **s,
            "label": MBDO_LABELS.get(s["id"], s["label"]) if is_mbdo else s["label"],
            "correction_rule": MBDO_CORRECTIONS.get(s["id"]) if is_mbdo else None,
        }
        for s in calculation["scales"]
    ]
    report = {"kind": "mbdo" if is_mbdo else "raw_scores", "scales": rows}
    if not is_mbdo:
        if calculation.get("profile_max"):
            report["profile_max"] = calculation["profile_max"]
        if calculation.get("derived"):
            report["derived"] = calculation["derived"]
        return report
    by_id = {s["id"]: s for s in rows}
    checks = []
    for code, threshold in (("L", 70), ("F", 80), ("K", None)):
        t = by_id.get(code, {}).get("t")
        status = (
            "unspecified"
            if threshold is None
            else "unavailable"
            if t is None
            else "exceeded"
            if t > threshold
            else "not_exceeded"
        )
        checks.append(
            {
                "id": code,
                "label": MBDO_LABELS[code],
                "t": t,
                "threshold": threshold,
                "status": status,
            }
        )
    report.update(
        validity_checks=checks,
        # The supplied graph instructions name L/F/K and 1–9; scale 0 remains in the table.
        graph_scale_ids=["L", "F", "K", *map(str, range(1, 10))],
        peaks=[
            s
            for s in rows
            if s["id"] in map(str, range(1, 10)) and s["t"] is not None and s["t"] > 70
        ],
        missing_t=[s["id"] for s in rows if s["t"] is None],
    )
    return report
