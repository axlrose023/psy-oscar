import base64
import time
from datetime import date, timedelta
from io import BytesIO
from uuid import UUID, uuid4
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


async def test_named_registrar_and_field_limited_transfer(
    client,
    uow,
    assignment_head,
    authenticated_psychologist,
    psychologist_user,
    care_person,
    monkeypatch,
):
    from sqlalchemy import select

    from app.api.common.dates import kyiv_day
    from app.api.modules.events.models import EventAssignee
    from app.api.modules.users.enums import UserRole
    from app.settings import get_config
    from tests.fixtures.users.admin import _create_user

    day = kyiv_day().isoformat()
    person = str(care_person.id)
    owner = headers(authenticated_psychologist)
    recipient = await _create_user(
        uow, "care-successor", "only-for-test", UserRole.psychologist
    )
    substitute = headers(
        (
            await client.post(
                "/auth/login",
                json={"username": recipient.username, "password": "only-for-test"},
            )
        ).json()
    )
    monkeypatch.setattr(get_config(), "care_registrars", {recipient.id})
    assigned = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": person,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["pss"],
            "start_date": day,
        },
    )
    assert assigned.status_code == 201
    options = (
        await client.get(f"/reports/people/{person}/options", headers=owner)
    ).json()
    assert (
        options["can_view_summary"]
        and not options["can_view_testing_report"]
        and "tests" not in options["sections"]
    )
    v = (
        await client.post(
            f"/care/people/{person}/visits",
            headers=owner,
            json={"request_id": str(uuid4()), "date": day},
        )
    ).json()
    visit_url = "/care/visits/" + v["event_id"]
    notes = {
        "request": "Навчальна зустріч",
        "goals": "Мета",
        "indicators": "Ознаки",
        "consent": "given",
        "consent_date": day,
        "formulation": "Авторська формуляція",
        "diagnostics_status": "not_performed",
    }
    plan = (
        await client.put(
            visit_url + "/plan", headers=owner, json={"revision": 0, "notes": notes}
        )
    ).json()
    root = "/care/plans/" + plan["id"]
    completed = await client.put(
        visit_url,
        headers=owner,
        json={
            "revision": v["revision"],
            "complete": True,
            "notes": {
                "observation": "Конфіденційний опис",
                "conclusion": "Погоджений підсумок",
            },
        },
    )
    assert completed.status_code == 200
    revision = completed.json()["revision"]
    schedule = (await client.get(root, headers=owner)).json()["schedule"]
    assert [row["event_id"] for row in schedule if row["can_open_visit"]] == [
        v["event_id"]
    ]
    request = {"registrar_id": str(recipient.id), "revision": revision}
    for _ in range(2):
        assert (
            await client.post(visit_url + "/registration", headers=owner, json=request)
        ).status_code == 200
    pending = (
        await client.get("/care/registrations/pending", headers=substitute)
    ).json()
    assert [r["event_id"] for r in pending] == [v["event_id"]]
    assert not await uow.session.scalar(
        select(EventAssignee.event_id).where(EventAssignee.user_id == recipient.id)
    )
    assert (await client.get(visit_url, headers=substitute)).status_code == 403
    copy = {
        "request_id": str(uuid4()),
        "revision": revision,
        "recipient": "Навчальна установа",
        "number": "Г-1",
        "registered_on": day,
        "scan": base64.b64encode(b"%PDF-1.4\nDemo\n%%EOF").decode(),
    }
    issued = await client.post(
        visit_url + "/certificates", headers=substitute, json=copy
    )
    assert issued.status_code == 200, issued.text
    cert_url = visit_url + "/certificates/" + issued.json()["id"]
    originals = [
        (await client.get(cert_url + "/" + kind, headers=substitute)).json()["data"]
        for kind in ("document", "scan")
    ]
    assert (
        await client.get("/care/registrations/pending", headers=substitute)
    ).json() == []
    hand = {
        "revision": plan["revision"],
        "recipient_id": str(recipient.id),
        "request_id": str(uuid4()),
        "contacts": [
            {"event_id": v["event_id"], "revision": revision, "fields": ["conclusion"]}
        ],
    }
    packet = await client.post(root + "/handover", headers=owner, json=hand)
    assert packet.status_code == 200, packet.text
    assert (
        await client.post(root + "/handover", headers=owner, json=hand)
    ).json() == packet.json()
    management = "/assignments/mandates/plans/" + plan["id"]
    context = (await client.get(management, headers=assignment_head)).json()
    assert {
        row["handover_status"]
        for row in context["transfer_options"]
        if row["id"] == str(recipient.id)
    } == {"ready"}
    assert not {"schedule", "notes"}.intersection(context)
    assert "Конфіденційний опис" not in str(context)
    cmd = {
        "recipient_id": str(recipient.id),
        "request_id": str(uuid4()),
        "expected_revision": packet.json()["revision"],
        "start_date": day,
        "end_date": day,
        "basis": "Навчальна передача",
    }
    for flag in ("care_writes_enabled", "assignment_writes_enabled"):
        with monkeypatch.context() as disabled:
            disabled.setattr(get_config(), flag, False)
            disabled_context = await client.get(management, headers=assignment_head)
            assert not disabled_context.json().get("transfer_options")
            refused = await client.post(management, headers=assignment_head, json=cmd)
            assert refused.status_code == 409
    response = await client.post(
        management, headers=assignment_head, json=cmd
    )
    assert response.status_code == 200, response.text
    repeat = (
        await client.post(management, headers=assignment_head, json=cmd)
    ).json()
    assert repeat["id"] == response.json()["id"] and repeat["applied_at"]
    material = await client.get(root + "/documents/VIII", headers=substitute)
    assert material.status_code == 200, material.text
    with ZipFile(BytesIO(base64.b64decode(material.json()["data"]))) as z:
        xml = z.read("word/document.xml").decode()
        assert "Погоджений підсумок" in xml and "Конфіденційний опис" not in xml
        assert "Авторська формуляція" in xml and "Не проводилась" in xml
        assert (
            recipient.username in xml
            or recipient.last_name
            and recipient.last_name in xml
        )
    record = (await client.get(root, headers=substitute)).json()["schedule"]
    assert len(record) == 1 and record[0]["released"] and "observation" not in record[0]
    assert not record[0]["can_open_visit"]
    assert (await client.get(visit_url, headers=substitute)).status_code == 403
    assert (await client.get(visit_url + "/changes", headers=substitute)).status_code == 403
    assert (
        await client.put(
            visit_url,
            headers=substitute,
            json={
                "revision": revision,
                "notes": {"observation": "Неприпустиме редагування"},
            },
        )
    ).status_code == 403
    update = await client.put(
        root,
        headers=substitute,
        json={
            "revision": cmd["expected_revision"] + 1,
            "notes": {**notes, "goals": "Погоджена наступна ціль"},
        },
    )
    assert update.status_code == 200, update.text
    assert (await client.get(root, headers=substitute)).json()["notes"]["goals"] == (
        "Погоджена наступна ціль"
    )
    with monkeypatch.context() as centre:
        centre.setattr(get_config(), "care_leaders", get_config().care_leaders | {recipient.id})
        centre_row = (await client.get(root, headers=substitute)).json()["schedule"][0]
        assert not centre_row["released"] and not centre_row["can_open_visit"]
        assert (await client.get(visit_url, headers=substitute)).status_code == 403
    assert not (
        await client.get(f"/reports/people/{person}/options", headers=substitute)
    ).json()["can_view_summary"]
    # Repeat the download beyond ZIP's two-second timestamp resolution.
    later = time.time() + 10
    monkeypatch.setattr(time, "time", lambda: later)
    assert originals == [
        (await client.get(cert_url + "/" + kind, headers=substitute)).json()["data"]
        for kind in ("document", "scan")
    ]


@pytest.mark.asyncio
async def test_private_consultation_plan_return_and_documents(
    assignment_head,
    client,
    uow,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    psychologist_user,
    care_person,
):
    from app.api.modules.events.models import Event

    admin = headers(authenticated_user)
    psych = headers(authenticated_psychologist)
    visitor = headers(authenticated_respondent)
    person = str(care_person.id)
    base = f"/care/people/{person}"
    assign = await client.post(
        "/assignments",
        headers=assignment_head,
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
    name_filter = {"respondent_id": person, "search": entry["respondent_name"]}
    matches = (await client.get("/events", headers=psych, params=name_filter)).json()
    assert key in {item["id"] for item in matches["items"]}
    assert matches["status_counts"][entry["status"]] >= 1
    hidden = (await client.get("/events", headers=admin, params=name_filter)).json()
    assert hidden["total"] == 0 and not any(hidden["status_counts"].values())
    assert (await client.get("/events/" + key, headers=psych)).json()[
        "respondent_name"
    ] == entry["respondent_name"]
    assert (await client.get("/events/" + key, headers=admin)).json()[
        "respondent_name"
    ] is None
    # Older events can carry the name recorded at the time of the visit.
    event = await uow.session.get(Event, UUID(key))
    event.respondent_name = "Історичне прізвище"
    await uow.commit()
    name_filter = {"respondent_id": person, "search": event.respondent_name}
    historic = (await client.get("/events", headers=psych, params=name_filter)).json()
    assert historic["total"] == 1 and historic["items"][0]["id"] == key
    hidden = (await client.get("/events", headers=admin, params=name_filter)).json()
    assert hidden["total"] == 0 and not any(hidden["status_counts"].values())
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
    history = (await client.get(base, headers=psych)).json()
    assert history["active_plan_event"]
    assert history["active_plan_id"] == plan.json()["id"]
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
    direct = "/care/plans/" + plan.json()["id"]
    assert (await client.get(direct, headers=psych)).json()["notes"][
        "outcome"
    ] == "Досягнуто мети"
    assert (await client.get(direct, headers=admin)).status_code == 403
    appointment = {
        "request_id": str(uuid4()),
        "date": (date.today() + timedelta(days=5)).isoformat(),
        "plan_id": plan.json()["id"],
    }
    assert (
        await client.post(base + "/visits", headers=psych, json=appointment)
    ).status_code == 422
    appointment["control_reason"] = "Домовлений контроль"
    control = await client.post(base + "/visits", headers=psych, json=appointment)
    assert control.is_success, control.text
    assert control.json()["control_reason"] == appointment["control_reason"]
    assert (
        await client.post(base + "/visits", headers=psych, json=appointment)
    ).json()["event_id"] == control.json()["event_id"]
    assert (await client.get(direct, headers=psych)).json()["notes"][
        "state"
    ] == "completed"
    assert (
        await client.patch(
            "/assignments/" + assign.json()["id"],
            headers=assignment_head,
            json={"scopes": ["ppv"]},
        )
    ).status_code == 200
    assert not (await client.get(dossier, headers=psych)).json()["can_view_care"]
    hidden = (await client.get("/events", headers=psych, params=name_filter)).json()
    assert hidden["total"] == 0 and not any(hidden["status_counts"].values())
    assert (await client.get("/events/" + key, headers=psych)).json()[
        "respondent_name"
    ] is None
    for path in (base, url, url + "/documents/IX"):
        assert (await client.get(path, headers=psych)).status_code == 403


@pytest.mark.asyncio
async def test_registration_needs_named_clerk_and_preserves_signed_copy(
    assignment_head,
    client,
    authenticated_psychologist,
    psychologist_user,
    care_person,
    monkeypatch,
):
    from types import SimpleNamespace

    from app.api.modules.care import routes

    psych = headers(authenticated_psychologist)
    person = str(care_person.id)
    day = date.today().isoformat()
    a = await client.post(
        "/assignments",
        headers=assignment_head,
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
    assert (await client.get(url, headers=psych)).json()["can_register"] is False
    assert (await client.get(url + "/registration", headers=psych)).status_code == 403
    assert (await client.post(reg, headers=psych, json=data)).status_code == 403
    sent = await client.post(
        url + "/registration",
        headers=psych,
        json={"revision": 2, "registrar_id": str(psychologist_user.id)},
    )
    assert sent.status_code == 200, sent.text
    assert (await client.get(url, headers=psych)).json()["can_register"] is True
    r = await client.post(reg, headers=psych, json=data)
    assert r.status_code == 200, r.text
    assert (
        await client.post(reg, headers=psych, json={**data, "request_id": str(uuid4())})
    ).status_code == 409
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
    assert (await client.get(url, headers=psych)).json()["registration_sent"] is None
    assert (await client.get(url + "/registration?revision=2", headers=psych)).status_code == 409
    assert (await client.post(reg, headers=psych, json=data)).json()["id"] == r.json()["id"]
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
    uow,
    authenticated_user,
    authenticated_psychologist,
    psychologist_user,
    care_person,
    user,
    monkeypatch,
):
    from types import SimpleNamespace

    from sqlalchemy import update

    from app.api.modules.care import access, routes
    from app.api.modules.events.enums import EventStatus
    from app.api.modules.events.models import Event

    config = SimpleNamespace(
        care_registrars={psychologist_user.id},
        care_leaders={user.id},
        care_writes_enabled=True,
    )
    monkeypatch.setattr(routes, "get_config", lambda: config)
    monkeypatch.setattr(access, "get_config", lambda: config)
    admin = headers(authenticated_user)
    clerk = headers(authenticated_psychologist)
    event_fields = {
        "activity_type": "aid",
        "date": date.today().isoformat(),
        "respondent_id": str(care_person.id),
        "psychologist_ids": [str(user.id), str(psychologist_user.id)],
    }
    shortcut_at_create = await client.post(
        "/events", headers=admin, json={**event_fields, "status": "completed"}
    )
    assert shortcut_at_create.status_code == 409
    event = await client.post("/events", headers=admin, json=event_fields)
    assert event.status_code == 201, event.text
    url = "/care/visits/" + event.json()["id"]
    shortcut = await client.post(f"/events/{event.json()['id']}/complete", headers=admin, json={})
    assert shortcut.status_code == 409, shortcut.text
    assert (await client.get(url, headers=admin)).json()["revision"] == 0
    # Seed the legacy combination the old calendar command could leave behind.
    await uow.session.execute(
        update(Event).where(Event.id == UUID(event.json()["id"]))
        .values(status=EventStatus.COMPLETED)
    )
    await uow.commit()
    historical = (await client.get(url, headers=admin)).json()
    assert historical["status"] == "completed" and historical["occurred"] is None
    correction = {
        "revision": 0,
        "notes": {"conclusion": "Висновок", "observation": "Приватна нотатка"},
        "correction": "Підтверджено проведену зустріч",
    }
    assert (await client.put(url, headers=admin, json=correction)).status_code == 422
    r = await client.put(
        url,
        headers=admin,
        json={**correction, "complete": True},
    )
    assert r.status_code == 200, r.text
    assert r.json()["occurred"] == event_fields["date"]
    assert (await client.get(url, headers=clerk)).status_code == 403
    invalid = await client.put(
        url, headers=admin, json={"revision": 1, "notes": {}, "correction": "Уточнення"}
    )
    assert invalid.status_code == 422, invalid.text
    assert (await client.get(url, headers=admin)).json()["notes"]["conclusion"] == "Висновок"
    assert (await client.get(url + "/registration", headers=clerk)).status_code == 403
    sent = await client.post(
        url + "/registration",
        headers=admin,
        json={"revision": 1, "registrar_id": str(psychologist_user.id)},
    )
    assert sent.status_code == 200, sent.text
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


@pytest.mark.asyncio
async def test_person_timeline_and_referral_preserve_context(
    client,
    assignment_head,
    authenticated_psychologist,
    authenticated_user,
    psychologist_user,
    care_person,
):
    from app.api.common.dates import kyiv_day

    person = str(care_person.id)
    psych = headers(authenticated_psychologist)
    admin = headers(authenticated_user)
    day = kyiv_day().isoformat()
    created = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": person,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["pss"],
            "start_date": "2020-01-01",
        },
    )
    assert created.is_success, created.text
    work = f"/testing/respondents/{person}"
    start = f"/care/people/{person}/visits"
    visits = []
    for hour in ("16", "09"):
        v = await client.post(
            start,
            headers=psych,
            json={
                "request_id": str(uuid4()),
                "date": day,
                "start_time": hour + ":00",
                "end_time": hour + ":30",
            },
        )
        assert v.is_success, v.text
        visits.append(v.json()["event_id"])
    first = await client.get(work + "/work", headers=psych, params={"limit": 1})
    assert first.is_success, first.text
    page = first.json()
    assert page["items"][0]["id"] == visits[1]
    second = await client.get(
        work + "/work", headers=psych, params={"limit": 1, "cursor": page["next"]}
    )
    assert (
        second.json()["items"][0]["id"] == visits[0] and second.json()["next"] is None
    )
    unrelated = await client.get(work + "/history", headers=admin)
    assert unrelated.is_success and unrelated.json()["items"] == []
    visit = "/care/visits/" + visits[1]
    notes = {
        "conclusion": "Проведено навчальний прийом",
        "outgoing_referral": {
            "kind": "other",
            "issued_on": day,
            "recipient": "Навчальна служба",
            "reason": "Узгоджено консультацію",
        },
    }
    payload = {"notes": notes, "revision": 1, "complete": True}
    saved = await client.put(visit, headers=psych, json=payload)
    assert saved.is_success, saved.text
    record = saved.json()
    assert record["notes"]["outgoing_referral"]["id"]
    again = await client.put(visit, headers=psych, json=payload)
    assert again.is_success and again.json()["revision"] == record["revision"]
    corrected = await client.put(
        visit,
        headers=psych,
        json={
            "revision": record["revision"],
            "notes": {"conclusion": "Уточнено підсумок"},
            "correction": "Уточнено автором",
        },
    )
    assert corrected.is_success, corrected.text
    assert (
        corrected.json()["notes"]["outgoing_referral"]
        == record["notes"]["outgoing_referral"]
    )
    history = await client.get(
        work + "/history", headers=psych, params={"direction": "pss", "kind": "visit"}
    )
    assert [r["id"] for r in history.json()["items"]] == visits
    assert [
        r["id"]
        for r in (await client.get(work + "/work", headers=psych)).json()["items"]
    ] == visits[:1]
