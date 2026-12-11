from datetime import date

from app.api.modules.users import manager
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from tests.fixtures.users.admin import _create_user


async def test_desktop_birthdays_use_current_responsibility_and_real_anniversaries(
    client, session, uow, monkeypatch
):
    day = date(2027, 12, 31)
    monkeypatch.setattr(manager, "kyiv_day", lambda: day)
    psychologist_user = await _create_user(uow, "birthday-observer", "Local-secret", UserRole.psychologist)
    login = await client.post("/auth/login", json={"username": psychologist_user.username, "password": "Local-secret"})
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    for name, birthday, assigned, active, end in [
        ("upcoming", date(1980, 1, 1), True, True, None),
        ("leap", date(2000, 2, 29), True, True, None),
        ("missing-assignment", date(1980, 1, 1), False, True, None),
        ("former", date(1980, 1, 1), True, True, date(2027, 12, 30)),
        ("archived", date(1980, 1, 1), True, False, None),
    ]:
        person = User(
            username=name,
            role=UserRole.respondent,
            password="unused",
            birth_date=birthday,
            is_archived=not active,
        )
        session.add(person)
        await session.flush()
        if assigned:
            session.add(
                RespondentAssignment(
                    respondent_id=person.id,
                    psychologist_id=psychologist_user.id,
                    start_date=date(2020, 1, 1),
                    end_date=end,
                    scopes=["ppv"],
                )
            )
    psychologist_user.birth_date = date(1980, 1, 1)
    await session.commit()
    response = await client.get("/users/birthdays?days=365", headers=headers)
    assert response.status_code == 200, response.text
    assert [
        (r["username"], r["birthday_on"], r["days_until"]) for r in response.json()
    ] == [("upcoming", "2028-01-01", 1), ("leap", "2028-02-29", 60)]
    monkeypatch.setattr(manager, "kyiv_day", lambda: date(2027, 2, 28))
    assert (await client.get("/users/birthdays?days=1", headers=headers)).json() == []
