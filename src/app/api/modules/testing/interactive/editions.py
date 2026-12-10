"""Identity and activation of the supplied Appendix A editions."""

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
    "raven",
    "bdhi",
}


HOLDS = {
    "kot": "Для завдання 16 бланк вимагає дві літери останнього слова, а ключ містить «НІ». Потрібен підтверджений ключ цієї редакції.",
    "cattell_16pf": "Потрібно звірити ваги однолітерних ключів і межі нормативних таблиць з контрольним паперовим протоколом.",
    "mississippi": "Потрібно узгодити другу відповідь у бланку та інструкції і перевірити контрольний паперовий протокол.",
}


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


def publication_hold(version):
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
