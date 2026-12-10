from datetime import timedelta
from uuid import uuid4

import pytest

from app.api.modules.testing.training import extras
from app.settings import TrainingFeedbackForm, get_config
from tests.api.modules.testing.test_questionnaires import headers


@pytest.mark.asyncio
async def test_topic_material_homework_and_verified_feedback(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    respondent_user,
    monkeypatch,
):
    admin, colleague, respondent = map(
        headers,
        (authenticated_user, authenticated_psychologist, authenticated_respondent),
    )
    today = extras.local_day()
    day = today - timedelta(days=2)
    topic = "Training " + uuid4().hex
    base = "/testing/training"
    who = str(respondent_user.id)
    plan = {
        "year": day.year,
        "unit": "QA",
        "topic": topic,
        "unit_minutes": 45,
        "planned_units": 2,
    }
    res = await client.post(base + "/plans", json=plan, headers=admin)
    assert res.status_code == 201, res.text
    pid = res.json()["id"]
    materials = f"{base}/plans/{pid}/materials"
    material = materials + "/" + str(uuid4())
    fields = {"kind": "note", "title": "Матеріал", "value": "Конспект"}
    for _ in range(2):
        res = await client.put(material, headers=admin, json=fields)
        assert res.status_code == 200, res.text
    assert len((await client.get(materials, headers=admin)).json()["items"]) == 1
    assert (await client.get(materials, headers=colleague)).status_code == 403
    assert (await client.get(materials, headers=respondent)).status_code == 403
    assert (
        await client.put(material, headers=admin, json={**fields, "value": "changed"})
    ).status_code == 409
    assert (
        await client.put(
            material,
            headers=admin,
            json={**fields, "kind": "link", "value": "javascript:alert(1)"},
        )
    ).status_code == 422
    res = await client.post(
        "/events",
        headers=admin,
        json={
            "date": day.isoformat(),
            "activity_type": "ppsp",
            "training_plan_id": pid,
            "content": topic,
            "status": "planned",
            "target_unit": "QA",
            "participant_ids": [who],
            "planned_count": 1,
        },
    )
    assert res.status_code == 201, res.text
    eid = res.json()["id"]
    url = base + "/sessions/" + eid
    data = (await client.get(url, headers=admin)).json()
    assert data["plan_id"] == pid and data["unit_minutes"] == 45
    assert data["attendance"][0]["invited"]
    task = url + "/homework/" + str(uuid4())
    assignment = {
        "description": "Заповнити щоденник",
        "deadline": day.isoformat(),
        "recipients": [who],
    }
    assert (
        await client.put(
            task, headers=admin, json={**assignment, "recipients": [str(uuid4())]}
        )
    ).status_code == 422
    for _ in range(2):
        res = await client.put(task, headers=admin, json=assignment)
        assert res.status_code == 200, res.text
    assert (await client.get(url + "/extra", headers=colleague)).status_code in (
        403,
        404,
    )
    info = (await client.get(url + "/extra", headers=admin)).json()
    assert (
        len(info["tasks"]) == 1 and info["tasks"][0]["people"][0]["status"] == "overdue"
    )
    mark = {"revision": 0, "completed": today.isoformat()}
    for _ in range(2):
        assert (await client.put(task + "/" + who, headers=admin, json=mark)).json()[
            "revision"
        ] == 1
    assert (
        await client.put(
            task + "/" + who, headers=admin, json={**mark, "completed": day.isoformat()}
        )
    ).status_code == 409
    info = (await client.get(url + "/extra", headers=admin)).json()
    assert info["tasks"][0]["people"][0]["status"] == "late"
    record = {
        "revision": 0,
        "plan_id": pid,
        "unit": "QA",
        "topic": topic,
        "unit_minutes": 45,
        "planned_units": 1,
        "actual_units": 1,
        "location": topic + " Hall",
        "method": "Заняття",
        "leader_name": data["leader_name"],
        "leader_id": data["leader_id"],
        "attendance": [
            {"respondent_id": who, "status": "present", "credited_units": 0}
        ],
    }
    res = await client.put(url, headers=admin, json=record)
    assert res.status_code == 200, res.text
    assert res.json()["leader_id"] == data["leader_id"]
    inconsistent = await client.post(
        "/events/" + eid + "/complete", headers=admin, json={"actual_count": 0}
    )
    assert inconsistent.status_code == 422, inconsistent.text
    assert (
        await client.post(
            "/events/" + eid + "/complete", headers=admin, json={"actual_count": 1}
        )
    ).status_code == 200
    ratings = {
        "revision": 0,
        "source": "QA зразок",
        "lower": 1,
        "topic_counts": {"10": 1},
        "leader_counts": {},
    }
    assert (
        await client.put(url + "/feedback", headers=admin, json=ratings)
    ).status_code == 409
    cfg = get_config().model_copy(
        update={
            "training_feedback_form": TrainingFeedbackForm(
                reference=ratings["source"], scale_min=1, collection="unnamed"
            )
        }
    )
    monkeypatch.setattr(extras, "get_config", lambda: cfg)
    stale_form = await client.put(
        url + "/feedback", headers=admin, json={**ratings, "collection": "named"}
    )
    assert stale_form.status_code == 409
    invalid_count = await client.put(
        url + "/feedback", headers=admin, json={**ratings, "topic_counts": {"10": True}}
    )
    assert invalid_count.status_code == 422
    assert (
        await client.put(
            url + "/feedback",
            headers=admin,
            json={**ratings, "topic_counts": {"14": 1}},
        )
    ).status_code == 422
    assert (
        await client.put(
            url + "/feedback", headers=admin, json={**ratings, "topic_counts": {"9": 2}}
        )
    ).status_code == 422
    for _ in range(2):
        res = await client.put(
            url + "/feedback", headers=admin, json={**ratings, "collection": "unnamed"}
        )
        assert res.status_code == 200 and res.json()["revision"] == 1, res.text
    report = (
        await client.get(base + "/report", headers=admin, params={"year": day.year})
    ).json()
    topic_rating = next(v for v in report["feedback"] if v["name"] == topic)
    assert (topic_rating["mean"], topic_rating["count"]) == (10, 1)
    assert any(
        v["mean"] is None and v["count"] == 0
        for v in report["feedback"]
        if v["aspect"] == "leader"
    )
    assert (
        next(v for v in report["locations"] if v["name"] == record["location"])[
            "people"
        ]
        == 1
    )
    cfg.training_extras_enabled = False
    assert (await client.put(task, headers=admin, json=assignment)).status_code == 409
    info = (await client.get(url + "/extra", headers=admin)).json()
    assert not info["can_write"] and info["feedback"]["collection"] == "unnamed"
