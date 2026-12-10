from datetime import date
from uuid import uuid4

import pytest

from app.api.modules.care.models import CareVisit
from app.api.modules.events.models import Event
from app.api.modules.reports import routes
from app.api.modules.testing.enums import MethodicCategory
from app.api.modules.testing.models import Methodic, TestResult
from app.settings import get_config
from tests.api.modules.testing.test_questionnaires import headers


@pytest.mark.asyncio
async def test_report_counts_access_and_immutable_issue(
    client,
    session,
    user,
    psychologist_user,
    respondent_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    h, p = map(headers, (authenticated_user, authenticated_psychologist))
    day = date(2026, 1, 2)
    pid = respondent_user.id
    filters = {
        "scope": "person",
        "person": str(pid),
        "start": str(day),
        "end": str(day),
        "sections": ["events", "tests", "visits"],
    }
    assert (
        await client.post("/reports/preview", headers=h, json=filters)
    ).status_code == 403
    assert (
        await client.post("/reports/preview", headers=p, json=filters)
    ).status_code == 403
    monkeypatch.setattr(get_config(), "care_leaders", frozenset({user.id}))
    method = Methodic(name="Демо методика", category=next(iter(MethodicCategory)))
    session.add(method)
    events = [
        Event(
            date=day,
            status="completed",
            activity_type="aid",
            psychologist_id=psychologist_user.id,
            created_by_id=psychologist_user.id,
            respondent_id=pid,
            target_unit="Історичний підрозділ",
        )
        for _ in range(2)
    ]
    session.add_all(events)
    await session.flush()
    session.add_all(
        [
            CareVisit(
                event_id=e.id,
                created_by=psychologist_user.id,
                respondent_id=pid,
                revision=1,
                occurred=day,
                details={"conclusion": "Демонстраційний висновок"},
            )
            for e in events
        ]
    )
    session.add_all(
        [
            TestResult(
                respondent_id=pid,
                psychologist_id=psychologist_user.id,
                event_id=events[0].id,
                methodic_id=method.id,
                test_date=day,
                activity_type="aid",
            )
            for _ in range(2)
        ]
    )
    await session.commit()
    options = (await client.get("/reports/options", headers=h)).json()
    assert options["units"].count("Історичний підрозділ") == 1
    assert (await client.get("/reports/options", headers=p)).json()["units"] == []
    preview = await client.post("/reports/preview", json=filters, headers=h)
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert (
        data["counts"] == {"events": 2, "tests": 2, "visits": 2} and data["people"] == 1
    )
    assert (
        await client.post(
            "/reports/preview",
            json={**filters, "scope": "centre", "person": None},
            headers=p,
        )
    ).status_code == 403
    cmd = {
        "filters": filters,
        "version": data["version"],
        "recipient": "Локальний архів",
        "number": str(uuid4()),
    }
    path = "/reports/copies/" + str(uuid4())

    def fail(_):
        raise routes.HTTPException(503, "offline")

    monkeypatch.setattr(routes, "render", fail)
    assert (await client.put(path, json=cmd, headers=h)).status_code == 503
    monkeypatch.setattr(
        routes, "render", lambda _: {"docx": b"word", "doc": b"doc", "pdf": b"original"}
    )
    for _ in range(2):
        res = await client.put(path, json=cmd, headers=h)
        assert res.status_code == 200, res.text
        assert res.json()["number"] == cmd["number"]
    first = (await client.post("/reports/copies", headers=h, json=filters)).json()[0]
    assert (first["number"], first["start"], first["end"], first["superseded"]) == (
        cmd["number"],
        str(day),
        str(day),
        False,
    )
    new_number = str(uuid4())
    revision = await client.put(
        "/reports/copies/" + str(uuid4()),
        json={
            **cmd,
            "number": new_number,
            "previous_id": first["id"],
            "reason": "Потрібне уточнення",
        },
        headers=h,
    )
    assert revision.status_code == 200, revision.text
    registered = (await client.post("/reports/copies", headers=h, json=filters)).json()
    assert [(r["number"], r["superseded"]) for r in registered] == [
        (new_number, False),
        (cmd["number"], True),
    ]
    assert (await client.get(path + "/pdf", headers=p)).status_code == 403
    session.add(
        TestResult(
            respondent_id=pid,
            psychologist_id=psychologist_user.id,
            methodic_id=method.id,
            test_date=day,
            activity_type="aid",
        )
    )
    await session.commit()
    assert (
        await client.put("/reports/copies/" + str(uuid4()), json=cmd, headers=h)
    ).status_code == 409
    assert (await client.get(path + "/pdf", headers=h)).json()["data"] == "b3JpZ2luYWw="
    monkeypatch.setattr(get_config(), "care_leaders", frozenset())
    assert (await client.get(path + "/pdf", headers=h)).status_code == 403
