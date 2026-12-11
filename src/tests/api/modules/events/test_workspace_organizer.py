from datetime import date

from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import PsychologyUnit, StaffPosting
from app.api.modules.workspace import organizer
from app.settings import get_config
from tests.fixtures.users.admin import _create_user


def headers(tokens):
    return {"Authorization": "Bearer " + tokens["access_token"]}


async def signed_in_account(uow, client, name, role):
    user = await _create_user(uow, name, "only-for-test", role)
    login = await client.post(
        "/auth/login", json={"username": name, "password": "only-for-test"}
    )
    assert login.status_code == 200
    return user, headers(login.json())


async def test_personal_notes_require_the_author_and_current_version(
    client,
    psychologist_user,
    authenticated_psychologist,
    authenticated_user,
    authenticated_respondent,
    respondent_user,
):
    url = f"/workspace/organizer/{psychologist_user.id}/note"
    own = headers(authenticated_psychologist)
    initial = await client.get(url, headers=own)
    assert initial.json() == {"version": 0, "text": ""}
    assert "no-store" in initial.headers["Cache-Control"]
    body = {"version": 0, "text": "Перевірити час зустрічі"}
    for outsider in (authenticated_user, authenticated_respondent):
        assert (await client.get(url, headers=headers(outsider))).status_code == 403
        assert (
            await client.put(url, headers=headers(outsider), json=body)
        ).status_code == 403
    own_respondent = f"/workspace/organizer/{respondent_user.id}"
    for suffix in ("note", "activity"):
        assert (
            await client.get(
                f"{own_respondent}/{suffix}", headers=headers(authenticated_respondent)
            )
        ).status_code == 403
    assert (await client.get(url)).status_code == 401
    saved = {"version": 1, "text": body["text"]}
    for _ in range(2):
        assert (await client.put(url, headers=own, json=body)).json() == saved
    assert (
        await client.put(url, headers=own, json={**body, "text": "Інша вкладка"})
    ).status_code == 409
    assert (await client.get(url, headers=own)).json() == saved
    assert (
        await client.put(url, headers=own, json={"version": 1, "text": ""})
    ).json() == {"version": 2, "text": ""}
    assert (await client.put(url, headers=own, json=body)).status_code == 409


async def test_periods_count_performers_once_in_their_authorized_area(
    client,
    uow,
    monkeypatch,
):
    # Friday in a week spanning the year boundary.
    today = date(2027, 1, 1)
    monkeypatch.setattr(organizer, "kyiv_day", lambda: today)
    psychologist_user, leader_headers = await signed_in_account(
        uow, client, "organizer-head", UserRole.psychologist
    )
    user, technical_headers = await signed_in_account(
        uow, client, "organizer-technical", UserRole.admin
    )
    worker = await _create_user(
        uow, "organizer-colleague", "only-for-test", UserRole.psychologist
    )
    outside = await _create_user(
        uow, "organizer-other-unit", "only-for-test", UserRole.psychologist
    )
    unit = PsychologyUnit(name="Підрозділ органайзера")
    uow.session.add(unit)
    await uow.session.flush()
    for account, authority in ((psychologist_user, "head"), (worker, "member")):
        uow.session.add(
            StaffPosting(
                user_id=account.id,
                unit_id=unit.id,
                authority=authority,
                start_date=today,
                basis="Тест",
            )
        )
    for person, day, status, archived in (
        (worker, today, "completed", True),
        (worker, date(2026, 12, 31), "completed", False),
        (worker, date(2026, 12, 27), "completed", False),
        (worker, today, "planned", False),
        (worker, date(2027, 1, 2), "completed", False),
        (worker, date(2027, 4, 1), "completed", False),
        (worker, date(2027, 4, 8), "completed", False),
        (worker, date(2027, 4, 9), "completed", False),
        (outside, today, "completed", False),
    ):
        event = Event(
            date=day,
            activity_type="other",
            status=status,
            is_archived=archived,
            psychologist_id=person.id,
            created_by_id=user.id,
        )
        uow.session.add(event)
        await uow.session.flush()
        if archived:
            for coauthor in (person, psychologist_user):
                uow.session.add(EventAssignee(event_id=event.id, user_id=coauthor.id))
    await uow.commit()
    url = f"/workspace/organizer/{psychologist_user.id}/activity"
    assert (await client.get(url, headers=technical_headers)).status_code == 403
    result = (await client.get(url, headers=leader_headers)).json()
    assert result["team"] and result["as_of"] == str(today)
    rows = {r["id"]: r for r in result["items"]}
    assert set(rows) == {str(worker.id), str(psychologist_user.id)}
    for key, counts in (
        (worker.id, [1, 2, 1, 1]),
        (psychologist_user.id, [1, 1, 1, 1]),
    ):
        assert [rows[str(key)][p] for p in ("day", "week", "month", "year")] == counts
    monkeypatch.setattr(organizer, "kyiv_day", lambda: date(2027, 4, 9))
    later = (await client.get(url, headers=leader_headers)).json()
    entry = next(r for r in later["items"] if r["id"] == str(worker.id))
    assert [entry[p] for p in ("day", "week", "month", "year")] == [1, 2, 3, 5]
    url = f"/workspace/organizer/{user.id}/activity"
    result = (await client.get(url, headers=technical_headers)).json()
    assert not result["team"] and [r["id"] for r in result["items"]] == [str(user.id)]
    assert result["items"][0]["year"] == 0
    monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    centre = (await client.get(url, headers=technical_headers)).json()
    assert centre["team"]
    assert {str(worker.id), str(outside.id)} <= {row["id"] for row in centre["items"]}
