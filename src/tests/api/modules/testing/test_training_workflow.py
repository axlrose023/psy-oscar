from uuid import uuid4

import pytest

from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from tests.api.modules.testing.test_questionnaires import headers


@pytest.mark.asyncio
async def test_training_hours_attendance_plan_revisions_and_archive(
    client, authenticated_user, authenticated_respondent, respondent_user, session
):
    admin, resp = map(headers, [authenticated_user, authenticated_respondent])
    second = User(
        username="training-" + uuid4().hex,
        password=respondent_user.password,
        role=UserRole.respondent,
        is_active=True,
        last_name="Другий",
    )
    session.add(second)
    await session.commit()
    topic = "Тема " + uuid4().hex
    plan_body = {
        "year": 2026,
        "unit": "Тестовий підрозділ",
        "topic": topic,
        "planned_units": 4,
        "unit_minutes": 50,
    }
    plan = await client.post("/testing/training/plans", headers=admin, json=plan_body)
    assert plan.status_code == 201, plan.text
    assert (
        await client.post("/testing/training/plans", headers=admin, json=plan_body)
    ).status_code == 409
    event = await client.post(
        "/events",
        headers=admin,
        json={
            "date": "2026-03-17",
            "activity_type": "ppsp",
            "content": topic,
            "status": "planned",
            "target_unit": plan_body["unit"],
            "participant_ids": [str(respondent_user.id), str(second.id)],
            "planned_count": 2,
        },
    )
    assert event.status_code == 201, event.text
    eid = event.json()["id"]
    initial = await client.get(f"/testing/training/sessions/{eid}", headers=admin)
    assert initial.status_code == 200, initial.text
    assert len(initial.json()["attendance"]) == 2 and not initial.json()["recorded"]
    body = {
        "revision": 0,
        "plan_id": plan.json()["id"],
        "unit": plan_body["unit"],
        "topic": topic,
        "method": "Практичне заняття",
        "location": "Тестова зала",
        "leader_name": "Керівник " + uuid4().hex,
        "unit_minutes": 50,
        "planned_units": 2,
        "actual_units": 2,
        "attendance": [
            {
                "respondent_id": str(respondent_user.id),
                "status": "present",
                "credited_units": 2,
                "result": "Вправу виконано",
            },
            {
                "respondent_id": str(second.id),
                "status": "present",
                "credited_units": 1.5,
            },
        ],
    }
    invalid = {
        **body,
        "attendance": [
            {
                "respondent_id": str(respondent_user.id),
                "status": "absent",
                "credited_units": 2,
            }
        ],
    }
    assert (
        await client.put(
            f"/testing/training/sessions/{eid}", headers=admin, json=invalid
        )
    ).status_code == 422
    stored = await client.put(
        f"/testing/training/sessions/{eid}", headers=admin, json=body
    )
    assert stored.status_code == 200, stored.text
    assert stored.json()["revision"] == 1
    assert (
        await client.put(f"/testing/training/sessions/{eid}", headers=admin, json=body)
    ).status_code == 409
    assert (
        await client.get(f"/testing/training/sessions/{eid}", headers=resp)
    ).status_code == 403
    before = (
        await client.get(
            "/testing/training/report", headers=admin, params={"year": 2026}
        )
    ).json()
    assert (
        next(p for p in before["plans"] if p["id"] == plan.json()["id"])["actual"] == 0
    )
    assert (
        await client.post(
            f"/events/{eid}/complete", headers=admin, json={"actual_count": 2}
        )
    ).status_code == 200
    report = (
        await client.get(
            "/testing/training/report", headers=admin, params={"year": 2026}
        )
    ).json()
    row = next(p for p in report["plans"] if p["id"] == plan.json()["id"])
    assert row["actual"] == 2 and row["remaining"] == 2 and row["people"] == 2
    instructor = next(
        p for p in report["instructors"] if p["name"] == body["leader_name"]
    )
    assert (
        instructor["hours"] == 2
        and instructor["sessions"] == 1
        and instructor["people"] == 2
    )
    credits = {
        p["respondent_id"]: p for p in report["individuals"] if p["topic"] == topic
    }
    assert (
        credits[str(respondent_user.id)]["credited"] == 2
        and credits[str(second.id)]["credited"] == 1.5
    )
    assert credits[str(second.id)]["remaining"] == 2.5
    outside = (
        await client.get(
            "/testing/training/report",
            headers=admin,
            params={"year": 2026, "date_from": "2026-04-01", "date_to": "2026-04-30"},
        )
    ).json()
    assert not any(p["name"] == body["leader_name"] for p in outside["instructors"])
    assert (
        next(p for p in outside["plans"] if p["id"] == plan.json()["id"])["actual"] == 2
    )
    update = await client.put(
        f"/testing/training/plans/{plan.json()['id']}",
        headers=admin,
        json={**plan_body, "planned_units": 6, "revision": 0},
    )
    assert update.status_code == 200, update.text
    assert (
        await client.put(
            f"/testing/training/plans/{plan.json()['id']}",
            headers=admin,
            json={**plan_body, "revision": 0},
        )
    ).status_code == 409
    assert (
        await client.put(
            f"/testing/training/plans/{plan.json()['id']}",
            headers=admin,
            json={**plan_body, "topic": "Інша тема", "revision": 1},
        )
    ).status_code == 409
    assert (
        await client.post(f"/events/{eid}/archive", headers=admin, json={})
    ).status_code == 200
    archived = (
        await client.get(
            "/testing/training/report", headers=admin, params={"year": 2026}
        )
    ).json()
    assert (
        next(p for p in archived["plans"] if p["id"] == plan.json()["id"])["actual"]
        == 2
    )


@pytest.mark.asyncio
async def test_missing_hours_are_not_zero_and_uninvited_participant_is_rejected(
    client, authenticated_user, respondent_user
):
    admin = headers(authenticated_user)
    topic = "Без годин " + uuid4().hex
    plan = await client.post(
        "/testing/training/plans",
        headers=admin,
        json={"year": 2026, "unit": "Неповні дані", "topic": topic, "planned_units": 3},
    )
    event = await client.post(
        "/events",
        headers=admin,
        json={
            "date": "2026-03-18",
            "activity_type": "ppsp",
            "content": topic,
            "status": "draft",
            "participant_ids": [str(respondent_user.id)],
        },
    )
    eid = event.json()["id"]
    body = {
        "revision": 0,
        "plan_id": plan.json()["id"],
        "unit": "Неповні дані",
        "topic": topic,
        "method": "Тренінг",
        "location": "Зала",
        "leader_name": "Керівник",
        "planned_units": 2,
        "actual_units": None,
        "attendance": [
            {
                "respondent_id": str(respondent_user.id),
                "status": "present",
                "credited_units": None,
            }
        ],
    }
    alien = {
        **body,
        "attendance": [{"respondent_id": str(uuid4()), "status": "present"}],
    }
    assert (
        await client.put(f"/testing/training/sessions/{eid}", headers=admin, json=alien)
    ).status_code == 400
    assert (
        await client.put(f"/testing/training/sessions/{eid}", headers=admin, json=body)
    ).status_code == 200
    assert (await client.delete(f"/events/{eid}", headers=admin)).status_code == 409
    assert (
        await client.patch(f"/events/{eid}", headers=admin, json={"status": "planned"})
    ).status_code == 200
    assert (
        await client.post(
            f"/events/{eid}/complete", headers=admin, json={"actual_count": 1}
        )
    ).status_code == 200
    report = (
        await client.get(
            "/testing/training/report", headers=admin, params={"year": 2026}
        )
    ).json()
    row = next(p for p in report["plans"] if p["id"] == plan.json()["id"])
    assert row["missing_hours"] == 1 and row["remaining"] is None
    individual = next(p for p in report["individuals"] if p["topic"] == topic)
    assert individual["missing"] and individual["remaining"] is None
