from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import select

from app.api.modules.events.models import Event, EventParticipant
from app.api.modules.testing.interactive import handoff
from app.api.modules.testing.interactive.models import QuestionnaireHandoff
from app.api.modules.users.models import User
from app.settings import get_config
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
@pytest.mark.parametrize(
    ("activity", "cache_available", "worklist"),
    [
        ("screening", True, None),
        ("aid", True, None),
        ("aid", False, None),
        ("screening", True, "/questionnaires?attempt_status=assigned&attempt_q=demo"),
        ("screening", True, "//example.invalid/questionnaires"),
    ],
)
async def test_supervised_session_revokes_staff_tokens_and_unlocks_only_with_password(
    app, client, session, user, authenticated_user, respondent_user,
    activity, cache_available, worklist, monkeypatch,
):
    admin = headers(authenticated_user)
    named_visit = activity == "aid"
    stored = {}
    reads = []

    class CalendarCache:
        async def __aenter__(self):
            if not cache_available:
                raise RedisConnectionError("test cache unavailable")
            return self

        async def __aexit__(self, *_):
            pass

        async def set(self, key, value, *, ex):
            assert ex == handoff.CALENDAR_TTL
            stored[key] = value

        async def getdel(self, key):
            reads.append(key)
            return stored.pop(key, None)

    monkeypatch.setattr(handoff, "calendar_store", lambda _: CalendarCache())
    if named_visit:
        monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    event = Event(
        date=date.today(),
        activity_type=activity,
        psychologist_id=user.id,
        created_by_id=user.id,
        respondent_id=respondent_user.id if named_visit else None,
        participants=[] if named_visit else [EventParticipant(user_id=respondent_user.id)],
    )
    session.add(event)
    await session.commit()
    vid, _ = await version(client, admin)
    await client.post(
        f"/testing/questionnaires/{vid}/status",
        headers=admin,
        json={"status": "published"},
    )
    request = {
        "version_id": vid,
        "respondent_id": str(respondent_user.id),
        "event_id": str(event.id),
        "request_id": str(uuid4()),
    }
    initial = await client.post("/testing/attempts", json=request, headers=admin)
    assert initial.status_code == 201, initial.text
    aid = initial.json()["id"]
    replay = await client.post("/testing/attempts", json=request, headers=admin)
    assert replay.json()["id"] == aid
    assert "screening_source" not in initial.json()
    async with AsyncClient(
        transport=ASGITransport(app), base_url="http://test"
    ) as device:
        route = "/planning?activity=aid"
        planning_view = {"cursor": event.date.isoformat(), "search": "Навчальний фільтр"}
        valid_worklist = bool(worklist and worklist.startswith("/questionnaires"))
        launched = await device.post(
            f"/testing/attempts/{aid}/handoff",
            headers=admin,
            json={"staff_return": worklist} if worklist else {
                "calendar_return": route, "planning_view": planning_view,
            },
        )
        assert launched.status_code == 200, launched.text
        cookie = launched.headers["set-cookie"]
        assert (
            "HttpOnly" in cookie
            and "SameSite=strict" in cookie
            and "Path=/testing/handoff" in cookie
        )
        old_cookie = device.cookies.get("psy_test_session")
        assert len(launched.headers.get_list("set-cookie")) == 1
        assert bool(stored) == ((named_visit or valid_worklist) and cache_available)
        assert "calendar_return" not in launched.json()
        assert "staff_return" not in launched.json()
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
        private_fields = {
            "calculation",
            "scoring",
            "respondent_id",
            "respondent_name",
            "assigned_by_name",
            "event_id",
            "screening_source",
            "calendar_return",
            "planning_view",
            "care_visit_id",
            "staff_return",
        }
        assert not private_fields & current.json().keys()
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
        assert not private_fields & submitted.json().keys()
        replay = await device.post("/testing/handoff/submit", json={"revision": revision})
        assert replay.status_code == 200 and replay.json() == submitted.json()
        assert (await device.get("/testing/handoff/current")).json() == submitted.json()
        assert "answers" not in submitted.json()
        wrong = await device.post(
            "/testing/handoff/return", json={"password": "not-the-password"}
        )
        assert wrong.status_code == 401
        assert "calendar_return" not in wrong.json()
        assert "staff_return" not in wrong.json()
        assert not reads
        assert (await device.get("/users/me", headers=admin)).status_code == 401
        returned = await device.post(
            "/testing/handoff/return", json={"password": "admin123"}
        )
        assert returned.status_code == 200, returned.text
        assert returned.json()["attempt_id"] == aid
        assert "screening_source" not in returned.json()
        assert not stored
        if named_visit and cache_available:
            assert returned.json()["calendar_return"] == route
            assert returned.json()["care_visit_id"] == str(event.id)
            assert returned.json()["planning_view"] == planning_view
            assert len(reads) == 1
        else:
            assert "calendar_return" not in returned.json()
        if valid_worklist:
            assert returned.json()["staff_return"] == worklist
        else:
            assert "staff_return" not in returned.json()
        fresh = headers(returned.json())
        assert (await device.get("/users/me", headers=fresh)).status_code == 200
        profile = await device.get(f"/testing/attempts/{aid}", headers=fresh)
        assert profile.json()["calculation"]["scales"][0]["raw"] == 1
        if named_visit:
            assert profile.json()["care_visit_id"] == str(event.id)
        if not named_visit:
            assert profile.json()["screening_source"] == {
                "event_id": str(event.id),
                "respondent_id": str(respondent_user.id),
                "date": event.date.isoformat(),
            }
            await session.delete(event.participants[0])
            await session.commit()
            profile = await device.get(f"/testing/attempts/{aid}", headers=fresh)
            assert profile.json()["screening_source"] is None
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
