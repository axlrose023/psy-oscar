"""Professional command issuer for workflows also exercised as a technical admin."""

import pytest_asyncio

from app.api.modules.users.enums import UserRole
from app.settings import get_config
from tests.fixtures.users.admin import _create_user


@pytest_asyncio.fixture
async def assignment_head(client, uow, monkeypatch):
    head = await _create_user(
        uow, "assignment-leader", "test-leader", UserRole.psychologist
    )
    config = get_config()
    monkeypatch.setattr(config, "care_leaders", config.care_leaders | {head.id})
    token = await client.post(
        "/auth/login", json={"username": head.username, "password": "test-leader"}
    )
    assert token.status_code == 200
    return {"Authorization": "Bearer " + token.json()["access_token"]}
