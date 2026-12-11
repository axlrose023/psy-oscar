import json
from datetime import date
from importlib.resources import files
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.api.modules.testing.interactive.scoring import calculate
from app.api.modules.testing.models import TestResult as Result


def headers(auth):
    return {"Authorization": f"Bearer {auth['access_token']}"}


async def version(client, admin):
    methodic = await client.post(
        "/testing/methodics",
        headers=admin,
        json={"name": "Перевірка шкал", "category": "custom"},
    )
    assert methodic.status_code == 201
    payload = {
        "methodic_id": methodic.json()["id"],
        "code": "synthetic-" + uuid4().hex,
        "version": "1",
        "title": "Синтетичний тест",
        "source": "Synthetic fixture",
        "content": {
            "instructions": "Оберіть відповідь",
            "questions": [
                {
                    "id": str(i),
                    "text": f"Пункт {i}",
                    "options": [
                        {"value": "yes", "label": "Так"},
                        {"value": "no", "label": "Ні"},
                    ],
                }
                for i in (1, 2)
            ],
        },
        "scoring": {
            "engine": "weighted_sum_v1",
            "scales": [
                {
                    "id": "sum",
                    "label": "Сума",
                    "weights": {"1": {"yes": 2}, "2": {"no": -1}},
                }
            ],
        },
    }
    result = await client.post("/testing/questionnaires", headers=admin, json=payload)
    assert result.status_code == 201, result.text
    return result.json()["id"], payload


async def assign(client, admin, vid, rid, request_id=None):
    return await client.post(
        "/testing/attempts",
        headers=admin,
        json={
            "version_id": vid,
            "respondent_id": str(rid),
            "request_id": request_id or str(uuid4()),
        },
    )


@pytest.mark.asyncio
async def test_complete_workflow_privacy_and_idempotency(
    client,
    authenticated_user,
    authenticated_respondent,
    respondent_user,
    authenticated_psychologist,
    session,
):
    admin, resp, other = (
        headers(authenticated_user),
        headers(authenticated_respondent),
        headers(authenticated_psychologist),
    )
    vid, _ = await version(client, admin)
    # Draft is not assignable and respondent cannot enumerate the staff catalog.
    assert (await assign(client, admin, vid, respondent_user.id)).status_code == 400
    assert (
        await client.get("/testing/questionnaires", headers=resp)
    ).status_code == 403
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=other,
            json={"status": "published"},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=admin,
            json={"status": "published"},
        )
    ).status_code == 200
    assert (
        await client.get(f"/testing/questionnaires/{vid}/definition", headers=resp)
    ).status_code == 403
    assert (
        await client.get(f"/testing/questionnaires/{vid}/definition", headers=other)
    ).status_code == 403
    definition = (
        await client.get(f"/testing/questionnaires/{vid}/definition", headers=admin)
    ).json()
    assert definition["scoring"]["engine"] == "weighted_sum_v1"
    request_id = str(uuid4())
    created = await assign(client, admin, vid, respondent_user.id, request_id)
    assert created.status_code == 201, created.text
    aid = created.json()["id"]
    assert (await assign(client, admin, vid, respondent_user.id)).status_code == 409
    assert (await assign(client, admin, vid, respondent_user.id, request_id)).json()[
        "id"
    ] == aid
    assert (
        await client.get(f"/testing/attempts/{aid}", headers=other)
    ).status_code == 404
    assert (
        await client.get(f"/testing/my/attempts/{aid}", headers=admin)
    ).status_code == 403
    public = await client.get(f"/testing/my/attempts/{aid}", headers=resp)
    assert public.headers["cache-control"] == "no-store"
    assert not {"scoring", "calculation", "checksum", "warnings"} & public.json().keys()
    assert "weights" not in public.text
    assert (await client.get("/testing/my/attempts", headers=resp)).json()["total"] >= 1
    started = (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)
    ).json()
    revision = started["revision"]
    # Start and response recovery are idempotent.
    assert (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)
    ).json()["revision"] == revision
    assert (
        await client.post(
            f"/testing/my/attempts/{aid}/submit",
            headers=resp,
            json={"revision": revision},
        )
    ).status_code == 400
    assert (
        await client.put(
            f"/testing/my/attempts/{aid}/answers/999",
            headers=resp,
            json={"revision": revision, "answer": "yes"},
        )
    ).status_code == 400
    assert (
        await client.put(
            f"/testing/my/attempts/{aid}/answers/1",
            headers=resp,
            json={"revision": revision, "answer": "maybe"},
        )
    ).status_code == 400
    saved = await client.put(
        f"/testing/my/attempts/{aid}/answers/1",
        headers=resp,
        json={"revision": revision, "answer": "yes"},
    )
    assert saved.status_code == 200, saved.text
    assert (
        await client.put(
            f"/testing/my/attempts/{aid}/answers/1",
            headers=resp,
            json={"revision": revision, "answer": "no"},
        )
    ).status_code == 409
    revision = saved.json()["revision"]
    resumed = (await client.get(f"/testing/my/attempts/{aid}", headers=resp)).json()
    assert resumed["answers"]["1"] == "yes"
    saved = await client.put(
        f"/testing/my/attempts/{aid}/answers/2",
        headers=resp,
        json={"revision": revision, "answer": "no"},
    )
    revision = saved.json()["revision"]
    completed = await client.post(
        f"/testing/my/attempts/{aid}/submit", headers=resp, json={"revision": revision}
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "scored"
    assert not {"answers", "calculation", "content"} & completed.json().keys()
    assert (
        await client.post(
            f"/testing/my/attempts/{aid}/submit",
            headers=resp,
            json={"revision": revision},
        )
    ).json()["id"] == aid
    assert (
        await client.put(
            f"/testing/my/attempts/{aid}/answers/1",
            headers=resp,
            json={"revision": revision, "answer": "no"},
        )
    ).status_code == 409
    result = (await client.get(f"/testing/attempts/{aid}", headers=admin)).json()
    assert result["calculation"]["scales"][0]["raw"] == 1
    assert result["calculation"]["validity"] == "not_evaluated"
    assert result["started_at"] and result["submitted_at"]
    assert result["report"]["kind"] == "raw_scores"
    assert result["observations"] is None
    assert result["source"] == "Synthetic fixture"
    # Staff-only answer review uses the immutable edition without disclosing keys.
    answer_url = f"/testing/attempts/{aid}/answers"
    answers = await client.get(answer_url, headers=admin)
    assert answers.status_code == 200
    assert answers.headers["cache-control"] == "no-store"
    assert answers.json()["timing_available"] is False
    assert [q["label"] for q in answers.json()["items"]] == ["Так", "Ні"]
    assert "weights" not in answers.text and "scoring" not in answers.text
    assert (await client.get(answer_url, headers=other)).status_code == 404
    assert (await client.get(answer_url, headers=resp)).status_code == 403
    dynamics_url = f"/testing/respondents/{respondent_user.id}/dynamics"
    dynamic = (await client.get(dynamics_url, headers=admin)).json()
    point = next(item for item in dynamic["items"] if item["id"] == aid)
    assert point["version_id"] == vid and point["norm_group"] is None
    assert point["scales"][0]["raw"] == 1
    assert point["scales"][0]["t"] is None
    for section in ("dossier", "work"):
        url = f"/testing/respondents/{respondent_user.id}/{section}"
        assert (await client.get(url, headers=admin)).json()["can_assign_questionnaires"]
        assert not (await client.get(url, headers=other)).json()["can_assign_questionnaires"]
    assert not {"answers", "weights", "scoring"} & point.keys()
    assert not any(
        item["id"] == aid
        for item in (await client.get(dynamics_url, headers=other)).json()["items"]
    )
    assert (await client.get(dynamics_url, headers=resp)).status_code == 403
    listed = await client.get(
        "/testing/attempts",
        headers=admin,
        params={
            "respondent_id": str(respondent_user.id),
            "status": "scored",
            "search": "Синтетичний",
        },
    )
    assert any(item["id"] == aid for item in listed.json()["items"])
    assert all(item["status"] == "scored" for item in listed.json()["items"])
    # Search wildcards are literal user input, not SQL patterns.
    literal = await client.get(
        "/testing/attempts",
        headers=admin,
        params={
            "respondent_id": str(respondent_user.id),
            "search": "%",
        },
    )
    assert literal.json()["total"] == 0
    assert (
        await client.get(
            "/testing/attempts", headers=admin, params={"status": "unknown"}
        )
    ).status_code == 422
    rows = (
        await session.scalars(select(Result).where(Result.attempt_id == UUID(aid)))
    ).all()
    assert len(rows) == 1
    rid = rows[0].id
    automatic = (await client.get(f"/testing/results/{rid}", headers=admin)).json()
    assert automatic["is_valid"] is None
    invalid = await client.get(
        "/testing/results", headers=admin,
        params={"respondent_id": str(respondent_user.id), "invalid_only": True},
    )
    assert str(rid) not in {record["id"] for record in invalid.json()["items"]}
    assert (
        await client.get(f"/testing/results/{rid}", headers=other)
    ).status_code == 404
    assert (
        await client.get(f"/testing/results/{rid}/history", headers=other)
    ).status_code == 404
    listed = (
        await client.get(
            "/testing/results",
            headers=other,
            params={"respondent_id": str(respondent_user.id)},
        )
    ).json()
    assert str(rid) not in {r["id"] for r in listed["items"]}
    dossier = (
        await client.get(
            f"/testing/respondents/{respondent_user.id}/dossier", headers=other
        )
    ).json()
    assert str(rid) not in {r["id"] for r in dossier["test_results"]}
    assert (
        await client.patch(
            f"/testing/results/{rid}", headers=admin, json={"notes": "overwrite"}
        )
    ).status_code == 409
    assert (
        await client.delete(f"/testing/results/{rid}", headers=admin)
    ).status_code == 409
    review = await client.post(
        f"/testing/attempts/{aid}/review",
        headers=admin,
        json={
            "revision": result["revision"],
            "conclusion": "Перевірено на синтетичних даних",
            "observations": "  Контрольні спостереження  ",
        },
    )
    assert review.status_code == 200
    assert review.json()["reviewed_at"]
    assert review.json()["reviewed_by_name"]
    assert review.json()["observations"] == "Контрольні спостереження"
    assert review.json()["calculation"] == result["calculation"]
    # Observations are also visible in the existing dossier/result record.
    assert (await client.get(f"/testing/results/{rid}", headers=admin)).json()[
        "notes"
    ] == "Контрольні спостереження"
    revision = review.json()["revision"]
    assert (
        await client.post(
            f"/testing/attempts/{aid}/review",
            headers=admin,
            json={"revision": revision, "conclusion": "   "},
        )
    ).status_code == 422
    assert (
        await client.post(
            f"/testing/attempts/{aid}/review",
            headers=admin,
            json={
                "revision": revision,
                "conclusion": "Тест",
                "observations": "x" * 1501,
            },
        )
    ).status_code == 422
    assert (
        await client.post(
            f"/testing/attempts/{aid}/review",
            headers=admin,
            json={"revision": result["revision"], "conclusion": "Застаріле"},
        )
    ).status_code == 409
    retained = await client.post(
        f"/testing/attempts/{aid}/review",
        headers=admin,
        json={"revision": revision, "conclusion": "Оновлений висновок"},
    )
    assert retained.status_code == 200
    assert retained.json()["observations"] == "Контрольні спостереження"
    cleared = await client.post(
        f"/testing/attempts/{aid}/review",
        headers=admin,
        json={
            "revision": retained.json()["revision"],
            "conclusion": "Оновлений висновок",
            "observations": None,
        },
    )
    assert cleared.status_code == 200
    assert cleared.json()["observations"] is None
    public = (await client.get(f"/testing/my/attempts/{aid}", headers=resp)).json()
    assert (
        not {"report", "observations", "conclusion", "reviewed_by_name", "calculation"}
        & public.keys()
    )
    assert (
        await client.post(
            f"/testing/attempts/{aid}/review",
            headers=other,
            json={"revision": cleared.json()["revision"], "conclusion": "Сторонній"},
        )
    ).status_code == 404
    history = (
        await client.get(f"/testing/results/{rid}/history", headers=admin)
    ).json()
    assert len(history) == 4


@pytest.mark.asyncio
async def test_ownership_retirement_cancel_and_validation(
    client, authenticated_user, authenticated_respondent, respondent_user, user
):
    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    vid, payload = await version(client, admin)
    payload["content"]["questions"][1]["id"] = "1"
    assert (
        await client.post("/testing/questionnaires", headers=admin, json=payload)
    ).status_code == 422
    await client.post(
        f"/testing/questionnaires/{vid}/status",
        headers=admin,
        json={"status": "published"},
    )
    assert (await assign(client, admin, vid, user.id)).status_code == 400
    a = (await assign(client, admin, vid, respondent_user.id)).json()
    aid = a["id"]
    # A distinct respondent cannot access any of the attempt endpoints.
    login = "resp_" + uuid4().hex
    await client.post(
        "/users",
        headers=admin,
        json={"username": login, "password": "test12345", "role": "respondent"},
    )
    token = (
        await client.post(
            "/auth/login", json={"username": login, "password": "test12345"}
        )
    ).json()
    other = headers(token)
    assert (
        await client.get(f"/testing/my/attempts/{aid}", headers=other)
    ).status_code == 404
    assert (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=other)
    ).status_code == 404
    assert (
        await client.put(
            f"/testing/my/attempts/{aid}/answers/1",
            headers=other,
            json={"revision": 0, "answer": "yes"},
        )
    ).status_code == 404
    assert (
        await client.post(
            f"/testing/my/attempts/{aid}/submit", headers=other, json={"revision": 0}
        )
    ).status_code == 404
    await client.post(
        f"/testing/questionnaires/{vid}/status",
        headers=admin,
        json={"status": "retired"},
    )
    assert (await assign(client, admin, vid, respondent_user.id)).status_code == 400
    # Retiring only prevents new assignments, it doesn't destroy ongoing work.
    started = (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)
    ).json()
    cancelled = await client.post(
        f"/testing/attempts/{aid}/cancel",
        headers=admin,
        json={"revision": started["revision"], "reason": "Призначено помилково"},
    )
    assert cancelled.status_code == 200
    assert (await client.get(f"/testing/my/attempts/{aid}", headers=resp)).json().get(
        "answers"
    ) is None
    assert (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)
    ).status_code == 409


def test_mbdo_data_and_source_corrections():
    data = json.loads(
        files("app.api.modules.testing").joinpath("data/mbdo.json").read_text()
    )
    assert [q["id"] for q in data["content"]["questions"]] == [
        str(i) for i in range(1, 378)
    ]
    scoring = data["scoring"]
    assert len(scoring["norms"]["male"]) == len(scoring["norms"]["female"]) == 66
    assert scoring["corrections"]["8"] == {"1": 4, "4": 3, "9": 2}
    assert "0" not in scoring["corrections"]
    for scale in ("L", "F", "K", "1", "2", "3", "4", "6", "7", "8", "9", "0"):
        key = scoring["keys"][scale]
        assert not set(key["true"]) & set(key["false"])
    answers = {str(i): "true" for i in range(1, 378)}
    # Force K=8 and exercise all corrections without guessing scale 5.
    for q in scoring["keys"]["K"]["false"][:7]:
        answers[q] = "false"
    result = calculate(scoring, answers, "male")
    by_id = {r["id"]: r for r in result["scales"]}
    assert by_id["K"]["raw"] == 8
    assert by_id["1"]["correction"] == 4
    assert by_id["4"]["correction"] == 3
    assert by_id["7"]["correction"] == by_id["8"]["correction"] == 8
    assert by_id["9"]["correction"] == 2
    assert by_id["5"]["t"] is None and by_id["5"]["alternatives"]
    assert result["validity"] == "indeterminate"
    # Any missing conversion remains None, never a clipped or invented value.
    for row in result["scales"]:
        if row["issue"]:
            assert row["t"] is None


@pytest.mark.asyncio
async def test_draft_updates_require_checksum_and_freeze_on_publication(
    client, authenticated_user, authenticated_psychologist
):
    admin = headers(authenticated_user)
    other = headers(authenticated_psychologist)
    vid, payload = await version(client, admin)
    catalog = (await client.get("/testing/questionnaires", headers=admin)).json()
    old_checksum = next(v["checksum"] for v in catalog if v["id"] == vid)
    body = {
        **payload,
        "title": "Оновлена синтетична чернетка",
        "expected_checksum": old_checksum,
    }
    url = f"/testing/questionnaires/{vid}"
    assert (await client.put(url, headers=other, json=body)).status_code == 403
    response = await client.put(url, headers=admin, json=body)
    assert response.status_code == 200, response.text
    new_checksum = response.json()["checksum"]
    assert new_checksum != old_checksum
    assert (await client.get(f"{url}/definition", headers=admin)).json()[
        "title"
    ] == body["title"]
    assert (await client.put(url, headers=admin, json=body)).status_code == 409
    # A stale activation cannot publish a draft that changed after review.
    assert (
        await client.post(
            f"{url}/status",
            headers=admin,
            json={
                "status": "published",
                "expected_checksum": old_checksum,
            },
        )
    ).status_code == 409
    activated = await client.post(
        f"{url}/status",
        headers=admin,
        json={
            "status": "published",
            "expected_checksum": new_checksum,
        },
    )
    assert activated.status_code == 200
    assert activated.json()["status"] == "published"
    assert (
        await client.put(
            url, headers=admin, json={**body, "expected_checksum": new_checksum}
        )
    ).status_code == 409
    assert (await client.get(f"{url}/definition", headers=admin)).json()[
        "title"
    ] == body["title"]


@pytest.mark.asyncio
async def test_sequential_confirmation_prevents_skips_and_unapproved_answer_edits(
    client, authenticated_user, authenticated_respondent, respondent_user
):
    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    vid, _ = await version(client, admin)
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=admin,
            json={"status": "published"},
        )
    ).status_code == 200
    assigned = (await assign(client, admin, vid, respondent_user.id)).json()
    aid = assigned["id"]
    started = (
        await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)
    ).json()
    rev = started["revision"]
    skipped = await client.put(
        f"/testing/my/attempts/{aid}/answers/2",
        headers=resp,
        json={"answer": "yes", "revision": rev},
    )
    assert skipped.status_code == 400
    missing = await client.put(
        f"/testing/my/attempts/{aid}/answers/1",
        headers=resp,
        json={"answer": "", "revision": rev},
    )
    assert missing.status_code == 422
    first = await client.put(
        f"/testing/my/attempts/{aid}/answers/1",
        headers=resp,
        json={"answer": "yes", "revision": rev},
    )
    assert first.status_code == 200
    rev = first.json()["revision"]
    changed = await client.put(
        f"/testing/my/attempts/{aid}/answers/1",
        headers=resp,
        json={"answer": "no", "revision": rev},
    )
    assert changed.status_code == 409
    current = (await client.get(f"/testing/my/attempts/{aid}", headers=resp)).json()
    assert current["answers"] == {"1": "yes"} and current["revision"] == rev
    same = await client.put(
        f"/testing/my/attempts/{aid}/answers/1",
        headers=resp,
        json={"answer": "yes", "revision": rev},
    )
    assert same.status_code == 200 and same.json()["revision"] == rev
    second = await client.put(
        f"/testing/my/attempts/{aid}/answers/2",
        headers=resp,
        json={"answer": "no", "revision": rev},
    )
    assert second.status_code == 200 and second.json()["answered"] == 2


@pytest.mark.asyncio
async def test_answer_editing_requires_explicit_source_permission_in_an_immutable_edition(
    client, authenticated_user, authenticated_respondent, respondent_user
):
    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    _, payload = await version(client, admin)
    payload["code"] += "-editable"
    payload["content"].update(
        allow_answer_edit=True,
        answer_edit_source="Synthetic fixture explicitly permits changing confirmed responses before submitting",
    )
    response = await client.post("/testing/questionnaires", headers=admin, json=payload)
    assert response.status_code == 201, response.text
    vid = response.json()["id"]
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=admin,
            json={"status": "published"},
        )
    ).status_code == 200
    aid = (await assign(client, admin, vid, respondent_user.id)).json()["id"]
    rev = (await client.post(f"/testing/my/attempts/{aid}/start", headers=resp)).json()[
        "revision"
    ]
    for answer in ["yes", "no"]:
        response = await client.put(
            f"/testing/my/attempts/{aid}/answers/1",
            headers=resp,
            json={"answer": answer, "revision": rev},
        )
        assert response.status_code == 200, response.text
        rev = response.json()["revision"]
    current = (await client.get(f"/testing/my/attempts/{aid}", headers=resp)).json()
    assert current["answers"] == {"1": "no"}
    payload["code"] += "-missing-proof"
    payload["content"]["answer_edit_source"] = " "
    rejected = await client.post("/testing/questionnaires", headers=admin, json=payload)
    assert rejected.status_code == 422


@pytest.mark.asyncio
async def test_cancellation_preserves_the_full_source_and_norm_metadata(
    client, authenticated_user, respondent_user
):
    admin = headers(authenticated_user)
    _, payload = await version(client, admin)
    payload["code"] += "-norms"
    payload["content"]["norm_groups"] = {"control": "Контрольна таблиця норм"}
    imported = await client.post("/testing/questionnaires", headers=admin, json=payload)
    assert imported.status_code == 201, imported.text
    vid = imported.json()["id"]
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=admin,
            json={"status": "published"},
        )
    ).status_code == 200
    assigned = await client.post(
        "/testing/attempts",
        headers=admin,
        json={
            "version_id": vid,
            "respondent_id": str(respondent_user.id),
            "norm_group": "control",
            "request_id": str(uuid4()),
        },
    )
    assert assigned.status_code == 201, assigned.text
    aid = assigned.json()["id"]
    before = (await client.get(f"/testing/attempts/{aid}", headers=admin)).json()
    response = await client.post(
        f"/testing/attempts/{aid}/cancel",
        headers=admin,
        json={"revision": before["revision"], "reason": "Synthetic regression check"},
    )
    assert response.status_code == 200, response.text
    after = response.json()
    assert after["status"] == "cancelled"
    for key in (
        "norm_group",
        "norm_group_label",
        "source",
        "checksum",
        "version",
        "title",
    ):
        assert after[key] == before[key], key
    assert after["norm_group_label"] == "Контрольна таблиця норм"


@pytest.mark.asyncio
async def test_manual_authoring_requires_an_exact_checked_draft(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    respondent_user,
    session,
    monkeypatch,
):
    from app.api.modules.testing.interactive import authoring
    from app.api.modules.testing.interactive.models import QuestionnaireEditionAudit

    admin = headers(authenticated_user)
    psych = headers(authenticated_psychologist)
    respondent = headers(authenticated_respondent)
    created = await client.post(
        "/testing/methodics",
        headers=psych,
        json={
            "name": "Власна навчальна методика",
            "category": "main",
            "scales": ["Ручна шкала"],
        },
    )
    assert created.status_code == 201
    methodic = created.json()
    assert methodic["category"] == "custom"
    identifier = str(uuid4())
    url = f"/testing/questionnaires/{identifier}"
    options = [{"value": "0", "label": "Ні"}, {"value": "1", "label": "Так"}]
    body = {
        "methodic_id": methodic["id"],
        "version": "",
        "title": methodic["name"],
        "source": "",
        "content": {
            "instructions": "Оберіть варіант.",
            "questions": [
                {"id": "q1", "text": "Перше", "options": options},
                {"id": "q2", "text": "", "options": options},
            ],
        },
        "scoring": {
            "scales": [
                {
                    "id": "raw",
                    "label": "Шкала",
                    "weights": {"q1": {"0": 0, "1": None}},
                }
            ]
        },
    }
    assert (
        await client.put(f"{url}/authoring", headers=psych, json=body)
    ).status_code == 403
    initial = await client.put(f"{url}/authoring", headers=admin, json=body)
    assert initial.status_code == 200, initial.text
    first = initial.json()
    assert first["issues"] and not first["authoring"]["checked"]
    retry = await client.put(f"{url}/authoring", headers=admin, json=body)
    assert retry.json() == first
    draft = await client.get(f"{url}/authoring", headers=admin)
    assert draft.json()["definition"]["scoring"]["scales"][0]["weights"] == {
        "q1": {"0": 0.0, "1": None}
    }
    assert (await client.get(f"{url}/definition", headers=psych)).status_code == 403
    assert (await client.get(f"{url}/authoring", headers=respondent)).status_code == 403
    found = await client.get("/testing/questionnaires", headers=psych)
    assert identifier not in {record["id"] for record in found.json()}
    assert (
        await assign(client, admin, identifier, respondent_user.id)
    ).status_code == 400
    assert (
        await client.post(
            f"{url}/status",
            headers=admin,
            json={
                "status": "published",
                "expected_checksum": first["checksum"],
            },
        )
    ).status_code == 409

    body["source"] = "Синтетичний еталон"
    body["content"]["questions"][1]["text"] = "Друге"
    body["scoring"]["scales"][0]["weights"] = {
        "q1": {"0": -0.5, "1": 0},
        "q2": None,
    }
    body["scoring"]["conclusions"] = [
        {
            "id": "demo",
            "title": "Синтетичний поріг",
            "text": "Контрольна умова",
            "conditions": [{"scale_id": "raw", "min": -0.5, "max": -0.5}],
        }
    ]
    body["expected_checksum"] = first["checksum"]
    ready = await client.put(f"{url}/authoring", headers=admin, json=body)
    assert ready.status_code == 200, ready.text
    checksum = ready.json()["checksum"]
    assert ready.json()["issues"] == []
    check = {
        "expected_checksum": checksum,
        "answers": {"q1": "0", "q2": "1"},
        "expected_scores": {"raw": -0.5},
        "reference": "Демо протокол, № 1",
        "expected_conclusions": ["demo"],
    }
    wrong = await client.post(
        f"{url}/check",
        headers=admin,
        json={
            **check,
            "expected_conclusions": [],
        },
    )
    assert wrong.status_code == 200 and not wrong.json()["matched"]
    assert (await client.post(f"{url}/check", headers=admin, json=check)).json()[
        "matched"
    ]

    body["title"] += " · уточнено"
    body["version"] = ready.json()["version"]
    body["expected_checksum"] = checksum
    changed = (await client.put(f"{url}/authoring", headers=admin, json=body)).json()
    assert not changed["authoring"]["checked"]
    checksum = changed["checksum"]
    assert (
        await client.post(
            f"{url}/status",
            headers=admin,
            json={
                "status": "published",
                "expected_checksum": checksum,
            },
        )
    ).status_code == 409
    check["expected_checksum"] = checksum
    assert (await client.post(f"{url}/check", headers=admin, json=check)).json()[
        "matched"
    ]
    published = await client.post(
        f"{url}/status",
        headers=admin,
        json={
            "status": "published",
            "expected_checksum": checksum,
        },
    )
    assert published.status_code == 200, published.text
    assert (
        await client.put(f"{url}/authoring", headers=admin, json=body)
    ).status_code == 409
    definition = (await client.get(f"{url}/definition", headers=admin)).json()
    assert "q2" not in definition["scoring"]["scales"][0]["weights"]
    assert (
        calculate(definition["scoring"], check["answers"], None)["scales"][0]["raw"]
        == -0.5
    )
    assert (
        await assign(client, admin, identifier, respondent_user.id)
    ).status_code == 201
    on_paper = await client.post(
        "/testing/paper-answers",
        headers=admin,
        json={
            "version_id": identifier,
            "respondent_id": str(respondent_user.id),
            "request_id": str(uuid4()),
            "test_date": date.today().isoformat(),
            "answers": check["answers"],
        },
    )
    assert on_paper.status_code == 201, on_paper.text
    paper = await client.get(f"/testing/attempts/{on_paper.json()['id']}", headers=admin)
    assert paper.status_code == 200
    assert paper.json()["calculation"]["scales"][0]["raw"] == -0.5
    journal = (await client.get("/testing/questionnaires", headers=psych)).json()
    assert "authoring" not in next(item for item in journal if item["id"] == identifier)
    actions = (
        await session.scalars(
            select(QuestionnaireEditionAudit.action)
            .where(QuestionnaireEditionAudit.version_id == UUID(identifier))
            .order_by(QuestionnaireEditionAudit.created_at)
        )
    ).all()
    assert actions == [
        "created",
        "saved",
        "check_failed",
        "checked",
        "saved",
        "checked",
        "published",
    ]
    monkeypatch.setattr(authoring.get_config(), "manual_questionnaire_writes_enabled", False)
    options_url = "/testing/questionnaires/authoring-options"
    assert (await client.get(options_url, headers=admin)).json() == {"enabled": False}
    assert (
        await client.put(
            f"/testing/questionnaires/{uuid4()}/authoring",
            headers=admin,
            json={**body, "expected_checksum": None},
        )
    ).status_code == 503
    assert (
        await client.post(
            f"{url}/status",
            headers=admin,
            json={
                "status": "retired",
                "expected_checksum": checksum,
            },
        )
    ).status_code == 200
    historical = await client.get(
        f"/testing/attempts/{on_paper.json()['id']}", headers=admin
    )
    assert historical.json()["calculation"]["scales"][0]["raw"] == -0.5
