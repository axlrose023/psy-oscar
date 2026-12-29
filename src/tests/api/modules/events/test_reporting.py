from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import pytest

from app.api.modules.care.models import CareVisit
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.reports import routes
from app.api.modules.reports.export import source
from app.api.modules.testing.enums import MethodicCategory
from app.api.modules.testing.models import (
    GroupProtocol,
    Methodic,
    QuestionnaireAttempt,
    QuestionnaireVersion,
    TestResult,
)
from app.api.modules.users.models import RespondentAssignment
from app.settings import get_config
from tests.api.modules.testing.test_questionnaires import headers
from tests.api.modules.testing.test_questionnaires import version as make_version


@pytest.mark.asyncio
async def test_reports_use_selected_directions_in_preview_and_print(
    client,
    session,
    user,
    psychologist_user,
    respondent_user,
    authenticated_psychologist,
    monkeypatch,
):
    actor = headers(authenticated_psychologist)
    day = date(2026, 1, 2)
    person = str(respondent_user.id)
    assignment = RespondentAssignment(
        respondent_id=respondent_user.id,
        psychologist_id=psychologist_user.id,
        assigned_by_id=user.id,
        start_date=date(2025, 1, 1),
        scopes=["ppv", "pss"],
        is_active=True,
    )
    events = [
        Event(
            date=day,
            status="completed",
            activity_type=direction,
            psychologist_id=psychologist_user.id,
            created_by_id=psychologist_user.id,
            respondent_id=respondent_user.id,
        )
        for direction in ("ppv", "aid", "screening")
    ]
    session.add_all([assignment, *events])
    await session.commit()
    base = {
        "scope": "person",
        "person": person,
        "start": str(day),
        "end": str(day),
        "sections": ["events"],
    }

    async def preview(filters):
        response = await client.post("/reports/preview", json=filters, headers=actor)
        assert response.status_code == 200, response.text
        return response.json()

    filters = {**base, "directions": ["ppv", "aid"]}
    selected = await preview(filters)
    assert selected["counts"]["events"] == 2
    assert {row["direction"] for row in selected["rows"]["events"]} == {"ppv", "aid"}
    assert (
        selected["version"]
        == (await preview({**base, "directions": ["aid", "ppv"]}))["version"]
    )
    assert (await preview(base))["counts"]["events"] == 3
    single = await preview({**base, "direction": "ppv"})
    assert "directions" not in single["filters"]
    assert (
        single["version"] == (await preview({**base, "directions": ["ppv"]}))["version"]
    )
    denied = await client.post(
        "/reports/preview", json={**base, "directions": ["ppv", "ppsp"]}, headers=actor
    )
    assert denied.status_code == 403
    options = (
        await client.get(f"/reports/people/{person}/options", headers=actor)
    ).json()
    assert {"ppv", "aid"} <= set(options["directions"])
    assert "ppsp" not in options["directions"]

    annual = await preview(
        {
            "scope": "psychologist",
            "start": "2026-01-01",
            "end": "2026-12-31",
            "directions": ["aid", "ppv"],
            "sections": ["visits", "documents", "training"],
        }
    )
    lines = {line["label"] for line in annual["workload"]["lines"]}
    assert {"Консультації", "ППВ · направлення на позачерговий огляд"} <= lines
    assert "ППсП · Заняття" not in lines

    def render_snapshot(data, formats):
        assert "Напрями — Психологічна допомога, ППВ".encode() in source(data)
        assert len(data["rows"]["events"]) == 2
        return {formats[0]: b"document"}

    monkeypatch.setattr(routes, "render", render_snapshot)
    printed = await client.post(
        "/reports/personal-print/pdf",
        headers=actor,
        json={"filters": filters, "version": selected["version"]},
    )
    assert printed.status_code == 200, printed.text
    for record in [*events, assignment]:
        await session.delete(record)
    await session.commit()


@pytest.mark.asyncio
async def test_report_group_source_requires_current_event_and_protocol_access(
    client, session, psychologist_user, authenticated_psychologist, user
):
    actor = headers(authenticated_psychologist)
    day = date(2026, 1, 2)
    event = Event(
        date=day,
        status="completed",
        activity_type="spd",
        psychologist_id=psychologist_user.id,
        created_by_id=psychologist_user.id,
    )
    session.add(event)
    await session.flush()
    protocol = GroupProtocol(
        event_id=event.id,
        method="morale",
        owner_id=psychologist_user.id,
        revision=1,
        recorded={
            "unit": "QA",
            "ends": str(day),
            "received": 5,
            "excluded": 0,
            "listed": 9,
        },
        finalized_at=datetime.now(UTC),
    )
    session.add(protocol)
    await session.commit()
    filters = {
        "scope": "psychologist",
        "start": str(day),
        "end": str(day),
        "sections": ["screening"],
    }
    preview = await client.post(
        "/reports/preview?section=screening", json=filters, headers=actor
    )
    assert preview.status_code == 200, preview.text
    data = preview.json()
    row = data["rows"]["screening"][0]
    assert row["source"] == {"event_id": str(event.id), "method": "morale"}
    group_path = f"/testing/group-studies/{event.id}"
    assert (await client.get(group_path, headers=actor)).json()[0]["method"] == "morale"

    # The actor remains an event co-assignee after losing protocol ownership.
    session.add(EventAssignee(event_id=event.id, user_id=psychologist_user.id))
    event.psychologist_id = user.id
    protocol.owner_id = user.id
    await session.commit()
    assert (await client.get(group_path, headers=actor)).json() == []
    assert (
        await client.get(group_path + "/morale/documents/VI", headers=actor)
    ).status_code == 404
    newer = (await client.post("/reports/preview", json=filters, headers=actor)).json()
    assert newer["version"] == data["version"]
    assert newer["rows"]["screening"] == [
        {k: v for k, v in row.items() if k != "source"}
    ]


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
                scale_results={"Демонстраційна шкала": "0"},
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


@pytest.mark.asyncio
async def test_reports_distinguish_source_and_recorded_validity(
    client,
    session,
    user,
    psychologist_user,
    respondent_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    monkeypatch.setattr(get_config(), "care_leaders", frozenset({user.id}))
    day = date(2026, 3, 5)
    version_id, _ = await make_version(client, headers(authenticated_user))
    version = await session.get(QuestionnaireVersion, UUID(version_id))
    created = []
    expected = {}
    for mode, validity, label in [
        ("electronic", "valid", "Оцінено за правилами методики"),
        ("electronic", "indeterminate", "Недостатньо даних для оцінки достовірності"),
        ("paper", "invalid", "Є ознаки недостовірності"),
        ("paper", "not_evaluated", "Достовірність не оцінено"),
        (None, None, "Психолог позначив як недостовірний"),
    ]:
        attempt = None
        if mode:
            attempt = QuestionnaireAttempt(
                version_id=version.id,
                respondent_id=respondent_user.id,
                assigned_by_id=psychologist_user.id,
                request_id=uuid4(),
                activity_type="screening",
                status="scored",
                source_mode=mode,
                calculation={"validity": validity},
            )
            created.append(attempt)
            session.add(attempt)
            await session.flush()
        result = TestResult(
            respondent_id=respondent_user.id,
            psychologist_id=psychologist_user.id,
            methodic_id=version.methodic_id,
            test_date=day,
            activity_type="screening",
            attempt_id=attempt.id if attempt else None,
            is_valid=validity == "valid",
            scale_results={"Демонстраційна шкала": "0"},
            scan_type=None if attempt else "application/pdf",
        )
        created.append(result)
        session.add(result)
        await session.flush()
        source = {
            "electronic": "Електронна спроба",
            "paper": "Паперовий бланк · перенесено відповіді",
            None: "Паперовий бланк · готові показники",
        }[mode]
        expected[str(result.id)] = (source, label)
    await session.commit()
    listing = await client.get(
        "/testing/results",
        params={"for_report": "true", "respondent_id": str(respondent_user.id)},
        headers=headers(authenticated_user),
    )
    assert listing.status_code == 200
    labels = {
        (r["source_mode"], r["questionnaire_version"]) for r in listing.json()["items"]
    }
    assert labels == {("electronic", "1"), ("paper", "1"), (None, None)}
    period = {"start": str(day), "end": str(day), "sections": ["tests"]}
    for identity, scope in [
        (authenticated_user, {"scope": "person", "person": str(respondent_user.id)}),
        (authenticated_psychologist, {"scope": "psychologist"}),
    ]:
        resp = await client.post(
            "/reports/preview", headers=headers(identity), json={**period, **scope}
        )
        assert resp.status_code == 200, resp.text
        rows = resp.json()["rows"]["tests"]
        assert len(rows) == len(expected)
        for row in rows:
            source, label = expected[row["id"]]
            assert source in row["detail"]
            if scope["scope"] == "person":
                assert label in row["detail"]
            else:
                assert row["detail"] == source
    for record in reversed(created):
        await session.delete(record)
        await session.flush()
    await session.commit()
