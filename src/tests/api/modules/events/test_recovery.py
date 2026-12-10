import pytest


@pytest.mark.asyncio
async def test_recovery_private_record_is_atomic_and_counts_only_attendance(
    client, authenticated_user, authenticated_psychologist, respondent_user
):
    admin = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    psych = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    person = str(respondent_user.id)
    private = {
        "revision": 0,
        "method": "Групова зустріч",
        "observation": "Приватна нотатка",
    }
    response = await client.post(
        "/events",
        headers=psych,
        json={
            "activity_type": "recovery",
            "date": "2026-12-01",
            "status": "planned",
            "target_unit": "Навчальна група",
            "participant_ids": [person],
            "recovery": private,
        },
    )
    assert response.status_code == 201, response.text
    eid = response.json()["id"]
    general = "/events/" + eid
    profile = "/recovery/" + eid
    assert (await client.get(profile, headers=admin)).status_code == 403
    assert private["observation"] not in (await client.get(general, headers=psych)).text
    assert (
        await client.patch(general, headers=psych, json={"activity_type": "other"})
    ).status_code == 409
    completion = {
        "actual_count": 0,
        "recovery": {**private, "revision": 1, "confirmed": [person]},
    }
    assert (
        await client.post(general + "/complete", headers=psych, json=completion)
    ).status_code == 422
    assert (await client.get(general, headers=psych)).json()["status"] == "planned"
    completion["actual_count"] = 2
    for _ in range(2):
        done = await client.post(general + "/complete", headers=psych, json=completion)
        assert done.status_code == 200, done.text
    assert (await client.get(profile, headers=psych)).json()["full_roster"] is False
    correction = {**completion["recovery"], "revision": 2, "confirmed": []}
    assert (
        await client.put(profile, headers=psych, json=correction)
    ).status_code == 422
    changed = await client.put(
        profile, headers=psych, json={**correction, "reason": "Уточнення списку"}
    )
    assert changed.json()["revision"] == 3, changed.text
    assert (await client.post(general + "/archive", headers=psych)).status_code == 403
    assert (
        private["observation"]
        not in (await client.get(general + "/history", headers=psych)).text
    )
    report = await client.post(
        "/reports/preview",
        headers=psych,
        json={
            "scope": "psychologist",
            "start": "2026-12-01",
            "end": "2026-12-01",
            "sections": ["recovery"],
        },
    )
    assert report.status_code == 200, report.text
    assert private["observation"] not in report.text and eid in report.text


@pytest.mark.asyncio
async def test_single_recovery_attendance_updates_dossier_report_and_history(
    client, authenticated_user, user, respondent_user, monkeypatch
):
    from app.settings import get_config

    monkeypatch.setattr(get_config(), "care_leaders", frozenset([user.id]))
    headers = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    person = str(respondent_user.id)
    r = await client.post(
        "/events",
        headers=headers,
        json={
            "activity_type": "recovery",
            "date": "2033-09-14",
            "status": "planned",
            "respondent_id": person,
        },
    )
    r.raise_for_status()
    eid = r.json()["id"]
    profile = "/recovery/" + eid
    complete = await client.post(
        "/events/" + eid + "/complete",
        headers=headers,
        json={"actual_count": 1, "recovery": {"revision": 0, "method": "Зустріч"}},
    )
    assert complete.status_code == 200, complete.text
    path = "/recovery/people/" + person
    assert (await client.get(path, headers=headers)).json()["items"][0]["id"] == eid
    current = (await client.get(profile, headers=headers)).json()
    body = {
        **current["data"],
        "revision": current["revision"],
        "actual_count": 0,
        "reason": "Звірено присутність",
    }
    for _ in range(2):
        fix = await client.put(profile, headers=headers, json=body)
        assert fix.status_code == 200, fix.text
        assert fix.json()["revision"] == 2 and fix.json()["actual_count"] == 0
    assert (await client.get(path, headers=headers)).json()["items"] == []
    filters = {
        "scope": "centre",
        "start": "2033-09-14",
        "end": "2033-09-14",
        "sections": ["events", "recovery"],
    }
    report = (
        await client.post("/reports/preview", headers=headers, json=filters)
    ).json()
    assert (
        report["counts"]["recovery"] == 1
        and report["recovery_attendance"]["visits"] == 0
        and report["people"] == 0
    )
    monkeypatch.setattr(get_config(), "recovery_writes_enabled", False)
    assert not (await client.get("/recovery/options", headers=headers)).json()[
        "can_write"
    ]
    assert (await client.get(profile, headers=headers)).json()["revision"] == 2
    assert (await client.put(profile, headers=headers, json=body)).status_code == 409
