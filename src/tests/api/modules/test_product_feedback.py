from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import delete
from sqlalchemy.exc import SQLAlchemyError

from app.api.modules.product_feedback.models import ProductFeedback
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.settings import get_config

URL = "/product-feedback"
INBOX = f"{URL}/inbox"


def headers(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


@pytest_asyncio.fixture
async def config(monkeypatch, user, session):
    config = get_config()
    monkeypatch.setattr(config, "product_feedback_writes_enabled", True)
    monkeypatch.setattr(config, "product_feedback_recipient_id", user.id)
    yield config
    await session.execute(
        delete(ProductFeedback).where(ProductFeedback.recipient_id == user.id)
    )
    await session.commit()


async def submission(client, sender, message="Збережіть фільтр після повернення."):
    me = await client.get("/users/me", headers=sender)
    return {
        "binding": me.json()["product_feedback"]["binding"],
        "request_id": str(uuid4()),
        "module": "ppv",
        "message": message,
    }


@pytest.mark.asyncio
async def test_feedback_exact_owner_pagination_retry_and_rotation(
    client,
    config,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    psychologist_user,
    respondent_user,
):
    owner = headers(authenticated_user)
    sender = headers(authenticated_psychologist)
    respondent = headers(authenticated_respondent)
    assert (await client.get(INBOX, headers=sender)).status_code == 403
    assert (await client.get(INBOX, headers=respondent)).status_code == 403
    assert (await client.get(INBOX)).status_code == 401
    assert (await client.get("/users/me", headers=respondent)).json()[
        "product_feedback"
    ] is None

    body = await submission(client, sender)
    assert (await client.post(URL, json=body, headers=respondent)).status_code == 403
    assert (await client.post(URL, json=body, headers=owner)).status_code == 403
    first = await client.post(URL, json=body, headers=sender)
    assert first.status_code == 201, first.text
    assert first.headers["Cache-Control"] == "private, no-store"
    assert first.headers["Referrer-Policy"] == "no-referrer"
    assert (await client.post(URL, json=body, headers=sender)).json() == first.json()
    assert (
        await client.post(URL, json=body | {"module": None}, headers=sender)
    ).status_code == 409

    second = await client.post(
        URL,
        json=await submission(client, sender, "<b>Другий відгук</b>"),
        headers=sender,
    )
    assert second.status_code == 201, second.text
    page = (await client.get(INBOX, headers=owner, params={"limit": 1})).json()
    older = (
        await client.get(INBOX, headers=owner, params={"before": page["next_cursor"]})
    ).json()
    expected = [
        first.json() | {"module": "ppv", "message": body["message"]},
        second.json() | {"module": "ppv", "message": "<b>Другий відгук</b>"},
    ]
    assert page["items"] + older["items"] == sorted(
        expected, key=lambda item: (item["created_at"], item["id"]), reverse=True
    )

    config.product_feedback_writes_enabled = False
    assert (await client.post(URL, json=body, headers=sender)).status_code == 403
    assert len((await client.get(INBOX, headers=owner)).json()["items"]) == 2

    config.product_feedback_writes_enabled = True
    config.product_feedback_recipient_id = psychologist_user.id
    assert (await client.get(INBOX, headers=owner)).status_code == 403
    assert (await client.get(INBOX, headers=sender)).json()["items"] == []
    assert (
        await client.get(INBOX, headers=sender, params={"before": first.json()["id"]})
    ).status_code == 404
    assert (await client.post(URL, json=body, headers=sender)).status_code == 409
    current = await submission(client, sender)
    assert (
        await client.post(
            URL, json=current | {"request_id": body["request_id"]}, headers=sender
        )
    ).status_code == 409
    config.product_feedback_recipient_id = respondent_user.id
    assert (await client.get("/users/me", headers=sender)).json()[
        "product_feedback"
    ] is None
    assert (await client.post(URL, json=body, headers=sender)).status_code == 503


@pytest.mark.asyncio
async def test_feedback_validation_stale_sender_and_failed_commit(
    client,
    session,
    config,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
    user,
):
    owner = headers(authenticated_user)
    sender = headers(authenticated_psychologist)
    body = await submission(client, sender)
    for changes in (
        {"message": "  "},
        {"message": "x" * 3001},
        {"message": "https://sensitive.example/internal?demo=1"},
        {"message": "Код " + str(uuid4())},
        {"module": "/selection/123"},
        {"share_email": True},
        {"request_id": str(user.id) + "garbage"},
    ):
        response = await client.post(URL, json=body | changes, headers=sender)
        assert response.status_code == 422
        assert "input" not in response.text and "sensitive.example" not in response.text
        assert response.headers["Cache-Control"] == "private, no-store"

    account = User(
        username="feedback_other_staff",
        role=UserRole.psychologist,
        password=user.password,
    )
    session.add(account)
    await session.commit()
    token = await client.post(
        "/auth/login", json={"username": account.username, "password": "admin123"}
    )
    other = headers(token.json())
    assert (await client.post(URL, json=body, headers=other)).status_code == 409
    assert (await client.get(INBOX, headers=other)).status_code == 403

    async def fail_commit(_uow):
        raise SQLAlchemyError(body["message"])

    with monkeypatch.context() as scoped:
        scoped.setattr(UnitOfWork, "commit", fail_commit)
        failed = await client.post(URL, json=body, headers=sender)
        assert failed.status_code == 503
        assert body["message"] not in failed.text
    assert (await client.get(INBOX, headers=owner)).json()["items"] == []
    assert (await client.post(URL, json=body, headers=sender)).status_code == 201
