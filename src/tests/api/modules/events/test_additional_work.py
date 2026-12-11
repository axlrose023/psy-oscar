from uuid import uuid4

from app.api.modules.users.enums import UserRole
from tests.fixtures.users.admin import _create_user


async def test_complete_additional_work_atomically_and_report_only_the_performer(
    client, uow, authenticated_psychologist, respondent_user
):
    worker = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    recipient = await _create_user(
        uow, "recipient-extra", "test-extra", UserRole.psychologist
    )
    account = await client.post(
        "/auth/login", json={"username": recipient.username, "password": "test-extra"}
    )
    receiver = {"Authorization": "Bearer " + account.json()["access_token"]}
    day = "2036-05-21"
    created = await client.post(
        "/events",
        headers=worker,
        json={
            "date": day,
            "activity_type": "other",
            "status": "planned",
            "content": "Навчальний приклад",
            "planned_count": 8,
        },
    )
    created.raise_for_status()
    event = created.json()
    path = "/events/" + event["id"]
    details = {"kind": "supervision", "source": "Журнал роботи", "minutes": 45}
    done = {
        "command_id": str(uuid4()),
        "expected_revision": event["schedule_revision"],
        "extra_work": details,
        "specialist_recipient_id": str(recipient.id),
        "result": "Зустріч проведено.",
        "actual_count": 6,
    }
    bad = await client.post(
        path + "/complete",
        headers=worker,
        json={
            **done,
            "specialist_recipient_id": str(respondent_user.id),
        },
    )
    assert bad.status_code == 422
    original = (await client.get(path, headers=worker)).json()
    assert original["status"] == "planned" and original["extra_work"] is None
    for _ in range(2):
        result = await client.post(path + "/complete", headers=worker, json=done)
        result.raise_for_status()
    owner = (await client.get(path, headers=worker)).json()
    assert owner["extra_work"] == details and owner["actual_count"] == 6
    assert owner["result"] == done["result"] and owner["specialist_recipient_name"]
    restricted = (await client.get(path, headers=receiver)).json()
    assert (
        restricted["calendar_only"] and restricted["received_subtype"] == "supervision"
    )
    assert (
        restricted["extra_work"] is None
        and restricted["content"] is None
        and restricted["result"] is None
    )
    assert (await client.get(path + "/history", headers=receiver)).status_code == 403
    assert (
        await client.patch(path, headers=receiver, json={"actual_count": 7})
    ).status_code == 403
    corrected = {
        "command_id": str(uuid4()),
        "expected_revision": owner["schedule_revision"],
        "extra_work": {**details, "minutes": 75},
        "actual_count": 5,
        "correction_reason": "Звірено журнал",
    }
    for _ in range(2):
        response = await client.patch(path, headers=worker, json=corrected)
        response.raise_for_status()
    changes = (await client.get(path + "/history", headers=worker)).json()
    (before,) = [
        r["schedule_change"]["details"]["before"]
        for r in changes
        if "Звірено журнал" in r["description"]
    ]
    assert before["attendance"] == 6 and before["additional_work"]["minutes"] == 45

    async def report(headers):
        res = await client.post(
            "/reports/preview",
            headers=headers,
            json={
                "start": "2036-01-01",
                "end": "2036-12-31",
                "scope": "psychologist",
                "sections": ["events"],
                "direction": "other",
            },
        )
        res.raise_for_status()
        return res.json()

    first = await report(worker)
    (row,) = first["rows"]["events"]
    assert row["id"] == event["id"] and row["attendance"] == 5 and row["minutes"] == 75
    assert first["people"] == 0
    assert {line["formatted_amount"] for line in first["workload"]["lines"]} == {
        "1 захід",
        "1,25 год",
        "5 відвідувань",
    }
    assert {(line["unit"], line["amount"]) for line in first["workload"]["lines"]} == {
        ("заходів", 1),
        ("год", 1.25),
        ("відвідувань", 5),
    }
    assert (await report(receiver))["rows"]["events"] == []


async def test_unclassified_additional_work_keeps_unknown_attendance_and_history(
    client, authenticated_psychologist
):
    headers = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    for kind in ("other", "screening"):
        response = await client.post(
            "/events",
            headers=headers,
            json={
                "activity_type": kind,
                "date": "2035-02-01",
                "status": "planned",
                "actual_count": 4,
            },
        )
        response.raise_for_status()
        path = "/events/" + response.json()["id"]
        if kind != "other":
            assert (
                await client.post(
                    path + "/complete", headers=headers, json={"extra_work": None}
                )
            ).status_code == 422
            continue
        r = await client.post(
            path + "/complete", headers=headers, json={"actual_count": None}
        )
        r.raise_for_status()
        assert r.json()["actual_count"] is None and r.json()["extra_work"] is None
        rows = (await client.get(path + "/history", headers=headers)).json()
        (change,) = [
            row["schedule_change"]["details"]
            for row in rows
            if row["event_type"] == "completed"
        ]
        assert (
            change["before"]["attendance"] == 4
            and change["after"]["attendance"] is None
        )
