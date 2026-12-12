from datetime import timedelta
from uuid import uuid4

from app.api.common.dates import kyiv_day
from app.api.modules.users.enums import UserRole
from app.settings import get_config
from tests.fixtures.users.admin import _create_user


async def new_psychologist(uow, client, name):
    user = await _create_user(uow, name, "only-for-test", UserRole.psychologist)
    login = await client.post(
        "/auth/login", json={"username": name, "password": "only-for-test"}
    )
    return user, {"Authorization": "Bearer " + login.json()["access_token"]}


async def test_caseload_counts_only_current_pss_and_binds_cursor(
    client,
    uow,
    monkeypatch,
    assignment_head,
):
    cfg = get_config()
    psychologist_user, headers = await new_psychologist(
        uow, client, "process-caseload-owner"
    )
    url = "/workspace/caseload"
    assert (await client.get(url, headers=headers)).status_code == 403
    monkeypatch.setattr(cfg, "workspace_processes_enabled", True)
    monkeypatch.setattr(cfg, "workspace_process_users", {psychologist_user.id})
    today = kyiv_day()
    for i, scopes in enumerate([["pss", "ppv"], ["pss"], ["ppv"]]):
        person = await _create_user(
            uow, "process-case-" + str(i), "only-for-test", UserRole.respondent
        )
        result = await client.post(
            "/assignments",
            headers=assignment_head,
            json={
                "respondent_id": str(person.id),
                "psychologist_id": str(psychologist_user.id),
                "start_date": str(today),
                "scopes": scopes,
            },
        )
        assert result.status_code == 201, result.text
    first = (await client.get(url, headers=headers, params={"limit": 1})).json()
    assert first["scope"] == "mine" and first["total"] == 2
    other = (
        await client.get(
            url, headers=headers, params={"limit": 1, "cursor": first["next_cursor"]}
        )
    ).json()
    assert (
        len(other["items"]) == 1
        and other["items"] != first["items"]
        and other["next_cursor"] is None
    )
    previous = await client.get(
        url, headers=headers, params={"limit": 1, "cursor": other["previous_cursor"]}
    )
    assert previous.json()["items"] == first["items"]
    assert previous.json()["previous_cursor"] is None
    assert (
        await client.get(
            url,
            headers=headers,
            params={"search": "different", "cursor": first["next_cursor"]},
        )
    ).status_code == 422
    past = (
        await client.get(
            url, headers=headers, params={"as_of": str(today - timedelta(days=1))}
        )
    ).json()
    assert past["total"] is None and past["coverage_status"] == "current_only"


async def test_leader_registers_only_basis_without_disclosing_notes(
    client,
    uow,
    monkeypatch,
    assignment_head,
    authenticated_user,
):
    cfg = get_config()
    psychologist_user, headers = await new_psychologist(
        uow, client, "process-basis-owner"
    )
    respondent_user = await _create_user(
        uow, "process-basis-person", "only-for-test", UserRole.respondent
    )
    technical = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    owner = (await client.get("/users/me", headers=assignment_head)).json()
    from uuid import UUID

    monkeypatch.setattr(cfg, "workspace_processes_enabled", True)
    monkeypatch.setattr(
        cfg, "workspace_process_users", {UUID(owner["id"]), psychologist_user.id}
    )
    await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": str(respondent_user.id),
            "psychologist_id": str(psychologist_user.id),
            "start_date": str(kyiv_day()),
            "scopes": ["pss"],
        },
    )
    r = await client.post(
        f"/care/people/{respondent_user.id}/visits",
        headers=headers,
        json={
            "date": str(kyiv_day()),
            "start_time": "09:00",
            "end_time": "09:30",
            "request_id": str(uuid4()),
        },
    )
    assert r.is_success, r.text
    path = "/care/visits/" + r.json()["event_id"]
    visit = (await client.get(path, headers=headers)).json()
    r = await client.put(
        path,
        headers=headers,
        json={
            "notes": {
                **visit["notes"],
                "observation": "Конфіденційний навчальний запис",
            },
            "revision": visit["revision"],
        },
    )
    assert r.is_success
    assert (await client.get(path + "/basis", headers=technical)).status_code == 403
    assert (await client.get(path + "/basis", headers=headers)).status_code == 403
    queue = (
        await client.get("/workspace/day?view=basis", headers=assignment_head)
    ).json()
    assert visit["event_id"] not in [row["id"] for row in queue["items"]]
    planned = await client.get(path + "/basis", headers=assignment_head)
    assert planned.is_success and planned.json()["status"] == "planned"
    completed = await client.put(
        path,
        headers=headers,
        json={
            "notes": {**r.json()["notes"], "conclusion": "Навчальний приклад"},
            "revision": r.json()["revision"],
            "complete": True,
        },
    )
    assert completed.is_success, completed.text
    queue = (
        await client.get("/workspace/day?view=basis", headers=assignment_head)
    ).json()
    assert visit["event_id"] in [row["id"] for row in queue["items"]]
    limited = await client.get(path + "/basis", headers=assignment_head)
    assert limited.is_success and "observation" not in limited.text
    assert limited.json()["start_time"] == "09:00:00"
    assert limited.json()["end_time"] == "09:30:00"
    assert limited.json()["psychologist"] == psychologist_user.username
    assert limited.json()["status"] == "completed"
    values = {
        "revision": limited.json()["revision"],
        "basis": "self",
        "basis_detail": "Потреба у зустрічі",
    }
    for _ in range(2):
        result = await client.put(path + "/basis", headers=assignment_head, json=values)
        assert result.is_success, result.text
    after = (await client.get(path, headers=headers)).json()["notes"]
    assert (
        after["basis"] == "self"
        and after["observation"] == "Конфіденційний навчальний запис"
    )
    remaining = (
        await client.get("/workspace/day?view=basis", headers=assignment_head)
    ).json()
    assert visit["event_id"] not in [row["id"] for row in remaining["items"]]


async def test_private_draft_is_versioned_and_never_completes_the_visit(
    client, uow, assignment_head
):
    owner, headers = await new_psychologist(uow, client, "private-draft-owner")
    _, stranger = await new_psychologist(uow, client, "private-draft-other")
    person = await _create_user(
        uow, "private-draft-person", "only-for-test", UserRole.respondent
    )
    assignment = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": str(person.id),
            "psychologist_id": str(owner.id),
            "start_date": str(kyiv_day()),
            "scopes": ["pss"],
        },
    )
    assert assignment.status_code == 201
    visit = await client.post(
        f"/care/people/{person.id}/visits",
        headers=headers,
        json={
            "date": str(kyiv_day()),
            "request_id": str(uuid4()),
        },
    )
    key = visit.json()["event_id"]
    url = f"/workspace/drafts/visit/{key}"
    stored = (await client.get(url, headers=headers)).json()
    assert stored["fields"] == {}
    body = {**stored, "fields": {"observation": "Незавершений навчальний запис"}}
    created = await client.put(url, headers=headers, json=body)
    assert created.status_code == 200 and created.json()["version"] == 1
    assert (await client.put(url, headers=headers, json=body)).json() == created.json()
    assert (await client.get(url, headers=headers)).json() == created.json()
    assert (await client.get(url, headers=stranger)).status_code in (403, 404)
    assert (
        await client.put(
            url,
            headers=headers,
            json={**body, "fields": {"observation": "Інша вкладка"}},
        )
    ).status_code == 409
    assert (
        await client.put(
            url,
            headers=headers,
            json={**body, "fields": {"observation": {"invalid": True}}},
        )
    ).status_code == 422
    canonical_url = f"/care/visits/{key}"
    canonical = (await client.get(canonical_url, headers=headers)).json()
    assert canonical["status"] != "completed" and not canonical["notes"]["observation"]
    written = await client.put(
        canonical_url,
        headers=headers,
        json={
            "notes": {**canonical["notes"], **body["fields"]},
            "revision": canonical["revision"],
            "complete": False,
        },
    )
    assert written.status_code == 200
    assert (await client.get(url, headers=headers)).json()["fields"] == {}
    assert (await client.put(url, headers=headers, json=body)).status_code == 409
