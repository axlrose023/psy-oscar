from datetime import timedelta

from app.api.common.dates import kyiv_day
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import PsychologyUnit, StaffPosting
from tests.fixtures.users.admin import _create_user


async def test_unit_calendar_discloses_only_scheduling_data_and_filters_before_pagination(
    client, uow, psychologist_user, authenticated_psychologist, authenticated_user
):
    viewer = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    admin = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    colleague = await _create_user(
        uow, "calendar-peer", "unit-test-only", UserRole.psychologist
    )
    unit = PsychologyUnit(name="Навчальна служба")
    uow.session.add(unit)
    await uow.session.flush()
    day = kyiv_day() + timedelta(days=1)
    for person in (colleague, psychologist_user):
        uow.session.add(
            StaffPosting(
                user_id=person.id,
                unit_id=unit.id,
                authority="member",
                start_date=kyiv_day(),
                basis="Навчання",
            )
        )
    await uow.commit()
    entries = []
    for activity in ("ppsp", "aid", "other"):
        response = await client.post(
            "/events",
            json={
                "activity_type": activity,
                "date": day.isoformat(),
                "content": "Приватний запис",
                "respondent_name": "Навчальна особа",
                "target_unit": "Підрозділ А",
                "psychologist_id": str(colleague.id),
                "status": "planned",
            },
            headers=admin,
        )
        assert response.status_code == 201, response.text
        entries.append(response.json()["id"])
    args = [
        ("calendar_scope", "unit"),
        ("activity_types", "ppsp"),
        ("activity_types", "other"),
        ("page_size", "1"),
        ("statuses", "planned"),
        ("unit", "Підрозділ А"),
    ]
    data = (await client.get("/events", params=args, headers=viewer)).json()
    assert data["total"] == 2
    second = (
        await client.get("/events", params=args + [("page", "2")], headers=viewer)
    ).json()
    assert {data["items"][0]["id"], second["items"][0]["id"]} == {
        entries[0],
        entries[2],
    }
    single = (await client.get("/events/" + entries[0], headers=viewer)).json()
    assert (
        single["calendar_only"]
        and single["content"] is None
        and single["respondent_name"] is None
    )
    assert (
        await client.get(
            "/events", params=args + [("search", "Приватний")], headers=viewer
        )
    ).json()["total"] == 0
    assert (
        await client.get("/events/" + entries[0] + "/history", headers=viewer)
    ).status_code == 403


async def test_accounting_correction_keeps_revision_and_historical_amount(
    client, authenticated_psychologist
):
    from uuid import uuid4

    headers = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    detail = {"kind": "stress_group", "source": "Журнал", "minutes": 50}
    event = (
        await client.post(
            "/events",
            json={
                "date": kyiv_day().isoformat(),
                "activity_type": "other",
                "status": "planned",
                "extra_work": detail,
            },
            headers=headers,
        )
    ).json()
    path = "/events/" + event["id"]
    done = await client.post(
        path + "/complete", json={"actual_count": 8}, headers=headers
    )
    assert done.status_code == 200
    cmd = {
        "actual_count": 9,
        "correction_reason": "Звірено журнал",
        "command_id": str(uuid4()),
        "expected_revision": done.json()["schedule_revision"],
    }
    for _ in range(2):
        result = await client.patch(path, json=cmd, headers=headers)
        assert result.status_code == 200 and result.json()["actual_count"] == 9
    assert (
        await client.patch(
            path, json={**cmd, "command_id": str(uuid4())}, headers=headers
        )
    ).status_code == 409
    assert any(
        "Звірено журнал" in row["description"]
        for row in (await client.get(path + "/history", headers=headers)).json()
    )


async def test_planned_unit_studies_visible_before_collection_without_named_events(
    client, uow, authenticated_psychologist
):
    viewer = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    named = await _create_user(
        uow, "screen-person", "unit-test-only", UserRole.respondent
    )
    ids = set()
    for activity, extra, belongs in (
        ("screening", {}, True),
        ("spd", {}, True),
        ("screening", {"respondent_id": str(named.id)}, False),
        ("screening", {"participant_ids": [str(named.id)]}, False),
        ("screening", {"respondent_name": "Архівна особа"}, False),
        ("screening", {"target_unit": "  "}, False),
        ("ppsp", {}, False),
    ):
        result = await client.post(
            "/events",
            headers=viewer,
            json={
                "date": kyiv_day().isoformat(),
                "target_unit": "Навчальний підрозділ",
                "activity_type": activity,
                "status": "planned",
                **extra,
            },
        )
        assert result.status_code == 201, result.text
        if belongs:
            ids.add(result.json()["id"])
    query = {"object_kind": "group", "page_size": 1}
    found = set()
    for page in (1, 2):
        result = await client.get(
            "/events", headers=viewer, params={**query, "page": page}
        )
        assert result.status_code == 200 and result.json()["total"] == 2, result.text
        found.add(result.json()["items"][0]["id"])
    assert found == ids


async def test_screening_draft_with_paper_protocol_retains_its_group_context(
    client, authenticated_psychologist, respondent_user
):
    viewer = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    day = kyiv_day().isoformat()
    created = await client.post(
        "/events",
        headers=viewer,
        json={
            "date": day,
            "activity_type": "screening",
            "status": "draft",
            "target_unit": "Група",
        },
    )
    path = "/events/" + created.json()["id"]
    protocol = "/testing/group-studies/" + created.json()["id"]
    body = {
        "method": "climate",
        "planned": True,
        "unit": "Група",
        "starts": day,
        "ends": day,
        "basis": "План",
    }
    assert (await client.put(protocol, headers=viewer, json=body)).status_code == 200
    assert (await client.get(path, headers=viewer)).json()["can_delete_draft"] is False
    for changes in (
        {"activity_type": "other"},
        {"respondent_id": str(respondent_user.id)},
        {"target_unit": "Інша група"},
        {"participant_ids": [str(respondent_user.id)]},
    ):
        assert (
            await client.patch(path, headers=viewer, json=changes)
        ).status_code == 409
    assert (await client.delete(path, headers=viewer)).status_code == 409
    assert (
        await client.patch(path, headers=viewer, json={"status": "planned"})
    ).status_code == 200
    assert (await client.get(protocol, headers=viewer)).json()[0]["basis"] == "План"
