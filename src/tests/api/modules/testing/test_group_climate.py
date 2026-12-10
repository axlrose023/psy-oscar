from hashlib import sha256
from secrets import token_hex
from uuid import UUID

import pytest

from app.api.modules.testing.models import ClimateCollection
from app.settings import get_config


async def create_group(client, headers):
    response = await client.post(
        "/events",
        headers=headers,
        json={
            "date": "2026-12-10",
            "activity_type": "spd",
            "status": "planned",
            "target_unit": "Демонстраційна група",
        },
    )
    response.raise_for_status()
    return response.json()["id"]


def pass_codes(count):
    codes = [token_hex(32) for _ in range(count)]
    return codes, {"digests": [sha256(code.encode()).hexdigest() for code in codes]}


@pytest.mark.asyncio
async def test_anonymous_collection_lifecycle(
    client, uow, authenticated_psychologist, authenticated_user
):
    psych = {"Authorization": f"Bearer {authenticated_psychologist['access_token']}"}
    admin = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    eid = await create_group(client, psych)
    path = "/testing/group-studies/" + eid + "/climate"
    codes, body = pass_codes(6)
    assert (
        await client.post(path + "/passes", headers=admin, json=body)
    ).status_code == 403
    for _ in range(2):
        issued = await client.post(path + "/passes", headers=psych, json=body)
        assert issued.status_code == 200, issued.text
        assert issued.json()["received"] is None
        assert not any(code in issued.text for code in codes)
    assert (await client.get(path, headers=admin)).status_code == 403

    form = await client.post("/group-wellbeing/form", json={"code": codes[0]})
    assert form.status_code == 200 and form.headers["Cache-Control"] == "no-store"
    assert set(form.json()) == {"title", "questions"}
    answers = {q["id"]: 0 for q in form.json()["questions"]}
    assert len(answers) == 6
    wrong = await client.post(
        "/group-wellbeing/submit", json={"code": codes[0], "answers": {}}
    )
    assert wrong.status_code == 422
    for code in codes[:5]:
        submitted = await client.post(
            "/group-wellbeing/submit", json={"code": code, "answers": answers}
        )
        assert submitted.json() == {"submitted": True}
    assert (
        await client.post(
            "/group-wellbeing/submit", json={"code": codes[0], "answers": answers}
        )
    ).json() == {"submitted": True}
    running = (await client.get(path, headers=psych)).json()
    assert running["questions"] == [] and running["received"] is None
    assert (
        await client.patch(
            "/events/" + eid, headers=psych, json={"activity_type": "other"}
        )
    ).status_code == 409
    finished = await client.post(path + "/close", headers=psych)
    assert finished.status_code == 200, finished.text
    final = finished.json()
    assert final["received"] == 5
    assert all(q["options"][0]["count"] == 5 for q in final["questions"])
    assert await uow.session.get(ClimateCollection, UUID(eid)) is not None
    assert (
        await client.get("/testing/group-studies/" + eid, headers=psych)
    ).json() == []
    assert (
        await client.post(
            "/group-wellbeing/submit", json={"code": codes[-1], "answers": answers}
        )
    ).status_code == 409
    assert (await client.post(path + "/close", headers=psych)).json() == final


@pytest.mark.asyncio
async def test_small_group_and_disable_keep_previously_issued_links(
    client, authenticated_psychologist, monkeypatch
):
    psych = {"Authorization": f"Bearer {authenticated_psychologist['access_token']}"}
    eid = await create_group(client, psych)
    path = "/testing/group-studies/" + eid + "/climate"
    codes, body = pass_codes(2)
    assert (
        await client.post(path + "/passes", headers=psych, json=body)
    ).status_code == 200
    monkeypatch.setattr(get_config(), "climate_collection_enabled", False)
    assert (
        await client.post(path + "/passes", headers=psych, json=pass_codes(1)[1])
    ).status_code == 409
    form = (await client.post("/group-wellbeing/form", json={"code": codes[0]})).json()
    complete = await client.post(
        "/group-wellbeing/submit",
        json={"code": codes[0], "answers": {q["id"]: 0 for q in form["questions"]}},
    )
    assert complete.status_code == 200
    data = (await client.post(path + "/close", headers=psych)).json()
    assert (
        data["received"] == 1 and data["questions"] == [] and data["status"] == "closed"
    )
    assert (await client.get(path, headers=psych)).json() == data
