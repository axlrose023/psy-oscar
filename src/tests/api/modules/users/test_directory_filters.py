from datetime import date, timedelta
from uuid import uuid4

import pytest

from app.settings import get_config


async def test_departments_and_current_psychologists_intersect_before_pagination(
    client, authenticated_user, psychologist_user, user, monkeypatch
):
    monkeypatch.setattr(get_config(), "care_leaders", frozenset({user.id}))
    admin = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    prefix = f"directory-{uuid4().hex[:8]}"
    unit = f"{prefix} Підрозділ"
    other = f"{prefix} Інший"
    ids = []
    today = date.today()
    for index, department in enumerate((unit, unit.upper(), other, unit)):
        created = await client.post(
            "/users",
            headers=admin,
            json={
                "username": f"{prefix}-{index}",
                "password": "synthetic-password",
            },
        )
        assert created.status_code == 201
        uid = created.json()["id"]
        ids.append(uid)
        updated = await client.patch(
            f"/users/{uid}",
            headers=admin,
            json={
                "department": f"  {department.replace(' ', '  ')}  ",
                "personnel_category": "officer",
            },
        )
        assert updated.status_code == 200
        assert updated.json()["department"] == department
        if index != 1:
            assignment = await client.post(
                "/assignments",
                headers=admin,
                json={
                    "respondent_id": uid,
                    "psychologist_id": str(psychologist_user.id),
                    "start_date": (
                        today + timedelta(days=1) if index == 3 else today
                    ).isoformat(),
                    "scopes": ["ppv"],
                },
            )
            assert assignment.status_code == 201, assignment.text

    options = (await client.get("/users/respondent-filters", headers=admin)).json()
    assert (
        len(
            [
                item
                for item in options["departments"]
                if item["value"] == unit.casefold()
            ]
        )
        == 1
    )
    assert str(psychologist_user.id) in [
        item["value"] for item in options["psychologists"]
    ]
    result = await client.get(
        "/users",
        headers=admin,
        params=[
            ("search", prefix),
            ("personnel_category", "officer"),
            ("departments", unit.casefold()),
            ("psychologist_ids", str(psychologist_user.id)),
            ("psychologist_ids", str(uuid4())),
            ("page_size", 1),
        ],
    )
    assert result.status_code == 200, result.text
    assert result.json()["total"] == 1
    assert [item["id"] for item in result.json()["items"]] == ids[:1]
    unassigned = await client.get(
        "/users",
        headers=admin,
        params={
            "search": prefix,
            "departments": unit.casefold(),
            "without_psychologist": True,
        },
    )
    assert {item["id"] for item in unassigned.json()["items"]} == {ids[1], ids[3]}
    assert (
        await client.patch(f"/users/{ids[2]}", headers=admin, json={"department": ""})
    ).json()["department"] is None
    after = (await client.get("/users/respondent-filters", headers=admin)).json()
    assert other.casefold() not in {item["value"] for item in after["departments"]}


@pytest.mark.asyncio
async def test_directory_filters_and_stable_pagination(client, authenticated_user):
    headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    prefix = "ui-" + uuid4().hex[:10]
    ids = []
    for index, category in enumerate(("officer", "contract")):
        response = await client.post(
            "/users",
            headers=headers,
            json={
                "username": f"{prefix}-{index}",
                "password": "synthetic-test-password",
                "role": "respondent",
            },
        )
        assert response.status_code == 201
        uid = response.json()["id"]
        ids.append(uid)
        profile = await client.patch(
            f"/users/{uid}",
            headers=headers,
            json={
                "last_name": f"{prefix}-{index}",
                "personnel_category": category,
            },
        )
        assert profile.status_code == 200
    assert (
        await client.post(f"/users/{ids[1]}/archive", headers=headers)
    ).status_code == 200
    params = {"role": "respondent", "search": prefix}
    active = await client.get(
        "/users",
        headers=headers,
        params={
            **params,
            "is_active": True,
            "is_archived": False,
            "personnel_category": "officer",
        },
    )
    assert active.status_code == 200
    assert [item["id"] for item in active.json()["items"]] == ids[:1]
    archived = await client.get(
        "/users",
        headers=headers,
        params={
            **params,
            "is_archived": True,
            "personnel_category": "contract",
        },
    )
    assert [item["id"] for item in archived.json()["items"]] == ids[1:]
    first = (
        await client.get(
            "/users", headers=headers, params={**params, "page": 1, "page_size": 1}
        )
    ).json()
    second = (
        await client.get(
            "/users", headers=headers, params={**params, "page": 2, "page_size": 1}
        )
    ).json()
    assert first["total"] == second["total"] == 2
    assert first["items"][0]["id"] == ids[0]
    assert second["items"][0]["id"] == ids[1]


@pytest.mark.asyncio
async def test_psychologist_directory_returns_existing_position_email_and_direction(
    client, authenticated_user
):
    headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    username = "directory-" + uuid4().hex[:16]
    created = await client.post(
        "/users",
        headers=headers,
        json={
            "username": username,
            "password": "synthetic-password",
            "role": "psychologist",
        },
    )
    assert created.status_code == 201, created.text
    uid = created.json()["id"]
    fields = {
        "position": "Synthetic position",
        "email": "demo@example.invalid",
        "pz_direction": "ppv",
    }
    updated = await client.patch(f"/users/{uid}", headers=headers, json=fields)
    assert updated.status_code == 200, updated.text
    result = await client.get(
        "/users", headers=headers, params={"role": "psychologist", "search": username}
    )
    assert result.status_code == 200
    row = next(item for item in result.json()["items"] if item["id"] == uid)
    assert {key: row[key] for key in fields} == fields
