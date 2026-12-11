from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.api.modules.testing.interactive.models import QuestionnaireHandoff
from app.api.modules.users.models import User
from tests.api.modules.testing.test_questionnaires import assign, headers, version


async def prepare(client, admin, respondent_user):
    vid, _ = await version(client, admin)
    await client.post(
        f"/testing/questionnaires/{vid}/status",
        headers=admin,
        json={"status": "published"},
    )
    a = await assign(client, admin, vid, respondent_user.id)
    assert a.status_code == 201
    return a.json()["id"]


@pytest.mark.asyncio
async def test_supervised_session_revokes_staff_tokens_and_unlocks_only_with_password(
    app, client, authenticated_user, respondent_user
):
    admin = headers(authenticated_user)
    aid = await prepare(client, admin, respondent_user)
    async with AsyncClient(
        transport=ASGITransport(app), base_url="http://test"
    ) as device:
        launched = await device.post(f"/testing/attempts/{aid}/handoff", headers=admin)
        assert launched.status_code == 200, launched.text
        cookie = launched.headers["set-cookie"]
        assert (
            "HttpOnly" in cookie
            and "SameSite=strict" in cookie
            and "Path=/testing/handoff" in cookie
        )
        old_cookie = device.cookies.get("psy_test_session")
        # Browser Back, other staff routes and the old refresh cannot restore the cabinet.
        assert (await device.get("/users/me", headers=admin)).status_code == 401
        assert (await device.get("/testing/attempts", headers=admin)).status_code == 401
        assert (
            await device.get(f"/testing/attempts/{aid}", headers=admin)
        ).status_code == 401
        assert (
            await device.post(
                "/auth/refresh",
                json={"refresh_token": authenticated_user["refresh_token"]},
            )
        ).status_code == 401
        # A separate device/login remains usable under its own token family.
        independent = await client.post(
            "/auth/login", json={"username": "admin", "password": "admin123"}
        )
        assert independent.status_code == 200
        assert (
            await client.get("/users/me", headers=headers(independent.json()))
        ).status_code == 200
        # The cookie alone grants no staff or respondent-account API access.
        assert (await device.get("/users")).status_code == 401
        assert (await device.get("/testing/my/attempts")).status_code == 401
        current = await device.get("/testing/handoff/current")
        assert (
            current.status_code == 200
            and current.headers["cache-control"] == "no-store"
        )
        assert current.json()["id"] == aid
        assert (
            not {"calculation", "scoring", "respondent_id", "respondent_name"}
            & current.json().keys()
        )
        assert current.json()["content"]["questions"] == []
        assert (await device.post("/testing/handoff/start")).status_code == 400
        started = (
            await device.post(
                "/testing/handoff/start",
                json={"attempt_id": aid, "understood": True, "consent": True},
            )
        ).json()
        revision = started["revision"]
        for q, answer in (("1", "yes"), ("2", "no")):
            saved = await device.put(
                f"/testing/handoff/answers/{q}",
                json={"revision": revision, "answer": answer},
            )
            assert saved.status_code == 200, saved.text
            revision = saved.json()["revision"]
        submitted = await device.post(
            "/testing/handoff/submit", json={"revision": revision}
        )
        assert submitted.status_code == 200 and submitted.json()["status"] == "scored"
        assert "calculation" not in submitted.json()
        assert "answers" not in (await device.get("/testing/handoff/current")).json()
        wrong = await device.post(
            "/testing/handoff/return", json={"password": "not-the-password"}
        )
        assert wrong.status_code == 401
        assert (await device.get("/users/me", headers=admin)).status_code == 401
        returned = await device.post(
            "/testing/handoff/return", json={"password": "admin123"}
        )
        assert returned.status_code == 200, returned.text
        assert returned.json()["attempt_id"] == aid
        fresh = headers(returned.json())
        assert (await device.get("/users/me", headers=fresh)).status_code == 200
        profile = await device.get(f"/testing/attempts/{aid}", headers=fresh)
        assert profile.json()["calculation"]["scales"][0]["raw"] == 1
        # Closing never revalidates the old staff token family or restricted cookie.
        assert (await device.get("/users/me", headers=admin)).status_code == 401
        assert (
            await device.post(
                "/auth/refresh",
                json={"refresh_token": authenticated_user["refresh_token"]},
            )
        ).status_code == 401
        device.cookies.set("psy_test_session", old_cookie, path="/testing/handoff")
        assert (await device.get("/testing/handoff/current")).status_code == 401
        assert (
            await device.post("/testing/handoff/return", json={"password": "admin123"})
        ).status_code == 401


@pytest.mark.asyncio
async def test_handoff_requires_owner_cookie_and_rate_limits_return(
    app, client, authenticated_user, authenticated_respondent, respondent_user, session
):
    admin = headers(authenticated_user)
    aid = await prepare(client, admin, respondent_user)
    assert (
        await client.post(
            f"/testing/attempts/{aid}/handoff",
            headers=headers(authenticated_respondent),
        )
    ).status_code == 403
    assert (await client.get("/testing/handoff/current")).status_code == 401
    async with AsyncClient(
        transport=ASGITransport(app), base_url="http://test"
    ) as device:
        assert (
            await device.post(f"/testing/attempts/{aid}/handoff", headers=admin)
        ).status_code == 200
        for _ in range(3):
            assert (
                await device.post("/testing/handoff/return", json={"password": "wrong"})
            ).status_code == 401
        assert (
            await device.post("/testing/handoff/return", json={"password": "admin123"})
        ).status_code == 429
        h = await session.scalar(
            select(QuestionnaireHandoff).where(
                QuestionnaireHandoff.attempt_id == UUID(aid)
            )
        )
        owner = await session.get(User, h.owner_id)
        owner.login_blocked_until = datetime.now(UTC) - timedelta(seconds=1)
        h.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        await session.commit()
        assert (await device.get("/testing/handoff/current")).status_code == 401
        # Password-protected staff recovery remains possible after testing expires.
        assert (
            await device.post("/testing/handoff/return", json={"password": "admin123"})
        ).status_code == 200


@pytest.mark.asyncio
async def test_psychologist_can_recover_screen_after_respondent_is_archived(
    app, client, authenticated_user, respondent_user, session
):
    admin = headers(authenticated_user)
    aid = await prepare(client, admin, respondent_user)
    async with AsyncClient(
        transport=ASGITransport(app), base_url="http://test"
    ) as device:
        assert (
            await device.post(f"/testing/attempts/{aid}/handoff", headers=admin)
        ).status_code == 200
        respondent_user.is_archived = True
        await session.commit()
        assert (await device.get("/testing/handoff/current")).status_code == 403
        assert (
            await device.post("/testing/handoff/return", json={"password": "admin123"})
        ).status_code == 200
        respondent_user.is_archived = False
        await session.commit()
