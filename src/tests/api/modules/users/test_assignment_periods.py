from datetime import timedelta
from uuid import uuid4

from app.api.common.dates import kyiv_day
from app.settings import get_config


def auth(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


async def test_partial_future_transfer_cancel_and_legacy_read(
    client,
    user,
    psychologist_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    head = auth(authenticated_user)
    psych = auth(authenticated_psychologist)
    person = (
        await client.post(
            "/users",
            headers=head,
            json={
                "username": "scope-" + uuid4().hex[:8],
                "password": "synthetic-password",
            },
        )
    ).json()["id"]
    today = kyiv_day()
    first = {
        "respondent_id": person,
        "psychologist_id": str(psychologist_user.id),
        "start_date": today.isoformat(),
        "scopes": ["pss", "ppv"],
    }
    monkeypatch.setattr(get_config(), "care_leaders", frozenset())
    assert (
        await client.post("/assignments", headers=head, json=first)
    ).status_code == 403
    monkeypatch.setattr(get_config(), "care_leaders", frozenset({user.id}))
    initial = await client.post("/assignments", headers=head, json=first)
    assert initial.status_code == 201, initial.text
    original = initial.json()
    next_day = (today + timedelta(days=1)).isoformat()
    second = {
        **first,
        "psychologist_id": str(user.id),
        "start_date": next_day,
        "scopes": ["ppv"],
        "expected": {original["id"]: original["revision"]},
        "reason": "Навчальна передача",
        "request_id": str(uuid4()),
    }
    created = await client.post("/assignments", headers=head, json=second)
    assert created.status_code == 201, created.text
    replay = await client.post("/assignments", headers=head, json=second)
    assert replay.status_code == 201 and replay.json()["id"] == created.json()["id"]
    assert (
        await client.post(
            "/assignments", headers=head, json={**second, "reason": "інша"}
        )
    ).status_code == 409
    active = (
        await client.get(
            "/assignments",
            headers=psych,
            params={"respondent_id": person, "active_only": True},
        )
    ).json()
    assert sorted(s for row in active for s in row["scopes"]) == ["ppv", "pss"]
    assert all(row["psychologist"]["id"] == str(psychologist_user.id) for row in active)
    old_ppv = next(row for row in active if row["scopes"] == ["ppv"])
    assert old_ppv["end_date"] == today.isoformat()
    assert next(row for row in active if row["scopes"] == ["pss"])["end_date"] is None
    canceled = await client.delete("/assignments/" + created.json()["id"], headers=head)
    assert canceled.status_code == 204, canceled.text
    assert (
        await client.delete("/assignments/" + created.json()["id"], headers=head)
    ).status_code == 204
    active = (
        await client.get(
            "/assignments",
            headers=psych,
            params={"respondent_id": person, "active_only": True},
        )
    ).json()
    assert sorted(s for row in active for s in row["scopes"]) == ["ppv", "pss"]
    assert all(row["end_date"] is None for row in active)

    monkeypatch.setattr(get_config(), "assignment_writes_enabled", False)
    assert (
        await client.get(
            "/assignments/options", params={"respondent_id": person}, headers=head
        )
    ).json() == []
    assert (
        await client.post("/assignments", headers=head, json=second)
    ).status_code == 409
    assert (
        await client.get(
            "/assignments",
            headers=psych,
            params={"respondent_id": person, "active_only": True},
        )
    ).json() == active


async def test_profile_self_edit_and_workload_are_separate_operations(
    client,
    user,
    psychologist_user,
    authenticated_psychologist,
    authenticated_user,
    monkeypatch,
):
    psych = auth(authenticated_psychologist)
    head = auth(authenticated_user)
    monkeypatch.setattr(get_config(), "care_leaders", frozenset())
    own = (await client.get("/users/me", headers=psych)).json()
    assert own["can_edit_rating"] is False
    assert (
        await client.patch(
            "/users/me", headers=psych, json={"phone": "123", "rating": own["rating"]}
        )
    ).status_code == 200
    assert (
        await client.patch("/users/me", headers=psych, json={"rating": "9"})
    ).status_code == 403
    url = f"/users/{psychologist_user.id}/workload"
    assert (await client.get(url, headers=head)).status_code == 403
    monkeypatch.setattr(get_config(), "care_leaders", frozenset({user.id}))
    assert (await client.get(url, headers=head)).status_code == 200
    updated = await client.patch(
        f"/users/{psychologist_user.id}", headers=head, json={"rating": "9"}
    )
    assert updated.status_code == 200 and updated.json()["rating"] == "9"


async def test_area_supervision_and_commission_record(
    client, authenticated_user, user, uow, monkeypatch
):
    import base64

    from sqlalchemy import select

    from app.api.modules.users.enums import UserRole
    from app.api.modules.users.models import (
        CardDeletionRecord,
        PsychologyUnit,
        StaffPosting,
    )
    from tests.fixtures.users.admin import _create_user

    headers = auth(authenticated_user)
    monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    accounts = []
    for label, role in (
        ("unit-head", UserRole.psychologist),
        ("unit-staff", UserRole.psychologist),
        ("outside-unit", UserRole.psychologist),
        ("commission-person", UserRole.respondent),
    ):
        accounts.append(await _create_user(uow, label, "test-only", role))
    leader, staff, other, person = accounts
    unit = PsychologyUnit(id=uuid4(), name="Навчальна група")
    uow.session.add(unit)
    await uow.flush()
    for member, authority in [(leader, "head"), (staff, "member")]:
        uow.session.add(
            StaffPosting(
                id=uuid4(),
                unit_id=unit.id,
                user_id=member.id,
                authority=authority,
                start_date=kyiv_day(),
                basis="Навчальний штатний список",
            )
        )
    await uow.commit()
    scoped = auth(
        (
            await client.post(
                "/auth/login",
                json={"username": leader.username, "password": "test-only"},
            )
        ).json()
    )
    assert (await client.get("/users/me", headers=scoped)).json()["can_manage_staff"]
    roster = (
        await client.get("/users", headers=scoped, params={"managed_staff": "true"})
    ).json()["items"]
    assert {row["id"] for row in roster} == {str(staff.id), str(leader.id)}
    assert (
        await client.get(f"/users/{other.id}/workload", headers=scoped)
    ).status_code == 403
    assert (
        await client.patch(f"/users/{staff.id}", headers=scoped, json={"rating": "5"})
    ).status_code == 200
    assert (
        await client.patch(
            f"/users/{staff.id}", headers=scoped, json={"rating": "4", "phone": "1"}
        )
    ).status_code == 403
    path = f"/users/{person.id}/documents"
    item = (
        await client.post(
            path,
            headers=headers,
            json={"title": "Навчальна копія", "file_path": "unit-test.pdf"},
        )
    ).json()
    url = path + "/" + item["id"]
    assert (await client.delete(url, headers=headers)).status_code == 422
    protocol = {
        "number": "КОМ-1",
        "signed_on": str(kyiv_day()),
        "commission": "Комісія навчального центру",
        "scan": base64.b64encode(b"%PDF-1.6\nsynthetic\n%%EOF").decode(),
    }
    for _ in range(2):
        deleted = await client.request("DELETE", url, headers=headers, json=protocol)
        assert deleted.status_code == 204, deleted.text
    records = list(
        await uow.session.scalars(
            select(CardDeletionRecord).where(CardDeletionRecord.person_id == person.id)
        )
    )
    assert len(records) == 1 and records[0].number == protocol["number"]
