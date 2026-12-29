import base64
from datetime import date
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4
from zipfile import ZipFile

import pytest

from app.api.modules.adaptation.routes import shift
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User


def test_calendar_month_ends():
    assert shift(date(2024, 1, 31), 3) == date(2024, 4, 30)
    assert shift(date(2024, 2, 29), 12) == date(2025, 2, 28)


@pytest.mark.asyncio
async def test_period_calendar_revisions_and_frozen_document(
    assignment_head,
    client,
    uow,
    user,
    psychologist_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    from app.api.modules.adaptation import routes
    from app.api.modules.care import routes as care

    cfg = SimpleNamespace(
        care_leaders={user.id},
        adaptation_writes_enabled=True,
        adaptation_calendar_confirmed=True,
        care_registrars={psychologist_user.id},
    )
    from app.api.modules.care import access

    monkeypatch.setattr(care, "get_config", lambda: cfg)
    monkeypatch.setattr(access, "get_config", lambda: cfg)
    monkeypatch.setattr(routes, "get_config", lambda: cfg)
    head = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    psych = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    person = User(
        username="adapt-" + uuid4().hex, password="unused", role=UserRole.respondent
    )
    await uow.users.create(person)
    await uow.commit()
    rid = str(person.id)
    per = str(uuid4())
    base = "/adaptation/people/" + rid
    a = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": rid,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["pss"],
            "start_date": "2020-01-01",
        },
    )
    assert a.status_code == 201
    payload = {"revision": 0, "first_contract": True}
    assert (
        await client.put(base + "/periods/" + per, headers=psych, json=payload)
    ).status_code == 403
    r = await client.put(base + "/periods/" + per, headers=head, json=payload)
    assert r.status_code == 200, r.text
    one, two = r.json()["stages"]
    assert one["status"] == "unknown"
    standalone = await client.get("/adaptation/periods/" + per, headers=psych)
    assert standalone.json()["person"] == person.username
    assert (
        await client.put(base + "/periods/" + per, headers=head, json=payload)
    ).json()["revision"] == 1
    edit = {"revision": 1, "enrolled": "2024-01-31", "basis": "Запис про зарахування"}
    r = await client.put(base + "/periods/" + per, headers=psych, json=edit)
    assert r.status_code == 200, r.text
    assert (
        r.json()["stages"][0]["ends"] == "2024-04-30"
        and r.json()["stages"][1]["starts"] == "2024-11-30"
    )
    assert "notes" not in r.json()["stages"][0]
    stage = "/adaptation/" + per + "/stages/" + one["id"]
    meet = {"request_id": str(uuid4()), "date": "2024-02-07"}
    r = await client.post(stage + "/meetings", headers=psych, json=meet)
    assert r.status_code == 200, r.text
    event = r.json()["event_id"]
    query = {"activity_types": ["adaptation"], "search": person.username}
    calendar = (await client.get("/events", headers=psych, params=query)).json()
    assert calendar["total"] == calendar["status_counts"]["planned"] == 1
    assert calendar["items"][0]["respondent_name"] == person.username
    assert (await client.post(stage + "/meetings", headers=psych, json=meet)).json()[
        "event_id"
    ] == event
    assert (await client.get("/adaptation/meetings/" + event, headers=psych)).json()[
        "stage_id"
    ] == one["id"]
    notes = {
        "first_day": "2024-02-07",
        "last_day": "2024-02-07",
        "verdict": "задовільно",
        "diagnostics": "Синтетичний підсумок",
    }
    r = await client.put(
        stage, headers=psych, json={"revision": 0, "finish": True, "notes": notes}
    )
    assert r.status_code == 200, r.text
    r = await client.put(
        base + "/periods/" + per,
        headers=psych,
        json={**edit, "enrolled": "2024-02-29", "revision": 2},
    )
    assert r.status_code == 200, r.text
    assert (
        r.json()["stages"][0]["ends"] == "2024-04-30"
        and r.json()["stages"][1]["ends"] == "2025-02-28"
    )
    private = await client.get(stage + "/notes", headers=psych)
    assert private.json()["notes"]["diagnostics"] == notes["diagnostics"]
    # A corrected contract can change the schedule. Completed work stays in the card.
    correction = {
        **edit,
        "revision": r.json()["revision"],
        "enrolled": "2024-02-29",
        "first_contract": False,
    }
    period_url = base + "/periods/" + per
    corrected = await client.put(period_url, headers=psych, json=correction)
    assert corrected.status_code == 200
    history = await client.get(
        f"/testing/respondents/{rid}/history", headers=psych, params={"kind": "stage"}
    )
    assert [row["id"] for row in history.json()["items"]] == [one["id"]]
    correction.update(revision=corrected.json()["revision"], first_contract=True)
    too_early = await client.put(
        period_url, headers=psych, json={**correction, "closed": True}
    )
    assert too_early.status_code == 409
    assert (
        await client.put(period_url, headers=psych, json=correction)
    ).status_code == 200
    cfg.adaptation_calendar_confirmed = False
    provisional = (
        await client.get(
            "/adaptation/queue", headers=psych, params={"view": "provisional"}
        )
    ).json()
    assert any(row["id"] == two["id"] for row in provisional["items"])
    overview = "/adaptation/queue?overview=only"
    assert (await client.get(overview, headers=psych)).json() == {"overdue_total": 0}
    assert (
        routes.status(date(2020, 1, 1), date(2020, 1, 2), None, standard=False)
        == "overdue"
    )
    cfg.adaptation_calendar_confirmed = True
    begins, ends = date(2024, 11, 30), date(2025, 1, 31)
    for when, expected in [
        (date(2024, 11, 29), "future"),
        (begins, "due"),
        (ends, "due"),
        (date(2025, 2, 1), "overdue"),
    ]:
        assert routes.status(begins, ends, None, today=when) == expected
    q = (
        await client.get("/adaptation/queue", headers=psych, params={"view": "overdue"})
    ).json()
    assert any(row["id"] == two["id"] for row in q["items"])
    assert set(q) == {"items", "more"}
    assert (await client.get(overview, headers=psych)).json() == {"overdue_total": 1}
    f = await client.post(
        stage + "/scans",
        headers=psych,
        json={
            "request_id": str(uuid4()),
            "revision": 1,
            "recipient": "Демо",
            "registrar_id": str(psychologist_user.id),
            "scan": base64.b64encode(b"%PDF-1.4\nDEMO\n%%EOF").decode(),
        },
    )
    assert f.status_code == 200, f.text
    scanid = f.json()["id"]
    listing = (await client.get(base, headers=psych)).json()["items"][0]
    assert listing["stages"][0]["pending_scans"][0]["id"] == scanid
    assert (
        await client.get("/adaptation/registrations/pending", headers=psych)
    ).json()[0]["id"] == scanid
    doc = {
        "scan_id": scanid,
        "revision": 1,
        "number": str(uuid4()),
        "request_id": str(uuid4()),
        "issued": date.today().isoformat(),
        "recipient": "Демо",
    }
    assert (
        await client.post(stage + "/issue", headers=head, json=doc)
    ).status_code == 403
    issued = await client.post(stage + "/issue", headers=psych, json=doc)
    assert issued.status_code == 200, issued.text
    assert (
        await client.post(stage + "/issue", headers=psych, json=doc)
    ).json() == issued.json()
    for path in ["/forms/XII", "/forms/XIII", "/issued/" + issued.json()["id"]]:
        f = await client.get(stage + path, headers=psych)
        assert f.status_code == 200, f.text
        with ZipFile(BytesIO(base64.b64decode(f.json()["data"]))) as z:
            xml = z.read("word/document.xml").decode()
            assert "{{" not in xml and "Синтетичний підсумок" in xml
    original = f.json()["data"]
    listing = (await client.get(base, headers=psych)).json()["items"][0]
    second = "/adaptation/" + per + "/stages/" + two["id"]
    booking = (
        await client.post(
            second + "/meetings",
            headers=psych,
            json={"request_id": str(uuid4()), "date": "2025-02-20"},
        )
    ).json()
    moved = await client.patch(
        "/events/" + booking["event_id"], headers=psych, json={"date": "2025-03-01"}
    )
    assert moved.status_code == 200, moved.text
    refreshed = (await client.get(base, headers=psych)).json()["items"][0]["stages"][1]
    assert (
        refreshed["ends"] == "2025-02-28"
        and refreshed["meetings"][0]["date"] == "2025-03-01"
    )
    method = await client.post(
        "/testing/methodics",
        headers=head,
        json={"name": "Демонстраційна методика адаптації", "category": "custom"},
    )
    assert method.status_code == 201, method.text
    result = await client.post(
        "/testing/results",
        headers=psych,
        json={
            "respondent_id": rid,
            "event_id": booking["event_id"],
            "methodic_id": method.json()["id"],
            "test_date": "2025-03-02",
            "activity_type": "adaptation",
            "scale_results": {"Перша шкала": "12"},
            "is_valid": False,
        },
    )
    assert result.status_code == 201, result.text
    finish = {
        "revision": 0,
        "finish": True,
        "notes": {
            **notes,
            "interview_day": "2025-03-01",
            "first_day": "2025-03-01",
            "last_day": "2025-03-01",
        },
    }
    assert (await client.put(second, headers=psych, json=finish)).status_code == 200
    card = (await client.get(stage + "/forms/XII", headers=psych)).json()
    with ZipFile(BytesIO(base64.b64decode(card["data"]))) as archive:
        xml = archive.read("word/document.xml").decode()
        for fragment in (
            "Співбесіда 01.03.2025",
            "Тестування 02.03.2025",
            "Психолог позначив як недостовірний",
            "Перша шкала: 12",
        ):
            assert fragment in xml
    extra_id = str(uuid4())
    extra = await client.put(
        "/adaptation/" + per + "/extra/" + extra_id,
        headers=psych,
        json={
            "revision": listing["revision"],
            "starts": "2025-03-01",
            "ends": "2025-03-10",
            "reason": "Додаткова зустріч",
        },
    )
    assert extra.status_code == 200, extra.text
    assert (
        await client.put(
            "/adaptation/" + per + "/stages/" + extra_id, headers=psych, json=finish
        )
    ).status_code == 200
    close = await client.put(
        base + "/periods/" + per,
        headers=psych,
        json={
            **edit,
            "enrolled": "2024-03-01",
            "revision": extra.json()["revision"],
            "closed": True,
        },
    )
    assert close.status_code == 200 and close.json()["closed"]
    archived = await client.get(stage + "/issued/" + issued.json()["id"], headers=psych)
    assert archived.json()["data"] == original
    await client.patch(
        "/assignments/" + a.json()["id"],
        headers=assignment_head,
        json={"scopes": ["ppv"]},
    )
    assert (
        await client.get(stage + "/issued/" + issued.json()["id"], headers=psych)
    ).status_code == 403
    calendar = (await client.get("/events", headers=psych, params=query)).json()
    assert calendar["total"] == 0 and not any(calendar["status_counts"].values())
    assert (await client.get("/events/" + event, headers=psych)).json()[
        "respondent_name"
    ] is None


@pytest.mark.asyncio
async def test_adaptation_overview_uses_full_authorised_queue(
    client,
    uow,
    user,
    psychologist_user,
    respondent_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    from app.api.modules.adaptation.models import AdaptationPeriod, AdaptationStage
    from app.settings import get_config

    cfg = get_config()
    monkeypatch.setattr(cfg, "care_leaders", {user.id})
    head = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    psych = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    db = uow.session
    for closed in (True, False):
        period = AdaptationPeriod(
            respondent_id=respondent_user.id,
            psychologist_id=psychologist_user.id,
            basis="Тест",
            first_contract=False,
            closed=closed,
            revision=1,
            history=[],
        )
        db.add(period)
        await db.flush()
        for ordinal in range(1, 30):
            db.add(
                AdaptationStage(
                    period_id=period.id,
                    ordinal=ordinal,
                    reason="Тест",
                    revision=1,
                    starts=date(2020, 1, 1),
                    ends=date(2020, 1, 31),
                    completed=date(2020, 1, 2) if ordinal == 29 else None,
                    notes={},
                    history=[],
                )
            )
    await db.commit()
    path = "/adaptation/queue"
    summary = path + "?overview=only"
    # Being responsible without a current assignment is insufficient.
    assert (await client.get(summary, headers=psych)).json() == {"overdue_total": 0}
    assert (await client.get(summary, headers=head)).json() == {"overdue_total": 26}
    for view, offset, size in [
        ("overdue", 0, 20),
        ("overdue", 20, 6),
        ("future", 0, 0),
    ]:
        response = await client.get(
            path,
            headers=head,
            params={"view": view, "offset": offset, "overview": "include"},
        )
        data = response.json()
        assert data["overdue_total"] == 26
        assert len(data["items"]) == size
    monkeypatch.setattr(cfg, "care_leaders", set())
    assert (await client.get(summary, headers=head)).json() == {"overdue_total": 0}
