import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
class TestCreateUser:
    endpoint = "/users"

    async def test_create_user_success(
        self,
        client: AsyncClient,
        authenticated_user: dict,
    ):
        access_token = authenticated_user["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "username": "testuser",
            "password": "Testpass123",
            "role": "psychologist",
        }

        resp = await client.post(self.endpoint, json=payload, headers=headers)

        assert resp.status_code == 201
        data = resp.json()
        assert "id" in data
        assert data["username"] == "testuser"
        assert data["role"] == "psychologist"

    async def test_create_user_default_role(
        self,
        client: AsyncClient,
        authenticated_user: dict,
    ):
        access_token = authenticated_user["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "username": "testuser_default",
            "password": "Testpass123",
        }

        resp = await client.post(self.endpoint, json=payload, headers=headers)

        assert resp.status_code == 201
        data = resp.json()
        assert data["role"] == "respondent"

    async def test_create_user_unauthorized(
        self,
        client: AsyncClient,
    ):
        payload = {
            "username": "testuser2",
            "password": "Testpass123",
        }

        resp = await client.post(self.endpoint, json=payload)

        assert resp.status_code == 401

    @pytest.mark.parametrize("requested_role", ["respondent", "psychologist", "admin"])
    async def test_psychologist_registers_only_respondents(
        self,
        client: AsyncClient,
        authenticated_psychologist: dict,
        requested_role: str,
    ):
        headers = {
            "Authorization": f"Bearer {authenticated_psychologist['access_token']}"
        }
        resp = await client.post(
            self.endpoint,
            headers=headers,
            json={
                "username": f"testuser3_{requested_role}",
                "password": "Testpass123",
                "role": requested_role,
            },
        )
        assert resp.status_code == 201
        assert resp.json()["role"] == "respondent"

    async def test_create_user_forbidden_respondent(
        self,
        client: AsyncClient,
        authenticated_respondent: dict,
    ):
        access_token = authenticated_respondent["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "username": "testuser4",
            "password": "Testpass123",
        }

        resp = await client.post(self.endpoint, json=payload, headers=headers)

        assert resp.status_code == 403

    async def test_create_user_empty_username(
        self,
        client: AsyncClient,
        authenticated_user: dict,
    ):
        access_token = authenticated_user["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "username": "",
            "password": "Testpass123",
        }

        resp = await client.post(self.endpoint, json=payload, headers=headers)

        assert resp.status_code == 422

    async def test_create_user_empty_password(
        self,
        client: AsyncClient,
        authenticated_user: dict,
    ):
        access_token = authenticated_user["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "username": "testuser5",
            "password": "",
        }

        resp = await client.post(self.endpoint, json=payload, headers=headers)

        assert resp.status_code == 422


@pytest.mark.parametrize("value", ["абвГ", "тількималі", "ТІЛЬКИВЕЛИКІ", "Аа" * 11])
async def test_password_policy_applies_to_creation_and_profile(client, authenticated_user, value):
    headers = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    for path, method, data in [
        ("/users", client.post, {"username": "password-rules", "password": value}),
        ("/users/me/password", client.put, {"old_password": "admin123", "new_password": value}),
    ]:
        response = await method(path, headers=headers, json=data)
        assert response.status_code == 422
        assert "велику й одну малу" in response.json()["detail"]
        assert value not in response.text


async def test_long_unicode_password_can_be_used_and_changed(client, authenticated_user):
    value = "Аа" + "🧩" * 18
    name = "unicode-password-test"
    admin = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    created = await client.post("/users", headers=admin, json={"username": name, "password": value})
    assert created.status_code == 201
    login = await client.post("/auth/login", json={"username": name, "password": value})
    assert login.status_code == 200
    own = {"Authorization": "Bearer " + login.json()["access_token"]}
    changed = await client.put("/users/me/password", headers=own, json={"old_password": value, "new_password": "Пароль"})
    assert changed.status_code == 204
    assert (await client.post("/auth/login", json={"username": name, "password": "Пароль"})).status_code == 200
