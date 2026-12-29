from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.api.common.dates import kyiv_day
from app.api.modules.testing.interactive.editions import package_checksum, packages
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.interactive.scoring import calculate
from app.api.modules.testing.models import TestResult as Result
from tests.api.modules.testing.test_questionnaires import headers, version


def raven_answers(form, correct_counts):
    options = {q["id"]: q["options"] for q in form["content"]["questions"]}
    answers = {}
    for scale, count in zip(form["scoring"]["scales"][:5], correct_counts, strict=True):
        for index, (qid, weights) in enumerate(scale["weights"].items()):
            correct = next(iter(weights))
            answers[qid] = (
                correct
                if index < count
                else next(
                    option["value"]
                    for option in options[qid]
                    if option["value"] != correct
                )
            )
    return answers


@pytest.mark.parametrize(
    "counts,norm,validity,variation,iq",
    [
        ((12, 12, 12, 12, 11), "35", "not_evaluated", 0, 134.02),
        ((12, 12, 12, 12, 11), "none", "indeterminate", None, None),
        ((8, 10, 9, 8, 7), "base", "indeterminate", None, None),
        ((11, 10, 9, 8, 4), "base", "indeterminate", None, None),
        ((12, 12, 12, 12, 12), "base", "indeterminate", None, None),
        ((11, 9, 8, 10, 5), "base", "not_evaluated", 6, 99),
        ((12, 7, 9, 11, 4), "base", "indeterminate", 6, None),
        ((12, 10, 5, 9, 7), "base", "invalid", 8, None),
    ],
)
def test_raven_only_emits_supported_metrics(counts, norm, validity, variation, iq):
    form = packages()["raven", "annex-a-1"]
    profile = calculate(form["scoring"], raven_answers(form, counts), norm)
    assert [row["raw"] for row in profile["scales"]] == [*counts, sum(counts)]
    derived = {row["id"]: row["value"] for row in profile["derived"]}
    assert (profile["validity"], derived["variation"], derived["iq"]) == (
        validity,
        variation,
        iq,
    )


@pytest.mark.parametrize(
    ("instant", "expected"),
    [
        (datetime(2026, 1, 9, 21, 59, tzinfo=UTC), date(2026, 1, 9)),
        (datetime(2026, 1, 9, 22, 0, tzinfo=UTC), date(2026, 1, 10)),
        (datetime(2026, 7, 9, 21, 0, tzinfo=UTC), date(2026, 7, 10)),
    ],
)
def test_study_day_uses_kyiv_midnight(instant, expected):
    assert kyiv_day(instant) == expected


@pytest.mark.asyncio
async def test_raven_paper_study_date_history_and_validity_projection(
    client,
    authenticated_user,
    authenticated_psychologist,
    respondent_user,
    session,
    monkeypatch,
):
    admin = headers(authenticated_user)
    _, seed = await version(client, admin)
    form = packages()["raven", "annex-a-1"]
    methodic_id = seed["methodic_id"]
    edition = QuestionnaireVersion(
        **{key: value for key, value in form.items() if key != "short_name"},
        methodic_id=UUID(methodic_id),
        checksum="b" * 64,
        status="draft",
    )
    session.add(edition)
    respondent_user.birth_date = None
    await session.commit()
    publish_path = f"/testing/questionnaires/{edition.id}/status"
    assert (
        await client.post(publish_path, json={"status": "published"}, headers=admin)
    ).status_code == 409
    edition.checksum = package_checksum(form, methodic_id)
    await session.commit()
    response = await client.post(
        publish_path, json={"status": "published"}, headers=admin
    )
    assert response.status_code == 409
    assert "42" in response.json()["detail"]
    # Exercise the age/date adapter with a synthetic published row. The real
    # catalog continues blocking the unconfirmed Raven edition.
    from app.api.modules.testing.interactive import service

    hold = service.publication_hold
    monkeypatch.setattr(service, "publication_hold", lambda row: None if row.id == edition.id else hold(row))
    edition.status = "published"
    await session.commit()
    person = str(respondent_user.id)
    body = {
        "respondent_id": person,
        "version_id": str(edition.id),
        "request_id": str(uuid4()),
        "norm_group": "60",
        "test_date": "2020-10-21",
        "answers": raven_answers(form, (8, 10, 9, 8, 7)),
    }
    assert (
        await client.post(
            "/testing/attempts",
            headers=admin,
            json={
                key: value
                for key, value in body.items()
                if key not in {"test_date", "answers"}
            },
        )
    ).status_code == 400

    async def paper(**changes):
        return await client.post(
            "/testing/paper-answers", headers=admin, json={**body, **changes}
        )

    assert (await paper()).status_code == 400
    assert (await paper(test_date="2099-01-01", norm_group="none")).status_code == 422
    first = await paper(norm_group="none")
    assert first.status_code == 201
    first_id = first.json()["id"]
    assert (await paper(norm_group="none")).json()["id"] == first_id
    respondent_user.birth_date = date(1985, 10, 21)
    await session.commit()
    # Retrying an existing transfer does not change its former basis.
    assert (await paper(norm_group="none")).json()["id"] == first_id
    assert (
        await paper(
            norm_group="35",
            test_date="2020-10-20",
            request_id=str(uuid4()),
        )
    ).status_code == 400
    earlier = await paper(
        norm_group="none", test_date="2020-10-20", request_id=str(uuid4())
    )
    assert earlier.status_code == 201
    assert (
        await paper(
            norm_group="35",
            request_id=str(uuid4()),
            answers=raven_answers(form, (12, 10, 5, 9, 7)),
        )
    ).status_code == 201

    # An earlier software version stored this disputed IQ and validity flag.
    attempt = await session.get(QuestionnaireAttempt, UUID(first_id))
    snapshot = {
        **attempt.calculation,
        "validity": "invalid",
        "derived": [
            {"id": "iq", "label": "Віковий показник", "value": 98, "unit": "IQ"}
        ],
    }
    snapshot.pop("report_policy")
    attempt.calculation = snapshot
    result = await session.scalar(select(Result).where(Result.attempt_id == attempt.id))
    result.scale_results = {**result.scale_results, "Віковий показник [iq] (IQ)": "98"}
    await session.commit()
    detail = (await client.get(f"/testing/attempts/{first_id}", headers=admin)).json()
    assert detail["calculation"]["validity"] == "indeterminate"
    assert detail["calculation"]["derived"] == []
    summary = (await client.get(f"/testing/attempts?respondent_id={person}", headers=admin)).json()
    row = next(row for row in summary["items"] if row["id"] == first_id)
    assert row["norm_group"] == detail["norm_group"] == "none"
    assert row["assigned_norm_group"] == detail["assigned_norm_group"]
    assert detail["specialist_status"] == "pending"
    review = await client.post(
        f"/testing/attempts/{first_id}/review",
        headers=admin,
        json={
            "revision": detail["revision"],
            "conclusion": "Оцінка синтетичного прикладу",
        },
    )
    assert review.json()["specialist_status"] == "conclusion_recorded"
    shown = (await client.get(f"/testing/results/{result.id}", headers=admin)).json()
    assert shown["validity"] == "indeterminate" and shown["is_valid"] is None
    assert len(shown["scale_results"]) == 6
    assert shown["specialist_status"] == "conclusion_recorded"
    blocked = await client.get(
        f"/testing/results/{result.id}", headers=headers(authenticated_psychologist)
    )
    assert blocked.status_code in (403, 404)
    invalid = await client.get(
        f"/testing/results?respondent_id={person}&methodic_id={methodic_id}&invalid_only=true",
        headers=admin,
    )
    assert invalid.json()["total"] == 1
    assert invalid.json()["items"][0]["validity"] == "invalid"
    dynamic = (
        await client.get(f"/testing/respondents/{person}/dynamics", headers=admin)
    ).json()
    assert [
        r["test_date"] for r in dynamic["items"] if r["version_id"] == str(edition.id)
    ] == ["2020-10-21", "2020-10-21", "2020-10-20"]
    await session.refresh(attempt)
    await session.refresh(result)
    assert attempt.calculation == snapshot
    assert result.scale_results["Віковий показник [iq] (IQ)"] == "98"


@pytest.mark.asyncio
async def test_manual_note_zero_partial_explicit_and_legacy_status(
    client,
    authenticated_user,
    respondent_user,
    session,
    user,
):
    admin = headers(authenticated_user)
    methodic = (
        await client.post(
            "/testing/methodics",
            headers=admin,
            json={
                "name": "Синтетичний ручний протокол",
                "category": "custom",
                "scales": ["А", "Б"],
            },
        )
    ).json()
    body = {
        "respondent_id": str(respondent_user.id),
        "methodic_id": methodic["id"],
        "test_date": "2020-01-02",
    }

    async def create(**changes):
        return await client.post(
            "/testing/results", headers=admin, json={**body, **changes}
        )

    assert (await create()).status_code == 422
    assert (await create(notes="   ", scale_results={"А": " "})).status_code == 422
    note = (await create(notes="Observation", is_valid=True)).json()
    assert (note["record_kind"], note["validity"], note["is_valid"]) == (
        "note",
        "not_evaluated",
        None,
    )
    assert (
        await create(test_date="2099-01-01", notes="Observation")
    ).status_code == 422
    assert (
        await create(scale_results={"А": "0"}, validity_assessment="valid")
    ).status_code == 422
    partial = (await create(scale_results={"А": "0"})).json()
    assert (partial["record_kind"], partial["is_valid"], partial["scale_results"]) == (
        "partial",
        None,
        {"А": "0"},
    )
    legacy_client = (
        await create(scale_results={"А": "0", "Б": "-1"}, is_valid=True)
    ).json()
    assert legacy_client["validity"] == "not_evaluated"
    explicit = (
        await create(scale_results={"А": "0", "Б": "-1"}, validity_assessment="valid")
    ).json()
    assert explicit["validity"] == "manual_valid"
    changed = await client.patch(
        f"/testing/results/{explicit['id']}",
        headers=admin,
        json={
            "scale_results": {"А": "0", "Б": "2"},
        },
    )
    assert changed.json()["validity"] == "not_evaluated"
    assert (
        await client.patch(
            f"/testing/results/{note['id']}",
            headers=admin,
            json={
                "notes": None,
            },
        )
    ).status_code == 422
    legacy = Result(
        methodic_id=UUID(methodic["id"]),
        respondent_id=respondent_user.id,
        psychologist_id=user.id,
        test_date=date(2020, 1, 2),
        scale_results={"А": "0", "Б": "-1"},
        is_valid=True,
    )
    session.add(legacy)
    await session.commit()
    read = (await client.get(f"/testing/results/{legacy.id}", headers=admin)).json()
    assert (
        read["validity"] == "not_evaluated"
        and read["scale_results"] == legacy.scale_results
    )
    assert legacy.is_valid is True and legacy.manual_validity is None
