from datetime import date
from uuid import uuid4

from app.api.common.dates import kyiv_day
from app.api.modules.selection.annual import anniversary
from app.settings import get_config


def test_selection_calendar_anniversary():
    assert anniversary(date(2024, 2, 29)) == date(2025, 2, 28)
    assert anniversary(date(2023, 3, 1)) == date(2024, 3, 1)


async def test_category_change_is_atomic_and_replayable(
    client, authenticated_user, monkeypatch
):
    cfg = get_config()
    headers = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    created = await client.post(
        "/users",
        headers=headers,
        json={
            "username": "family-" + uuid4().hex[:8],
            "password": "Synthetic-password",
        },
    )
    path = "/users/" + created.json()["id"]
    fact = {
        "revision": 0,
        "effective": kyiv_day().isoformat(),
        "request_id": str(uuid4()),
        "basis": "Первинний документ",
    }
    body = {"personnel_category": "candidate", "category_fact": fact}
    monkeypatch.setattr(cfg, "extended_categories_enabled", False)
    assert (await client.patch(path, headers=headers, json=body)).status_code == 409
    monkeypatch.setattr(cfg, "extended_categories_enabled", True)
    assert (await client.patch(path, headers=headers, json=body)).json()[
        "category_revision"
    ] == 1
    assert (await client.patch(path, headers=headers, json=body)).json()[
        "category_revision"
    ] == 1
    family = {
        "personnel_category": "family",
        "category_fact": {**fact, "request_id": str(uuid4()), "revision": 1},
    }
    assert (await client.patch(path, headers=headers, json=family)).status_code == 422
    family["family_relation"] = "Мати"
    assert (await client.patch(path, headers=headers, json=family)).json()[
        "family_relation"
    ] == "Мати"
    assert (await client.patch(path, headers=headers, json={"phone": "12345"})).json()[
        "category_revision"
    ] == 2
    assert (
        await client.patch(
            path,
            headers=headers,
            json={**body, "category_fact": {**fact, "request_id": str(uuid4())}},
        )
    ).status_code == 409
    rows = (await client.get(path + "/category-facts", headers=headers)).json()
    assert [row["category"] for row in rows] == ["family", "candidate"]
