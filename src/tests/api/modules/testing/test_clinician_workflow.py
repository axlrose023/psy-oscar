from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select

from app.api.modules.testing.interactive.models import QuestionnaireAttempt
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.workflow.models import AssessmentHistory
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from tests.api.modules.testing.test_questionnaires import assign, headers, version


async def published(client, admin):
    id, payload = await version(client, admin)
    result = await client.post(
        f"/testing/questionnaires/{id}/status",
        headers=admin,
        json={"status": "published"},
    )
    assert result.status_code == 200
    return id, payload


async def complete(device, prefix, headers=None):
    options = {}
    if prefix.endswith("/handoff"):
        current = (await device.get(prefix + "/current")).json()
        assert (
            current["content"]["requires_consent"]
            and not current["content"]["questions"]
        )
        assert (await device.post(prefix + "/start")).status_code == 400
        options["json"] = {
            "attempt_id": current["id"],
            "understood": True,
            "consent": True,
        }
    start = await device.post(prefix + "/start", headers=headers, **options)
    assert start.status_code == 200, start.text
    revision = start.json()["revision"]
    for id, answer in [("1", "yes"), ("2", "no")]:
        result = await device.put(
            prefix + f"/answers/{id}",
            headers=headers,
            json={"revision": revision, "answer": answer},
        )
        assert result.status_code == 200, result.text
        revision = result.json()["revision"]
    result = await device.post(
        prefix + "/submit", headers=headers, json={"revision": revision}
    )
    assert result.status_code == 200, result.text
    if prefix.endswith("/handoff"):
        assert not {
            "respondent_id", "respondent_name", "assigned_by_name",
            "calculation", "staff_return", "calendar_return",
        } & result.json().keys()
        retry = await device.post(prefix + "/submit", json={"revision": revision})
        assert retry.status_code == 200 and retry.json() == result.json()
    return result.json()


@pytest.mark.asyncio
async def test_preview_is_read_only_private_and_uses_source_questions(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    session,
):
    admin, psych, resp = map(
        headers,
        [authenticated_user, authenticated_psychologist, authenticated_respondent],
    )
    vid, payload = await version(client, admin)
    assert (
        await client.get(f"/testing/workflow/preview/{vid}", headers=psych)
    ).status_code == 404
    assert (
        await client.get(f"/testing/workflow/preview/{vid}", headers=resp)
    ).status_code == 403
    before = await session.scalar(
        select(func.count()).select_from(QuestionnaireAttempt)
    )
    shown = await client.get(
        f"/testing/workflow/preview/{vid}",
        headers=admin,
        params={"page_size": 1, "page": 2},
    )
    assert shown.status_code == 200, shown.text
    assert shown.json()["items"] == [payload["content"]["questions"][1]]
    assert not {"scoring", "weights", "answers", "calculation"} & shown.json().keys()
    assert (
        await session.scalar(select(func.count()).select_from(QuestionnaireAttempt))
        == before
    )


@pytest.mark.asyncio
async def test_empty_queue_skips_row_lookup_but_keeps_totals_and_page(
    client, authenticated_user, respondent_user, session, monkeypatch
):
    admin = headers(authenticated_user)
    person = User(
        username="queue-" + uuid4().hex,
        password=respondent_user.password,
        role=UserRole.respondent,
        is_active=True,
        last_name="Навчальний",
    )
    session.add(person)
    await session.commit()
    vid, _ = await published(client, admin)
    assert (await assign(client, admin, vid, person.id)).is_success

    async def unexpected_list(*args, **kwargs):
        pytest.fail("The queue count already excludes every row")

    monkeypatch.setattr(QuestionnaireService, "list", unexpected_list)
    response = await client.get(
        "/testing/workflow/queue",
        headers=admin,
        params={
            "respondent_id": str(person.id),
            "view": "reviewed",
            "page": 2,
            "page_size": 5,
            "search": "Навчальний",
        },
    )
    assert response.json() == {
        "counts": {"assigned": 1, "in_progress": 0, "pending": 0, "reviewed": 0},
        "total": 0,
        "items": [],
        "page": 2,
        "page_size": 5,
    }


@pytest.mark.asyncio
async def test_queue_uses_server_visibility_and_separate_review_state(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    respondent_user,
):
    admin, other, resp = map(
        headers,
        [authenticated_user, authenticated_psychologist, authenticated_respondent],
    )
    vid, _ = await published(client, admin)
    a = (await assign(client, admin, vid, respondent_user.id)).json()
    await complete(client, f"/testing/my/attempts/{a['id']}", resp)
    params = {"respondent_id": str(respondent_user.id), "view": "pending"}
    pending = await client.get("/testing/workflow/queue", headers=admin, params=params)
    assert a["id"] in [item["id"] for item in pending.json()["items"]]
    hidden = await client.get("/testing/workflow/queue", headers=other, params=params)
    assert hidden.json()["total"] == 0 and all(
        v == 0 for v in hidden.json()["counts"].values()
    )
    detail = (await client.get(f"/testing/attempts/{a['id']}", headers=admin)).json()
    reviewed = await client.post(
        f"/testing/attempts/{a['id']}/review",
        headers=admin,
        json={"revision": detail["revision"], "conclusion": "Висновок психолога"},
    )
    assert reviewed.status_code == 200, reviewed.text
    after = (
        await client.get("/testing/workflow/queue", headers=admin, params=params)
    ).json()
    assert a["id"] not in [item["id"] for item in after["items"]]
    assert (
        await client.get("/testing/workflow/queue", headers=resp)
    ).status_code == 403


@pytest.mark.asyncio
async def test_assessment_atomic_assignment_retries_and_private_templates(
    client, authenticated_user, authenticated_psychologist, respondent_user, session
):
    admin, other = map(headers, [authenticated_user, authenticated_psychologist])
    v1, _ = await published(client, admin)
    v2, _ = await published(client, admin)
    old = (await assign(client, admin, v2, respondent_user.id)).json()
    body = {
        "request_id": str(uuid4()),
        "respondent_id": str(respondent_user.id),
        "name": "Набір перевірки",
        "items": [{"version_id": v1}, {"version_id": v2}],
        "save_template": True,
    }
    rejected = await client.post(
        "/testing/workflow/assessments", headers=admin, json=body
    )
    assert rejected.status_code == 409, rejected.text
    assert (await client.get("/testing/workflow/templates", headers=admin)).json() == []
    assert not await session.scalar(
        select(QuestionnaireAttempt).where(QuestionnaireAttempt.version_id == UUID(v1))
    )
    cancelled = await client.post(
        f"/testing/attempts/{old['id']}/cancel",
        headers=admin,
        json={"revision": old["revision"], "reason": "Технічне призначення"},
    )
    assert cancelled.status_code == 200
    created = await client.post(
        "/testing/workflow/assessments", headers=admin, json=body
    )
    assert created.status_code == 201, created.text
    result = created.json()
    summaries = (
        await client.get(
            f"/testing/workflow/respondents/{respondent_user.id}/assessments",
            headers=admin,
        )
    ).json()
    assert summaries[0]["id"] == result["id"] and summaries[0]["total"] == 2
    assert not {"items", "answers", "calculation", "conclusion"} & summaries[0].keys()
    assert (
        await client.get(
            f"/testing/workflow/respondents/{respondent_user.id}/assessments",
            headers=other,
        )
    ).json() == []
    repeated = await client.post(
        "/testing/workflow/assessments", headers=admin, json=body
    )
    assert repeated.json()["id"] == result["id"]
    assert (
        len((await client.get("/testing/workflow/templates", headers=admin)).json())
        == 1
    )
    assert [a["id"] for a in repeated.json()["items"]] == [
        a["id"] for a in result["items"]
    ]
    assert (
        await client.post(
            "/testing/workflow/assessments",
            headers=admin,
            json={**body, "name": "Інша назва"},
        )
    ).status_code == 409
    assert (
        await client.get(f"/testing/workflow/assessments/{result['id']}", headers=other)
    ).status_code == 404
    template = await client.post(
        "/testing/workflow/templates",
        headers=admin,
        json={"name": "Мій набір", "version_ids": [v1, v2]},
    )
    assert template.status_code == 201
    assert (await client.get("/testing/workflow/templates", headers=other)).json() == []
    assert (
        await client.post(
            f"/testing/workflow/templates/{template.json()['id']}/archive",
            headers=other,
        )
    ).status_code == 404
    assert (
        await client.post(
            f"/testing/workflow/templates/{template.json()['id']}/archive",
            headers=admin,
        )
    ).status_code == 200
    assert not any(
        t["id"] == template.json()["id"]
        for t in (await client.get("/testing/workflow/templates", headers=admin)).json()
    )
    assert (
        await client.post(
            f"/testing/questionnaires/{v2}/status",
            headers=admin,
            json={"status": "retired"},
        )
    ).status_code == 200
    assert (
        await client.post(
            "/testing/workflow/templates",
            headers=admin,
            json={"name": "Архівна редакція", "version_ids": [v2]},
        )
    ).status_code == 400


@pytest.mark.asyncio
async def test_handoff_advances_once_in_order_without_exposing_staff_data(
    app, client, authenticated_user, respondent_user
):
    admin = headers(authenticated_user)
    v1, _ = await published(client, admin)
    v2, _ = await published(client, admin)
    result = await client.post(
        "/testing/workflow/assessments",
        headers=admin,
        json={
            "request_id": str(uuid4()),
            "respondent_id": str(respondent_user.id),
            "name": "Очний набір",
            "items": [{"version_id": v1}, {"version_id": v2}],
        },
    )
    assert result.status_code == 201, result.text
    a, b = result.json()["items"]
    membership = {"id": result.json()["id"], "name": "Очний набір"}
    for path in ("/testing/attempts", "/testing/workflow/queue?view=assigned"):
        listed = await client.get(path, headers=admin)
        assert listed.status_code == 200, listed.text
        assert {
            item["id"]: item.get("assessment")
            for item in listed.json()["items"]
            if item["id"] in (a["id"], b["id"])
        } == {
            a["id"]: membership,
            b["id"]: membership,
        }
    link = await client.get(
        f"/testing/workflow/attempts/{b['id']}/assessment", headers=admin
    )
    assert link.json()["next_attempt_id"] == a["id"]
    async with AsyncClient(
        transport=ASGITransport(app), base_url="http://test"
    ) as device:
        assert (
            await device.post(f"/testing/attempts/{b['id']}/handoff", headers=admin)
        ).status_code == 409
        assert (
            await device.post(f"/testing/attempts/{a['id']}/handoff", headers=admin)
        ).status_code == 200
        early = await device.post("/testing/handoff/next", json={"attempt_id": a["id"]})
        assert early.status_code == 409
        done = await complete(device, "/testing/handoff")
        assert done["assessment_progress"] == {
            "position": 1,
            "total": 2,
            "completed": 1,
            "has_next": True,
        }
        next_step = await device.post(
            "/testing/handoff/next", json={"attempt_id": a["id"]}
        )
        assert next_step.status_code == 200, next_step.text
        assert next_step.json()["id"] == b["id"]
        assert (
            not {
                "calculation",
                "scoring",
                "respondent_id",
                "respondent_name",
                "conclusion",
            }
            & next_step.json().keys()
        )
        repeat = await device.post(
            "/testing/handoff/next", json={"attempt_id": a["id"]}
        )
        assert repeat.json()["id"] == b["id"] and repeat.json()["status"] == "assigned"
        assert (
            await device.get("/testing/workflow/templates", headers=admin)
        ).status_code == 401
        assert (await device.get("/testing/workflow/queue")).status_code == 401
        done = await complete(device, "/testing/handoff")
        assert (
            done["assessment_progress"]["completed"] == 2
            and not done["assessment_progress"]["has_next"]
        )
        returned = await device.post(
            "/testing/handoff/return", json={"password": "admin123"}
        )
        assert returned.status_code == 200, returned.text
        assert returned.json()["attempt_id"] == b["id"]
        assert returned.json()["assessment_id"] == result.json()["id"]


@pytest.mark.asyncio
async def test_assessment_links_materials_of_one_person_preserves_attempt_and_rejects_stale_update(
    client, authenticated_user, respondent_user, session
):
    admin = headers(authenticated_user)
    vid, _ = await published(client, admin)
    response = await client.post(
        "/testing/workflow/assessments",
        headers=admin,
        json={
            "request_id": str(uuid4()),
            "respondent_id": str(respondent_user.id),
            "name": "Обстеження з матеріалами",
            "items": [{"version_id": vid}],
        },
    )
    assert response.status_code == 201, response.text
    assessment = response.json()
    other = User(
        username="materials-" + uuid4().hex,
        password=respondent_user.password,
        role=UserRole.respondent,
        is_active=True,
        last_name="Інший",
    )
    session.add(other)
    await session.commit()

    async def create(path, body):
        response = await client.post("/testing/" + path, headers=admin, json=body)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    interview = await create(
        "interviews",
        {"respondent_id": str(respondent_user.id), "interview_date": "2026-11-16"},
    )
    unrelated = await create(
        "interviews", {"respondent_id": str(other.id), "interview_date": "2026-11-16"}
    )
    certificate_body = {
        "respondent_id": str(respondent_user.id),
        "certificate_date": "2026-11-16",
        "verdict": "recommended",
    }
    certificate = await create("certificates", certificate_body)
    another_certificate = await create("certificates", certificate_body)
    protocol = await create(
        "protocols",
        {
            "respondent_id": str(respondent_user.id),
            "protocol_date": "2026-11-16",
            "certificate_id": certificate,
        },
    )
    path = "/testing/workflow/assessments/" + assessment["id"]
    body = {
        "revision": 0,
        "conclusion": "Обстеження ще триває. Збережено матеріали бесіди.",
        "materials": {
            "interview": interview,
            "certificate": certificate,
            "protocol": protocol,
        },
    }
    saved = await client.put(path, headers=admin, json=body)
    assert saved.status_code == 200, saved.text
    assert (
        saved.json()["materials"] == body["materials"] and saved.json()["revision"] == 1
    )
    assert saved.json()["status"] == "assigned"
    assert saved.json()["items"][0]["answered"] == 0
    assert (await client.put(path, headers=admin, json=body)).status_code == 409
    invalid_person = {**body, "revision": 1, "materials": {"interview": unrelated}}
    assert (
        await client.put(path, headers=admin, json=invalid_person)
    ).status_code == 400
    mismatch = {
        **body,
        "revision": 1,
        "materials": {**body["materials"], "certificate": another_certificate},
    }
    assert (await client.put(path, headers=admin, json=mismatch)).status_code == 400
    current = (await client.get(path, headers=admin)).json()
    assert current["materials"] == body["materials"] and current["revision"] == 1
    assert (
        await session.scalar(
            select(func.count())
            .select_from(AssessmentHistory)
            .where(AssessmentHistory.assessment_id == UUID(assessment["id"]))
        )
        == 2  # Creation and one accepted update; rejected requests add no history.
    )
