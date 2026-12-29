"""Identity and activation of the supplied Appendix A editions."""

import hashlib
import json
from functools import cache
from importlib.resources import files

from fastapi import HTTPException

from app.api.modules.testing.interactive.schema import Content

# Each eligible edition has an independent source example in test_annex_editions.
CHECKED_EDITIONS = {
    "podoliak",
    "trauma_experience",
    "accent_2_90",
    "ito",
    "koz_2",
    "barko",
    "bdhi",
}


HOLDS = {
    "raven": "Потрібне погодження вікових норм і суперечливого рядка 42 у таблиці 3.",

    "kot": "Для завдання 16 бланк вимагає дві літери останнього слова, а ключ містить «НІ». Потрібен підтверджений ключ цієї редакції.",
    "cattell_16pf": "Потрібно звірити ваги однолітерних ключів і межі нормативних таблиць з контрольним паперовим протоколом.",
    "mississippi": "Потрібно узгодити другу відповідь у бланку та інструкції і перевірити контрольний паперовий протокол.",
}

RAVEN_MANUAL_HOLD = "Для Равена потрібен погоджений шаблон готових показників. Можна внести нотатку."
MBDO_LEGACY_WARNING = "Для цієї історичної редакції таблиця норм не підтверджена. Розрахунок збережено як історичний запис."

MBDO_HOLD = (
    "Для активації МБДО потрібне підтвердження саме цієї редакції: "
    "контрольна сума, звірені ключі й таблиці норм та контрольні протоколи."
)


@cache
def packages():
    path = files("app.api.modules.testing").joinpath("data/annex_a_v1.json")
    definitions = json.loads(path.read_text())
    for definition in definitions:
        Content.model_validate(definition["content"])
    return {(p["code"], p["version"]): p for p in definitions}


def packaged(version):
    return (
        packages().get((version.code, version.version))
        if version.version == "annex-a-1"
        else None
    )


def package_checksum(definition, methodic_id):
    # The shipped migration used short_name solely to look up methodic_id.
    payload = {k: v for k, v in definition.items() if k != "short_name"}
    payload["methodic_id"] = str(methodic_id)
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def is_mbdo(version):
    engine = getattr(version, "scoring_engine", None) or getattr(version, "scoring", {}).get("engine")
    return version.code.casefold() == "mbdo" or engine == "mbdo_source_v1"


def publication_hold(version):
    if is_mbdo(version):
        if version.version == "source-2026-10-draft-1":
            return "Цю редакцію МБДО замінено через помилку таблиці норм. " + MBDO_HOLD
        return MBDO_HOLD
    if packaged(version) and version.code not in CHECKED_EDITIONS:
        return HOLDS.get(
            version.code, "Потрібен контрольний паперовий протокол цієї редакції."
        )
    return None


def verify_package(version):
    definition = packaged(version)
    if not definition:
        return
    if reason := publication_hold(version):
        raise HTTPException(409, reason)
    if any(
        getattr(version, key) != definition[key]
        for key in ("content", "scoring", "source", "warnings", "title")
    ):
        raise HTTPException(
            409, "Вміст редакції відрізняється від перевіреного бланка."
        )
    if hasattr(version, "methodic_id") and version.checksum != package_checksum(
        definition, version.methodic_id
    ):
        raise HTTPException(409, "Контрольна сума редакції не відповідає поставленому бланку.")
