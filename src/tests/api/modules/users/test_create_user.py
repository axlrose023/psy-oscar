from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.api.modules.users.models import PersonnelCategoryFact, User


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


async def test_respondent_registration_saves_the_whole_card_once(
    client, authenticated_psychologist, session
):
    headers = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    request_id = str(uuid4())
    profile = {
        "first_name": "Тест",
        "last_name": "Реєстрація",
        "tax_number": "0123456789",
        "department": " Відділ  А ",
        "personnel_category": "employee",
    }
    payload = {
        "username": "test-initial-registration",
        "password": "Testpass123",
        "registration": {"request_id": request_id, "profile": profile},
    }
    first = await client.post("/users", headers=headers, json=payload)
    assert first.status_code == 201
    assert first.json()["id"] == request_id
    replay = await client.post("/users", headers=headers, json=payload)
    assert replay.status_code == 201
    assert replay.json()["id"] == request_id

    changed = {
        **payload,
        "registration": {"request_id": request_id, "profile": {**profile, "last_name": "Змінено"}},
    }
    conflict = await client.post("/users", headers=headers, json=changed)
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["saved_respondent_id"] == request_id

    person = await session.scalar(select(User).where(User.username == payload["username"]))
    assert person and person.tax_number == profile["tax_number"]
    assert person.first_name == profile["first_name"]
    assert person.department_key == "відділ а"
    facts = await session.scalars(
        select(PersonnelCategoryFact).where(PersonnelCategoryFact.person_id == person.id)
    )
    assert [fact.category for fact in facts] == ["employee"]

    payload["username"] = "test-duplicate-registration"
    payload["registration"]["request_id"] = str(uuid4())
    duplicate = await client.post("/users", headers=headers, json=payload)
    assert duplicate.status_code == 409
    assert "ІПН уже існує" in duplicate.json()["detail"]

    payload["username"] = "test-invalid-registration"
    payload["registration"]["request_id"] = str(uuid4())
    profile["tax_number"] = "9876543210"
    profile["personnel_category"] = "family"
    invalid = await client.post("/users", headers=headers, json=payload)
    assert invalid.status_code == 422
    rejected = await session.scalars(
        select(User).where(
            User.username.in_(["test-invalid-registration", "test-duplicate-registration"])
        )
    )
    assert not list(rejected)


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
