from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select, update

from app.api.modules.notifications.models import Notification
from app.api.modules.users.models import User
from app.api.modules.users.services.staff_access import apply_inactivity_policy
from app.settings import InactivityConfig


async def test_staff_expiry_warning_restore_and_session_revocation(
    client, session, authenticated_user, authenticated_respondent
):
    admin = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    respondent = {"Authorization": f"Bearer {authenticated_respondent['access_token']}"}
    account = {"username": f"expiry-{uuid4().hex}", "password": "synthetic-password"}
    created = await client.post(
        "/users", headers=admin, json={**account, "role": "psychologist"}
    )
    assert created.status_code == 201
    uid = created.json()["id"]
    tokens = (await client.post("/auth/login", json=account)).json()
    staff = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert (await client.post("/users/me/activity", headers=staff)).status_code == 204
    assert (
        await client.post("/users/me/activity", headers=respondent)
    ).status_code == 403

    now = datetime.now(UTC)
    activity = now - timedelta(days=27)
    await session.execute(
        update(User)
        .where(User.username == account["username"])
        .values(created_at=now - timedelta(days=60), last_activity_at=activity)
    )
    await session.commit()

    policy = InactivityConfig(days=30, starts_at=now - timedelta(days=45))
    assert await apply_inactivity_policy(session, InactivityConfig(), now) == 0
    assert await apply_inactivity_policy(session, policy, now) == 0
    assert await apply_inactivity_policy(session, policy, now) == 0
    warnings = await session.scalar(
        select(func.count())
        .select_from(Notification)
        .join(User)
        .where(
            User.username == account["username"],
            Notification.type == "account_inactivity",
        )
    )
    assert warnings == 1

    # An explicit rollout date protects existing accounts with old activity.
    grace = InactivityConfig(days=30, starts_at=now)
    assert await apply_inactivity_policy(session, grace, now + timedelta(days=4)) == 0
    assert await apply_inactivity_policy(session, policy, now + timedelta(days=4)) == 1
    assert await apply_inactivity_policy(session, policy, now + timedelta(days=4)) == 0
    assert (await client.get("/users/me", headers=staff)).status_code == 401
    denied = await client.post("/auth/login", json=account)
    assert denied.status_code == 401
    assert "призупинено" in denied.json()["detail"]
    assert (
        await client.post(f"/users/{uid}/restore-access", headers=respondent)
    ).status_code == 403
    assert (
        await client.post(f"/users/{uid}/restore-access", headers=admin)
    ).status_code == 204
    assert (
        await client.post(f"/users/{uid}/restore-access", headers=admin)
    ).status_code == 409
    assert (await client.get("/users/me", headers=staff)).status_code == 401
    assert (
        await client.post(
            "/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
        )
    ).status_code == 401
    new_tokens = (await client.post("/auth/login", json=account)).json()
    assert (
        await client.get(
            "/users/me",
            headers={"Authorization": f"Bearer {new_tokens['access_token']}"},
        )
    ).status_code == 200
    entries = await client.get(f"/users/{uid}/access-history", headers=admin)
    assert {event["action"] for event in entries.json()} == {
        "access_restored",
        "inactivity_suspended",
    }
    access = await client.get("/users/staff-access", headers=admin, params={"ids": uid})
    assert access.status_code == 200
    assert access.json()[0]["suspended_at"] is None
