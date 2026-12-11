import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
class TestLogin:
    endpoint = "/auth/login"

    async def test_login_success(
        self,
        client: AsyncClient,
        user,
    ):
        resp = await client.post(
            self.endpoint,
            json={"username": user.username, "password": "admin123"},
        )

        assert resp.status_code == 200
        data = resp.json()
        assert "access_token" in data
        assert "refresh_token" in data
        assert data["token_type"] == "bearer"
        assert "expires_in" in data

    async def test_login_wrong_password(
        self,
        client: AsyncClient,
        user,
    ):
        resp = await client.post(
            self.endpoint,
            json={"username": user.username, "password": "wrongpassword"},
        )

        assert resp.status_code == 401

    async def test_login_nonexistent_user(
        self,
        client: AsyncClient,
    ):
        resp = await client.post(
            self.endpoint,
            json={"username": "nonexistent", "password": "password"},
        )

        assert resp.status_code == 401

    async def test_login_missing_fields(
        self,
        client: AsyncClient,
    ):
        resp = await client.post(self.endpoint, json={})

        assert resp.status_code == 422


@pytest.mark.asyncio
async def test_login_rechecks_credentials_after_password_verification(
    client, uow, monkeypatch
):
    from app.api.modules.auth import manager
    from app.api.modules.users.enums import UserRole
    from tests.fixtures.users.admin import _create_user

    password = "test-login-before-change"
    person = await _create_user(
        uow, "login-changed-during-check", password, UserRole.psychologist
    )
    original_check = manager.password_matches

    async def change_while_checking(supplied, digest):
        verified = await original_check(supplied, digest)
        person.password = "replaced-during-verification"
        await uow.commit()
        return verified

    monkeypatch.setattr(manager, "password_matches", change_while_checking)
    response = await client.post(
        "/auth/login", json={"username": person.username, "password": password}
    )
    assert response.status_code == 401
    assert "access_token" not in response.json()
