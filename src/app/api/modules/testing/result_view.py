"""Validity labels describe their source separately from specialist review."""

from sqlalchemy import JSON, String, case, cast, func, literal, select

from app.api.modules.testing.interactive.annex import RAVEN_LEGACY_REASON

VALIDITY_LABELS = {
    "not_evaluated": "Достовірність не оцінено",
    "indeterminate": "Недостатньо даних для оцінки достовірності",
    "invalid": "Є ознаки недостовірності",
    "valid": "Оцінено за правилами методики",
    "manual_invalid": "Психолог позначив як недостовірний",
    "manual_valid": "Психолог позначив як достовірний",
}

RECORD_LABELS = {
    "empty": "Запис без показників",
    "note": "Нотатка психолога",
    "partial": "Повноту показників не підтверджено",
}


def manual_kind(scales, notes, expected):
    values = scales if isinstance(scales, dict) else {}
    entered = {
        key
        for key, value in values.items()
        if key.strip() and value is not None and str(value).strip()
    }
    if not entered:
        return "note" if (notes or "").strip() else "empty"
    if not expected or entered != set(expected):
        return "partial"
    return "manual"


def has_manual_scales(values, dialect):
    if dialect == "postgresql":
        empty_object = cast(literal("{}", String), JSON)
        obj = case((func.json_typeof(values) == "object", values), else_=empty_object)
        fields = func.json_each_text(obj).table_valued("key", "value")
    else:
        obj = case((func.json_type(values) == "object", values), else_=literal("{}"))
        fields = func.json_each(obj).table_valued("key", "value")
    # Match str.strip() used by manual_kind for the stored keys and values.
    whitespace = (
        "\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680"
        "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
        "\u2028\u2029\u202f\u205f\u3000"
    )
    return (
        select(1)
        .select_from(fields)
        .where(
            func.trim(fields.c.key, whitespace) != "",
            func.trim(fields.c.value, whitespace) != "",
        )
        .correlate_except(fields)
        .exists()
    )


def reports_invalid(
    automatic_invalid,
    manual_indicators,
    explicit_negative,
    legacy_negative,
    allow_legacy_flag,
):
    # The archived Raven flag predates the verified score projection. An
    # explicitly recorded specialist decision is a separate source.
    return automatic_invalid | (
        manual_indicators & (explicit_negative | (legacy_negative & allow_legacy_flag))
    )


def review_state(reviewed_at, conclusion):
    if (conclusion or "").strip():
        return "conclusion_recorded" if reviewed_at else "conclusion_unconfirmed"
    return "reviewed" if reviewed_at else "pending"


REVIEW_LABELS = {
    "pending": "Попередній розрахунок · висновок психолога ще не внесено",
    "reviewed": "Переглянуто психологом · висновок не внесено",
    "conclusion_unconfirmed": "Висновок психолога без підтвердженої дати",
    "conclusion_recorded": "Висновок психолога збережено",
}


def result_labels(result):
    return [
        RECORD_LABELS.get(result.record_kind),
        VALIDITY_LABELS.get(result.validity, VALIDITY_LABELS["not_evaluated"]),
        REVIEW_LABELS.get(result.specialist_status),
        RAVEN_LEGACY_REASON if result.legacy_raven else None,
        result.record_warning,
        *(result.validity_flags or ()),
    ]
