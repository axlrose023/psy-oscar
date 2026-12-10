from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.api.modules.events.models import Event, EventHistory
from app.api.modules.events.schedule import mark_due
from app.settings import get_config


@pytest.mark.asyncio
async def test_transfer_and_archive_are_revision_safe(
    client, authenticated_user, authenticated_psychologist, user, monkeypatch
):
    admin = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    psych = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    monkeypatch.setattr(get_config(), "care_leaders", frozenset([user.id]))

    async def create(**fields):
        response = await client.post(
            "/events",
            headers=psych,
            json={
                "activity_type": "aid",
                "status": "planned",
                "date": "2027-01-11",
                "start_time": "10:00",
                "end_time": "11:00",
                **fields,
            },
        )
        assert response.status_code == 201, response.text
        return response.json()

    event = await create()
    other = await create(date="2027-01-12", content="Приватна тема іншої зустрічі")
    url = "/events/" + event["id"]
    body = {
        "command_id": str(uuid4()),
        "expected_revision": event["schedule_revision"],
        "reason": "На прохання учасника",
        "new_date": other["date"],
    }
    fail = await client.post(url + "/postpone", headers=psych, json=body)
    assert fail.status_code == 409 and "Приватна тема" not in fail.text
    assert (await client.get(url, headers=psych)).json()["date"] == event["date"]
    body.update(start_time="11:00", end_time="12:00")
    for _ in range(2):
        moved = await client.post(url + "/postpone", headers=psych, json=body)
        assert moved.status_code == 200, moved.text
        assert (
            moved.json()["date"] == other["date"]
            and moved.json()["schedule_revision"] > body["expected_revision"]
        )
    h = (await client.get(url + "/history", headers=psych)).json()
    rows = [r for r in h if r["event_type"] == "postponed"]
    assert (
        len(rows) == 1
        and rows[0]["schedule_change"]["details"]["before"]["date"] == event["date"]
    )
    assert (
        await client.post(
            url + "/cancel",
            headers=psych,
            json={"expected_revision": body["expected_revision"], "reason": "Зміна"},
        )
    ).status_code == 409
    reason_only = await client.post(
        url + "/postpone", headers=psych, json={"reason": "Очікуємо нову дату"}
    )
    assert reason_only.json()["start_time"] == "11:00:00"
    assert (
        await client.patch(url, headers=psych, json={"start_time": "13:00"})
    ).status_code == 422
    clear = await client.patch(
        url, headers=psych, json={"start_time": None, "end_time": None}
    )
    assert clear.status_code == 200 and clear.json()["start_time"] is None
    draft = await create(
        status="draft", is_controlled=True, control_source="Графік", date="2027-01-18"
    )
    url = "/events/" + draft["id"]
    assert (await client.delete(url, headers=psych)).status_code == 400
    assert (
        await client.post(url + "/archive", json={"reason": "Заміна"}, headers=psych)
    ).status_code == 403
    assert (await client.post(url + "/archive", headers=admin)).status_code == 422
    archive = {
        "reason": "Заміна",
        "command_id": str(uuid4()),
        "expected_revision": draft["schedule_revision"],
    }
    for _ in range(2):
        res = await client.post(url + "/archive", json=archive, headers=admin)
        assert res.status_code == 200 and res.json()["is_archived"], res.text


@pytest.mark.asyncio
async def test_deadline_boundary_and_calendar_warnings(
    client, uow, authenticated_psychologist, psychologist_user, monkeypatch
):
    moment = datetime(2027, 1, 9, 10, 0, tzinfo=UTC)
    cases = [
        ("planned", True, False),
        ("postponed", True, False),
        ("planned", False, False),
        ("planned", True, True),
        ("completed", True, False),
    ]
    records = [
        Event(
            activity_type="aid",
            date=moment.date(),
            execution_deadline=moment,
            status=status,
            is_controlled=controlled,
            is_archived=archived,
            psychologist_id=psychologist_user.id,
            created_by_id=psychologist_user.id,
        )
        for status, controlled, archived in cases
    ]
    uow.session.add_all(records)
    await uow.session.flush()
    scope = Event.id.in_([r.id for r in records])
    assert await mark_due(uow.session, moment - timedelta(microseconds=1), scope) == 0
    assert await mark_due(uow.session, moment, scope) == 2
    assert await mark_due(uow.session, moment, scope) == 0
    await uow.session.flush()
    assert (
        await uow.session.scalar(
            select(func.count(EventHistory.id)).where(
                EventHistory.event_type == "overdue"
            )
        )
        == 2
    )
    headers = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}

    async def warnings():
        return (
            await client.get("/events/date-warnings?day=2027-01-09", headers=headers)
        ).json()

    assert (await warnings())[0]["kind"] == "weekend"
    monkeypatch.setattr(get_config(), "planning_holidays", frozenset(["2027-01-09"]))
    assert (await warnings())[0]["kind"] == "holiday"
    monkeypatch.setattr(get_config(), "planning_workdays", frozenset(["2027-01-09"]))
    assert await warnings() == []


@pytest.mark.asyncio
async def test_secondary_assignee_conflict_with_legacy_primary(
    client, uow, user, psychologist_user, authenticated_user
):
    headers = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    # Older rows may have a primary psychologist and no event_assignees entries.
    from datetime import date, time

    busy = Event(
        date=date(2027, 5, 3),
        start_time=time(9),
        end_time=time(10),
        activity_type="aid",
        status="planned",
        psychologist_id=psychologist_user.id,
        created_by_id=user.id,
    )
    uow.session.add(busy)
    await uow.commit()
    created = await client.post(
        "/events",
        headers=headers,
        json={
            "date": "2027-05-01",
            "start_time": "09:30",
            "end_time": "10:30",
            "activity_type": "aid",
            "status": "planned",
            "psychologist_ids": [str(user.id), str(psychologist_user.id)],
        },
    )
    assert created.status_code == 201, created.text
    event = created.json()
    response = await client.post(
        "/events/" + event["id"] + "/postpone",
        headers=headers,
        json={"reason": "Спільна зустріч", "new_date": "2027-05-03"},
    )
    assert response.status_code == 409 and psychologist_user.username in response.text
    unchanged = await client.get("/events/" + event["id"], headers=headers)
    assert unchanged.json()["schedule_revision"] == event["schedule_revision"]


@pytest.mark.asyncio
async def test_birth_date_warning_only_for_current_assignment(
    client, uow, authenticated_psychologist, psychologist_user, user
):
    from datetime import date

    from app.api.modules.users.models import RespondentAssignment, User

    headers = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    respondent_user = User(
        username="birthday_" + uuid4().hex,
        password="disabled",
        role="respondent",
        is_active=True,
        birth_date=date(2000, 2, 29),
    )
    uow.session.add(respondent_user)
    await uow.commit()
    path = f"/events/date-warnings?person={respondent_user.id}&day="
    assert all(
        w["kind"] != "birthday"
        for w in (await client.get(path + "2028-02-29", headers=headers)).json()
    )
    uow.session.add(
        RespondentAssignment(
            respondent_id=respondent_user.id,
            psychologist_id=psychologist_user.id,
            assigned_by_id=user.id,
            start_date=date(2020, 1, 1),
            scopes=["pss"],
            is_active=True,
        )
    )
    await uow.commit()
    assert any(
        w["kind"] == "birthday"
        for w in (await client.get(path + "2028-02-29", headers=headers)).json()
    )
    assert all(
        w["kind"] != "birthday"
        for w in (await client.get(path + "2027-02-28", headers=headers)).json()
    )
