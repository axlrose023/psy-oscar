import base64
from datetime import date, timedelta
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import pytest


@pytest.fixture
async def care_person(uow):
    from app.api.modules.users.enums import UserRole
    from app.api.modules.users.models import User

    person = User(
        username="care-" + uuid4().hex,
        password="unused",
        role=UserRole.respondent,
        last_name="Навчальний",
        first_name="Респондент",
    )
    await uow.users.create(person)
    await uow.commit()
    return person


def headers(token):
    return {"Authorization": "Bearer " + token["access_token"]}


@pytest.mark.asyncio
async def test_private_consultation_plan_return_and_documents(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    psychologist_user,
    care_person,
):
    admin = headers(authenticated_user)
    psych = headers(authenticated_psychologist)
    visitor = headers(authenticated_respondent)
    person = str(care_person.id)
    base = f"/care/people/{person}"
    assign = await client.post(
        "/assignments",
        headers=admin,
        json={
            "respondent_id": person,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["pss"],
            "start_date": "2020-01-01",
        },
    )
    assert assign.status_code in (200, 201), assign.text
    dossier = f"/testing/respondents/{person}/dossier"
    assert (await client.get(dossier, headers=psych)).json()["can_view_care"]
    assert not (await client.get(dossier, headers=admin)).json()["can_view_care"]
    day = date.today().isoformat()
    payload = {"request_id": str(uuid4()), "date": day}
    r = await client.post(base + "/visits", headers=psych, json=payload)
    assert r.status_code == 200, r.text
    key = r.json()["event_id"]
    url = "/care/visits/" + key
    assert (await client.post(base + "/visits", headers=psych, json=payload)).json()[
        "event_id"
    ] == key
    assert (await client.get(url, headers=visitor)).status_code == 403
    v = (await client.get(url, headers=psych)).json()
    assert not v["plan"] and v["revision"] == 1
    notes = {
        **v["notes"],
        "conclusion": "Приватний висновок",
        "intervention": "Консультація",
        "homework": "Дихальні вправи",
    }
    assert (
        await client.put(
            url,
            headers=psych,
            json={
                "revision": 1,
                "notes": {**notes, "basis": "self", "basis_detail": "Приклад"},
            },
        )
    ).status_code == 403
    data = {"revision": 1, "notes": notes, "complete": True}
    done = await client.put(url, headers=psych, json=data)
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "completed" and done.json()["occurred"] == day
    assert (await client.put(url, headers=psych, json=data)).json()["revision"] == 2
    calendar = await client.get(
        "/events", headers=psych, params={"respondent_id": person}
    )
    assert calendar.status_code == 200
    entry = next(item for item in calendar.json()["items"] if item["id"] == key)
    assert entry["respondent_name"] == "Навчальний Респондент"
    assert (await client.get("/events/" + key, headers=psych)).json()[
        "respondent_name"
    ] == entry["respondent_name"]
    assert (await client.get("/events/" + key, headers=admin)).json()[
        "respondent_name"
    ] is None
    assert "Приватний" not in (await client.get("/events/" + key, headers=admin)).text
    assert "Приватний" not in calendar.text
    assert (
        "Приватний"
        not in (await client.get("/events/" + key + "/history", headers=admin)).text
    )
    assert (await client.get(url, headers=psych)).json()["plan"] is None
    p = {
        "request": "Демо-запит",
        "goals": "Покращити самопочуття",
        "indicators": "Записи у щоденнику",
        "consent": "given",
        "consent_date": day,
    }
    plan = await client.put(
        url + "/plan", headers=psych, json={"notes": p, "revision": 0}
    )
    assert plan.status_code == 200, plan.text
    nxt = {
        "date": (date.today() + timedelta(days=1)).isoformat(),
        "request_id": str(uuid4()),
        "previous_id": key,
    }
    future = await client.post(base + "/visits", headers=psych, json=nxt)
    assert future.status_code == 200, future.text
    b = (
        await client.get("/care/visits/" + future.json()["event_id"], headers=psych)
    ).json()
    assert (
        b["plan"]["id"] == plan.json()["id"]
        and b["previous_summary"]["homework"] == notes["homework"]
    )
    assert (await client.post(base + "/visits", headers=psych, json=nxt)).json()[
        "event_id"
    ] == b["event_id"]
    assert (await client.get(base, headers=psych)).json()["active_plan_event"]
    for form in ("VIII", "IX", "X", "XI"):
        doc = await client.get(url + "/documents/" + form, headers=psych)
        assert doc.status_code == 200, doc.text
        with ZipFile(BytesIO(base64.b64decode(doc.json()["data"]))) as z:
            xml = z.read("word/document.xml").decode()
            assert "{{" not in xml and "}}" not in xml
    closed = await client.put(
        url + "/plan",
        headers=psych,
        json={
            "revision": 1,
            "notes": {**p, "outcome": "Досягнуто мети", "state": "completed"},
        },
    )
    assert closed.status_code == 200, closed.text
    assert (await client.get("/care/visits/" + b["event_id"], headers=psych)).json()[
        "plan"
    ]["notes"]["state"] == "completed"
    assert (
        await client.patch(
            "/assignments/" + assign.json()["id"],
            headers=admin,
            json={"scopes": ["ppv"]},
        )
    ).status_code == 200
    assert not (await client.get(dossier, headers=psych)).json()["can_view_care"]
    assert (await client.get("/events/" + key, headers=psych)).json()[
        "respondent_name"
    ] is None
    for path in (base, url, url + "/documents/IX"):
        assert (await client.get(path, headers=psych)).status_code == 403


@pytest.mark.asyncio
async def test_registration_needs_named_clerk_and_preserves_signed_copy(
    client,
    authenticated_user,
    authenticated_psychologist,
    psychologist_user,
    care_person,
    monkeypatch,
):
    from types import SimpleNamespace

    from app.api.modules.care import routes

    admin = headers(authenticated_user)
    psych = headers(authenticated_psychologist)
    person = str(care_person.id)
    day = date.today().isoformat()
    a = await client.post(
        "/assignments",
        headers=admin,
        json={
            "respondent_id": person,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["pss"],
            "start_date": "2020-01-01",
        },
    )
    assert a.status_code == 201, a.text
    v = (
        await client.post(
            f"/care/people/{person}/visits",
            headers=psych,
            json={"request_id": str(uuid4()), "date": day},
        )
    ).json()
    url = "/care/visits/" + v["event_id"]
    notes = {
        **v["notes"],
        "conclusion": "Висновок 1",
        "observation": "Приватна нотатка",
    }
    assert (
        await client.put(
            url, headers=psych, json={"revision": 1, "notes": notes, "complete": True}
        )
    ).status_code == 200
    data = {
        "revision": 2,
        "recipient": "Демо",
        "registered_on": day,
        "number": "Демо " + str(uuid4()),
        "request_id": str(uuid4()),
        "scan": base64.b64encode(b"%PDF-1.4\nDEMO\n%%EOF").decode(),
    }
    reg = url + "/certificates"
    assert (await client.post(reg, headers=psych, json=data)).status_code == 403
    monkeypatch.setattr(
        routes,
        "get_config",
        lambda: SimpleNamespace(
            care_registrars={psychologist_user.id},
            care_writes_enabled=True,
            care_leaders=set(),
        ),
    )
    r = await client.post(reg, headers=psych, json=data)
    assert r.status_code == 200, r.text
    assert (await client.post(reg, headers=psych, json=data)).json()["id"] == r.json()[
        "id"
    ]
    assert (
        await client.put(
            url,
            headers=psych,
            json={
                "revision": 2,
                "notes": {**notes, "conclusion": "Висновок 2"},
                "correction": "Уточнення",
            },
        )
    ).status_code == 200
    binary = (
        await client.get(reg + "/" + r.json()["id"] + "/document", headers=psych)
    ).json()
    with ZipFile(BytesIO(base64.b64decode(binary["data"]))) as z:
        xml = z.read("word/document.xml").decode()
        assert (
            "Висновок 1" in xml
            and "Висновок 2" not in xml
            and "Приватна нотатка" not in xml
        )
    assert (
        await client.get(reg + "/" + r.json()["id"] + "/scan", headers=psych)
    ).json()["data"] == data["scan"]


@pytest.mark.asyncio
async def test_separate_clerk_sees_registration_only(
    client,
    authenticated_user,
    authenticated_psychologist,
    psychologist_user,
    care_person,
    user,
    monkeypatch,
):
    from types import SimpleNamespace

    from app.api.modules.care import access, routes

    config = SimpleNamespace(
        care_registrars={psychologist_user.id},
        care_leaders={user.id},
        care_writes_enabled=True,
    )
    monkeypatch.setattr(routes, "get_config", lambda: config)
    monkeypatch.setattr(access, "get_config", lambda: config)
    admin = headers(authenticated_user)
    clerk = headers(authenticated_psychologist)
    event = await client.post(
        "/events",
        headers=admin,
        json={
            "activity_type": "aid",
            "date": date.today().isoformat(),
            "respondent_id": str(care_person.id),
            "psychologist_ids": [str(user.id), str(psychologist_user.id)],
        },
    )
    assert event.status_code == 201, event.text
    url = "/care/visits/" + event.json()["id"]
    r = await client.put(
        url,
        headers=admin,
        json={
            "revision": 0,
            "notes": {"conclusion": "Висновок", "observation": "Приватна нотатка"},
            "complete": True,
        },
    )
    assert r.status_code == 200, r.text
    assert (await client.get(url, headers=clerk)).status_code == 403
    packet = await client.get(url + "/registration", headers=clerk)
    assert (
        packet.status_code == 200
        and "notes" not in packet.json()
        and "Приватна" not in packet.text
    )
    config.care_writes_enabled = False
    assert (
        await client.put(
            url, headers=admin, json={"revision": 1, "notes": {}, "complete": False}
        )
    ).status_code == 409
    assert (await client.get(url, headers=admin)).status_code == 200
    config.care_leaders = set()
    assert (await client.get(url, headers=admin)).status_code == 403
