from datetime import timedelta
from uuid import uuid4

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.models import AdaptationPeriod
from app.api.modules.care.models import CarePlan
from app.api.modules.users.enums import UserRole
from app.api.modules.users.services import mandates
from tests.fixtures.users.admin import _create_user


async def test_two_subjects_separate_from_person_and_revoked_links(
    client,
    uow,
    psychologist_user,
    authenticated_psychologist,
    authenticated_user,
    assignment_head,
):
    person = (
        await _create_user(uow, "mandate-person", "only-for-test", UserRole.respondent)
    ).id
    initial = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    technical = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    successor = await _create_user(
        uow, "mandate-recipient", "only-for-test", UserRole.psychologist
    )
    token = (
        await client.post(
            "/auth/login",
            json={"username": successor.username, "password": "only-for-test"},
        )
    ).json()
    staff = {"Authorization": "Bearer " + token["access_token"]}
    day = kyiv_day()
    cmd = {
        "recipient_id": str(successor.id),
        "request_id": str(uuid4()),
        "expected_revision": 1,
        "start_date": day.isoformat(),
        "end_date": (day + timedelta(days=3)).isoformat(),
        "basis": "Заміна на час відпустки",
    }
    r = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": str(person),
            "psychologist_id": str(psychologist_user.id),
            "start_date": day.isoformat(),
            "scopes": ["pss"],
        },
    )
    assert r.status_code == 201, r.text
    plan = CarePlan(
        respondent_id=person,
        primary_id=psychologist_user.id,
        state="active",
        revision=1,
        details={"state": "active"},
    )
    period = AdaptationPeriod(
        respondent_id=person,
        psychologist_id=psychologist_user.id,
        revision=1,
        closed=False,
        basis="Навчання",
        first_contract=True,
        enrolled=day,
        history=[],
    )
    uow.session.add_all([plan, period])
    await uow.commit()
    plans = f"/assignments/mandates/plans/{plan.id}"
    periods = f"/assignments/mandates/periods/{period.id}"
    period_url = f"/adaptation/periods/{period.id}"
    plan_url = f"/care/plans/{plan.id}"
    history = f"/care/people/{person}"
    payload = {"request_id": str(uuid4()), "date": day.isoformat()}
    old_visit = (
        await client.post(history + "/visits", headers=initial, json=payload)
    ).json()["event_id"]
    assert (await client.post(plans, headers=technical, json=cmd)).status_code == 403
    assert (await client.get(plan_url, headers=staff)).status_code == 403
    issued = await client.post(plans, headers=assignment_head, json=cmd)
    assert issued.status_code == 200, issued.text
    assert (await client.post(plans, headers=assignment_head, json=cmd)).json()[
        "id"
    ] == issued.json()["id"]
    assert (await client.get(plan_url, headers=staff)).json()["primary_id"] == str(
        successor.id
    )
    assert (await client.get(history, headers=staff)).status_code == 403
    assert (
        await client.get(f"/care/visits/{old_visit}", headers=staff)
    ).status_code == 403
    assert (await client.get(period_url, headers=staff)).status_code == 403
    visit = await client.post(
        history + "/visits",
        headers=staff,
        json={**payload, "request_id": str(uuid4()), "plan_id": str(plan.id)},
    )
    assert visit.status_code == 200, visit.text
    direct = "/care/visits/" + visit.json()["event_id"]
    assert (await client.get(direct, headers=staff)).status_code == 200
    from tests.api.modules.testing.test_clinician_workflow import published

    version, _ = await published(client, technical)
    request = {
        "event_id": visit.json()["event_id"],
        "respondent_id": str(person),
        "version_id": version,
        "request_id": str(uuid4()),
    }
    assigned = await client.post("/testing/attempts", headers=staff, json=request)
    assert assigned.status_code == 201, assigned.text
    attempt = "/testing/attempts/" + assigned.json()["id"]
    assert (await client.get(attempt, headers=staff)).json()[
        "care_visit_id"
    ] == request["event_id"]
    assert (await client.get(attempt, headers=initial)).status_code == 404
    assert (await client.get(direct, headers=staff)).json()["testing"][0][
        "id"
    ] == assigned.json()["id"]
    assert (
        await client.delete(plans + "/" + issued.json()["id"], headers=assignment_head)
    ).status_code == 200
    assert (await client.get(direct, headers=staff)).status_code == 403
    assert (await client.get(plan_url, headers=staff)).status_code == 403
    assert (await client.get(attempt, headers=staff)).status_code == 404
    assert (
        await client.post("/testing/attempts", headers=staff, json=request)
    ).status_code == 404
    future = {
        **cmd,
        "request_id": str(uuid4()),
        "start_date": (day + timedelta(days=1)).isoformat(),
    }
    scheduled = await client.post(periods, headers=assignment_head, json=future)
    assert scheduled.status_code == 200 and scheduled.json()["applied_at"] is None, (
        scheduled.text
    )
    assert (await client.get(period_url, headers=staff)).status_code == 403
    assert (await client.get(period_url, headers=initial)).status_code == 200


async def test_pending_mandate_rechecks_revision_and_later_applies_once(
    uow, user, respondent_user, psychologist_user, monkeypatch
):
    from app.settings import get_config

    monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    successor = await _create_user(
        uow, "period-successor", "only-for-test", UserRole.psychologist
    )
    day = kyiv_day()
    period = AdaptationPeriod(
        respondent_id=respondent_user.id,
        psychologist_id=psychologist_user.id,
        revision=1,
        closed=False,
        basis="Навчання",
        first_contract=True,
        enrolled=day,
        history=[],
    )
    uow.session.add(period)
    await uow.commit()
    tomorrow = day + timedelta(days=1)
    command = mandates.MandateRequest(
        recipient_id=successor.id,
        request_id=uuid4(),
        expected_revision=1,
        start_date=tomorrow,
        end_date=tomorrow,
        basis="Заміна",
    )
    scheduled = await mandates.issue(uow, "periods", period.id, command, user)
    period.revision += 1
    await uow.commit()
    monkeypatch.setattr(mandates, "kyiv_day", lambda: tomorrow)
    await mandates.apply_due(uow)
    failed = await uow.session.get(mandates.ProfessionalMandate, scheduled["id"])
    assert (
        failed.review_reason
        and not failed.applied_at
        and period.psychologist_id == psychologist_user.id
    )
    monkeypatch.setattr(mandates, "kyiv_day", lambda: day)
    await mandates.issue(
        uow,
        "periods",
        period.id,
        command.model_copy(update={"expected_revision": 2, "request_id": uuid4()}),
        user,
    )
    monkeypatch.setattr(mandates, "kyiv_day", lambda: tomorrow)
    await mandates.apply_due(uow)
    await mandates.apply_due(uow)
    assert (
        period.psychologist_id == successor.id
        and period.revision == 3
        and len(period.history) == 1
    )
    assert await mandates.active_grant(uow.session, period, successor)
    assert not await mandates.active_grant(
        uow.session, period, successor, on=tomorrow + timedelta(days=1)
    )


async def test_unfinished_contact_protects_same_day_handover_and_card_archive(
    client,
    uow,
    user,
    psychologist_user,
    authenticated_psychologist,
    authenticated_user,
    monkeypatch,
):
    from app.settings import get_config

    person = await _create_user(
        uow, "work-guard-person", "test-only", UserRole.respondent
    )
    successor = await _create_user(
        uow, "work-guard-next", "test-only", UserRole.psychologist
    )
    monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    admin = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    psych = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    pid = str(person.id)
    data = {
        "respondent_id": pid,
        "psychologist_id": str(psychologist_user.id),
        "start_date": str(kyiv_day()),
        "scopes": ["pss"],
    }
    initial = await client.post("/assignments", headers=admin, json=data)
    assert initial.status_code == 201
    visit = await client.post(
        f"/care/people/{pid}/visits",
        headers=psych,
        json={"request_id": str(uuid4()), "date": str(kyiv_day())},
    )
    detail = visit.json()
    record = "/care/visits/" + detail["event_id"]
    draft = await client.put(
        record,
        headers=psych,
        json={
            "revision": detail["revision"],
            "notes": {**detail["notes"], "observation": "Навчальна нотатка"},
        },
    )
    assert draft.status_code == 200, draft.text
    change = {**data, "psychologist_id": str(successor.id), "reason": "Навчальна зміна"}
    conflict = await client.post("/assignments", headers=admin, json=change)
    assert conflict.status_code == 409 and "unfinished_work" in conflict.text
    blocked = await client.post(f"/users/{pid}/archive", headers=admin)
    assert blocked.status_code == 409, blocked.text
    open_work = (await client.get(f"/users/{pid}/open-work", headers=admin)).json()
    assert [row["href"] for row in open_work["items"]] == [record]
    done = await client.put(
        record,
        headers=psych,
        json={
            "revision": draft.json()["revision"],
            "complete": True,
            "notes": {**draft.json()["notes"], "conclusion": "Зустріч завершено"},
        },
    )
    assert done.status_code == 200, done.text
    assert (
        await client.post("/assignments", headers=admin, json=change)
    ).status_code == 201
    assert (
        await client.post(f"/users/{pid}/archive", headers=admin)
    ).status_code == 200
    assert (await client.get(record, headers=psych)).status_code == 403
