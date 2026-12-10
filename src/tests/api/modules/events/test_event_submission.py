from uuid import uuid4

import pytest


@pytest.mark.asyncio
async def test_event_creation_can_be_replayed_without_duplication(
    client, authenticated_psychologist
):
    headers = {"Authorization": f"Bearer {authenticated_psychologist['access_token']}"}
    body = {
        "command_id": str(uuid4()),
        "date": "2026-07-12",
        "activity_type": "other",
        "status": "planned",
    }
    first = await client.post("/events", headers=headers, json=body)
    repeated = await client.post("/events", headers=headers, json=body)
    assert first.status_code == repeated.status_code == 201
    assert repeated.json()["id"] == first.json()["id"]
    changed = await client.post(
        "/events", headers=headers, json={**body, "content": "Інша тема"}
    )
    assert changed.status_code == 409
    base = "/events/" + first.json()["id"]
    history = await client.get(base + "/history", headers=headers)
    assert [entry["event_type"] for entry in history.json()] == ["created"]
    for field in ("date", "activity_type", "is_controlled"):
        invalid = await client.patch(base, headers=headers, json={field: None})
        assert invalid.status_code == 422
    assert (await client.get(base, headers=headers)).json()["date"] == body["date"]
