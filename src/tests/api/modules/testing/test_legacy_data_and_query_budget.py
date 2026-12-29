from uuid import uuid4

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.modules.testing.enums import MethodicCategory
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.models import Methodic
from app.api.modules.testing.workflow.models import Assessment, AssessmentItem
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork


@pytest.mark.asyncio
async def test_attempt_page_batches_references_with_a_fixed_query_budget(engine, user):
    async with AsyncSession(engine, expire_on_commit=False) as db:
        actor = await db.get(User, user.id)
        person = User(
            username="data-review-" + uuid4().hex,
            password="unused",
            role=UserRole.respondent,
            is_active=True,
        )
        colleague = User(
            username="partial-set-" + uuid4().hex,
            password="unused",
            role=UserRole.psychologist,
            is_active=True,
        )
        methodic = Methodic(
            name="Data audit fixture", category=MethodicCategory("custom")
        )
        db.add_all([person, colleague, methodic])
        await db.flush()
        versions = []
        for i in range(10):
            version = QuestionnaireVersion(
                methodic_id=methodic.id,
                code="audit-" + uuid4().hex,
                version="1",
                title=f"Audit {i}",
                status="published",
                source="synthetic",
                checksum="0" * 64,
                content={
                    "instructions": "Fixture",
                    "questions": [
                        {
                            "id": "1",
                            "text": "Fixture",
                            "options": [
                                {"value": "yes", "label": "Yes"},
                                {"value": "no", "label": "No"},
                            ],
                        }
                    ],
                },
                scoring={"engine": "weighted_sum_v1", "scales": []},
                warnings=[],
            )
            db.add(version)
            versions.append(version)
        await db.flush()
        attempts = [
            QuestionnaireAttempt(
                version_id=version.id,
                respondent_id=person.id,
                assigned_by_id=actor.id,
                request_id=uuid4(),
                activity_type="ppv",
                status="assigned",
                answers={},
            )
            for version in versions
        ]
        attempts[0].assigned_by_id = colleague.id
        assessment = Assessment(
            owner_id=actor.id,
            respondent_id=person.id,
            request_id=uuid4(),
            name="Synthetic assessment",
            activity_type="ppv",
            specification={},
        )
        db.add_all([*attempts, assessment])
        await db.flush()
        db.add_all(
            [
                AssessmentItem(
                    assessment_id=assessment.id, position=i, attempt_id=attempt.id
                )
                for i, attempt in enumerate(attempts[:2])
            ]
        )
        await db.commit()
        actor_id, person_id = actor.id, person.id
        assessment_id = assessment.id
        colleague_id, visible_attempt_id = colleague.id, attempts[0].id
    async with AsyncSession(engine, expire_on_commit=False) as db:
        actor = await db.get(User, actor_id)
        queries = []

        def count_query(conn, cursor, statement, parameters, context, executemany):
            if statement.lstrip().upper().startswith("SELECT"):
                queries.append(statement)

        event.listen(engine.sync_engine, "before_cursor_execute", count_query)
        try:
            result = await QuestionnaireService(UnitOfWork(db)).list(
                actor, respondent_id=person_id
            )
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", count_query)
        assert len(queries) == 5
        assert sum("assessment_items" in query for query in queries) == 1
        assert result["total"] == 10
        assert {item["title"] for item in result["items"]} == {
            f"Audit {i}" for i in range(10)
        }
        for item in result["items"]:
            assert item["respondent_id"] == person_id
            assert item["total"] == 1 and item["answered"] == 0
            assert "calculation" not in item and "scoring" not in item
        assert {
            item["title"]: item["assessment"]
            for item in result["items"]
            if "assessment" in item
        } == {
            title: {"id": assessment_id, "name": "Synthetic assessment"}
            for title in ("Audit 0", "Audit 1")
        }
        colleague = await db.get(User, colleague_id)
        limited = await QuestionnaireService(UnitOfWork(db)).list(
            colleague, respondent_id=person_id
        )
        assert [item["id"] for item in limited["items"]] == [visible_attempt_id]
        assert "assessment" not in limited["items"][0]


@pytest.mark.asyncio
async def test_legacy_result_interview_repeat_certificate_and_protocol_roundtrip(
    client, authenticated_user, respondent_user
):
    headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    person = str(respondent_user.id)

    async def create(path, payload):
        response = await client.post("/testing/" + path, headers=headers, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    methodic = await create(
        "methodics",
        {
            "name": "Legacy data audit " + uuid4().hex,
            "category": "custom",
            "scales": ["А", "Застаріла шкала"],
        },
    )
    result_body = {
        "respondent_id": person,
        "methodic_id": methodic["id"],
        "event_id": None,
        "test_date": "2020-01-02",
        "activity_type": "ppv",
        "scale_results": {
            "А": "0",
            "Застаріла шкала": "-2",
            "Текстовий показник": "Збережений опис",
        },
        "is_valid": False,
        "notes": "Початкові спостереження",
    }
    result = await create("results", result_body)
    invalid = await client.get(
        "/testing/results",
        headers=headers,
        params={
            "respondent_id": person, "methodic_id": methodic["id"],
            "invalid_only": True, "page_size": 1,
        },
    )
    assert invalid.json()["total"] == 1
    assert invalid.json()["items"][0]["id"] == result["id"]
    interview_body = {
        "respondent_id": person,
        "event_id": None,
        "interview_date": "2020-01-02",
        "activity_type": "ppv",
        "questions": "Оригінальні запитання",
        "observations": "Оригінальні спостереження",
        "conclusion": "Оригінальний висновок",
    }
    interview = await create("interviews", interview_body)
    certificate_body = {
        "respondent_id": person,
        "event_id": None,
        "interview_id": interview["id"],
        "certificate_date": "2020-01-03",
        "basis_and_purpose": "Підстави",
        "psychological_portrait": "Портрет",
        "contraindications": "Протипоказання",
        "verdict": "recommended_with_conditions",
        "recommended_activity": "Вид діяльності",
        "legal_reference": "Реквізити джерела",
        "recommendations": "Рекомендації",
        "is_repeat": False,
        "previous_certificate_id": None,
        "commission_decision": None,
    }
    previous = await create("certificates", certificate_body)
    certificate_body.update(
        certificate_date="2021-01-03",
        is_repeat=True,
        previous_certificate_id=previous["id"],
        commission_decision="Реквізити рішення комісії",
    )
    certificate = await create("certificates", certificate_body)
    items = {
        name: {"present": i % 2 == 0, "note": f"Примітка {i}"}
        for i, name in enumerate(
            (
                "referral",
                "consent",
                "autobiography",
                "questionnaire",
                "certificate_copy",
                "test_materials",
                "interview_protocol",
                "supervision_form",
                "other_materials",
            )
        )
    }
    protocol_body = {
        "respondent_id": person,
        "certificate_id": certificate["id"],
        "protocol_date": "2021-01-03",
        "items": items,
        "media_file_name": "synthetic-recording.mp4",
        "media_computer_number": "DEMO-001",
        "additional_info": "Додаткова інформація",
    }
    protocol = await create("protocols", protocol_body)
    # Changing the live catalog must not rewrite a previously stored manual result.
    response = await client.patch(
        "/testing/methodics/" + methodic["id"],
        headers=headers,
        json={"is_active": False, "scales": []},
    )
    assert response.status_code == 200, response.text
    response = await client.patch(
        "/testing/results/" + result["id"],
        headers=headers,
        json={"notes": "Оновлені спостереження"},
    )
    assert response.status_code == 200, response.text
    result_body["notes"] = "Оновлені спостереження"
    for path, obj, expected in (
        ("results", result, result_body),
        ("interviews", interview, interview_body),
        ("certificates", certificate, certificate_body),
        ("protocols", protocol, protocol_body),
    ):
        response = await client.get(f"/testing/{path}/{obj['id']}", headers=headers)
        assert response.status_code == 200, response.text
        actual = response.json()
        assert actual["respondent"]["id"] == person
        for key, value in expected.items():
            if key not in ("respondent_id", "methodic_id"):
                assert actual[key] == value, (path, key)
        history = await client.get(
            f"/testing/{path}/{obj['id']}/history", headers=headers
        )
        assert history.status_code == 200 and history.json()
    dossier = await client.get(
        f"/testing/respondents/{person}/dossier", headers=headers
    )
    assert dossier.status_code == 200, dossier.text
    data = dossier.json()
    stored = next(row for row in data["test_results"] if row["id"] == result["id"])
    assert (
        stored["scale_results"] == result_body["scale_results"]
        and stored["is_valid"] is False
    )
    stored_certificate = next(
        row for row in data["certificates"] if row["id"] == certificate["id"]
    )
    assert stored_certificate["previous_certificate"]["id"] == previous["id"]
    assert stored_certificate["interview"]["id"] == interview["id"]
    stored_protocol = next(
        row for row in data["protocols"] if row["id"] == protocol["id"]
    )
    assert (
        stored_protocol["items"] == items
        and stored_protocol["certificate"]["id"] == certificate["id"]
    )


@pytest.mark.asyncio
async def test_records_cannot_be_linked_to_another_respondent(
    client, authenticated_user, respondent_user
):
    headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
    first = str(respondent_user.id)
    other_response = await client.post(
        "/users",
        headers=headers,
        json={
            "username": f"link-qa-{uuid4().hex}",
            "password": "Test-user",
            "role": "respondent",
        },
    )
    assert other_response.status_code == 201
    second = other_response.json()["id"]
    day = "2026-07-12"
    event = await client.post(
        "/events",
        headers=headers,
        json={"respondent_id": first, "date": day, "activity_type": "ppv"},
    )
    eid = event.json()["id"]
    wrong_event = await client.post(
        "/testing/interviews",
        headers=headers,
        json={"respondent_id": second, "event_id": eid, "interview_date": day},
    )
    assert wrong_event.status_code == 422
    interview = await client.post(
        "/testing/interviews",
        headers=headers,
        json={"respondent_id": first, "event_id": eid, "interview_date": day},
    )
    assert interview.status_code == 201
    wrong_interview = await client.post(
        "/testing/certificates",
        headers=headers,
        json={
            "respondent_id": second,
            "interview_id": interview.json()["id"],
            "certificate_date": day,
            "verdict": "recommended_with_conditions",
        },
    )
    assert wrong_interview.status_code == 422
    own = await client.post(
        "/testing/certificates",
        headers=headers,
        json={
            "respondent_id": first,
            "interview_id": interview.json()["id"],
            "certificate_date": day,
            "verdict": "recommended_with_conditions",
        },
    )
    assert own.status_code == 201
    protocol = await client.post(
        "/testing/protocols",
        headers=headers,
        json={"respondent_id": second, "protocol_date": day},
    )
    assert protocol.status_code == 201
    path = "/testing/protocols/" + protocol.json()["id"]
    wrong_certificate = await client.patch(
        path, headers=headers, json={"certificate_id": own.json()["id"]}
    )
    assert wrong_certificate.status_code == 422
    assert (await client.get(path, headers=headers)).json()["certificate_id"] is None
