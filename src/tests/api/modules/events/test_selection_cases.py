import base64
from datetime import date, timedelta
from io import BytesIO
from types import SimpleNamespace
from uuid import UUID, uuid4
from zipfile import ZipFile

import pytest
from sqlalchemy import event

from app.api.modules.selection import annual, routes
from app.api.modules.selection.models import CaseEntry, CaseFile, SelectionCase
from app.api.modules.testing.enums import PpvVerdict
from app.api.modules.testing.models import PpvCertificate
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import (
    PsychologyUnit,
    RespondentAssignment,
    StaffPosting,
    User,
)
from app.api.modules.users.services import professional_access
from tests.fixtures.users.admin import _create_user


@pytest.mark.asyncio
async def test_signed_file_case_and_access(
    assignment_head,
    client,
    uow,
    user,
    psychologist_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    cfg = SimpleNamespace(
        care_leaders=set(),
        care_registrars={psychologist_user.id},
        selection_writes_enabled=True,
    )
    monkeypatch.setattr(routes, "get_config", lambda: cfg)
    h = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    p = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    who = User(
        username="case-" + uuid4().hex,
        password="unused",
        role=UserRole.respondent,
        birth_date=date(2010, 1, 1),
    )
    await uow.users.create(who)
    await uow.commit()
    pid = str(who.id)
    key = str(uuid4())
    base = "/selection-cases/" + key
    body = {"respondent_id": pid, "referral": {"by_phone": True}}
    day = routes.today().isoformat()
    assert (await client.put(base, headers=h, json=body)).status_code == 403
    assert (await client.put(base, headers=p, json=body)).status_code == 403
    assignment = await client.post(
        "/assignments",
        headers=assignment_head,
        json={
            "respondent_id": pid,
            "psychologist_id": str(psychologist_user.id),
            "scopes": ["ppv"],
            "start_date": day,
        },
    )
    assert assignment.status_code == 201, assignment.text
    created = await client.put(base, headers=p, json=body)
    assert created.status_code == 200, created.text
    assert (await client.put(base, headers=p, json=body)).json()["revision"] == 1
    assert (await client.get(base, headers=h)).status_code == 404
    cfg.care_leaders.add(user.id)
    assert (await client.get(base, headers=h)).status_code == 200
    assert (
        await client.get("/selection-cases", headers=p, params={"respondent_id": pid})
    ).json()["items"][0]["id"] == key
    rev = 1

    async def write(path, payload, method="post", headers=p, expect=200):
        nonlocal rev
        command = {"request_id": str(uuid4()), "revision": rev, **payload}
        result = await getattr(client, method)(
            base + path, headers=headers, json=command
        )
        assert result.status_code == expect, result.text
        if expect == 200:
            retry = await getattr(client, method)(
                base + path, headers=headers, json=command
            )
            assert (
                retry.status_code == 200
                and retry.json()["revision"] == result.json()["revision"]
            ), retry.text
            rev = result.json()["revision"]
        return result

    consent_scan = base64.b64encode(b"%PDF-1.4\nSynthetic example\n%%EOF").decode()
    await write(
        "",
        {"referral": {"by_phone": False, "number": "Q-1", "dated": day}},
        method="patch",
    )
    await write("/actions", {"action": "stage", "occurred": day}, expect=422)
    file = {
        "kind": "consent",
        "title": "Волевиявлення",
        "issued": day,
        "pages": 1,
        "scan": consent_scan,
    }
    consent = (await write("/files", file)).json()["files"][0]["id"]
    choice = {
        "action": "consent",
        "occurred": day,
        "document_id": consent,
        "recording": "declined",
    }
    for missing_or_future in (None, date.fromisoformat(day) + timedelta(days=1)):
        who.birth_date = missing_or_future
        await uow.commit()
        invalid = await write("/actions", choice, expect=422)
        assert "дату народження" in invalid.text
    who.birth_date = date(2010, 1, 1)
    await uow.commit()
    await write("/actions", choice, expect=422)
    await write("/files", {**file, "kind": "representative", "title": "Представник"})
    r = await write("/actions", choice)
    assert r.json()["consent"]["recording"] == "declined"
    receipt = {
        **file,
        "kind": "certificate",
        "title": "Підписана довідка",
        "recipient": "Демо",
        "registrar_id": str(psychologist_user.id),
    }
    sent = (await write("/files", receipt)).json()
    pending = await client.get("/selection-cases/registrations/pending", headers=p)
    assert pending.status_code == 200, pending.text
    addr = "/selection-cases/registrations/" + pending.json()[0]["id"]
    assert (await client.get(addr + "/scan", headers=h)).status_code == 403
    assert (await client.get(addr + "/scan", headers=p)).json()["data"] == consent_scan
    cmd = {"request_id": str(uuid4()), "registered": day, "number": uuid4().hex}
    assert (await client.post(addr + "/record", headers=p, json=cmd)).status_code == 200
    assert (await client.post(addr + "/record", headers=p, json=cmd)).status_code == 200
    assert (
        await client.post(addr + "/record", headers=p, json={**cmd, "number": "інший"})
    ).status_code == 409
    rev = (await client.get(base, headers=p)).json()["revision"]
    assert any(f.get("awaiting") for f in sent["files"])
    for kind in ("signed_final", "signed_stage"):
        await write(
            "/files", {**receipt, "kind": kind, "registrar_id": None}, expect=422
        )
        await write("/files", {**receipt, "kind": kind})
        queue = (
            await client.get("/selection-cases/registrations/pending", headers=p)
        ).json()
        item = next(item for item in queue if item["kind"] == kind)
        register_url = "/selection-cases/registrations/" + item["id"]
        assert (await client.get(register_url + "/scan", headers=p)).json()[
            "data"
        ] == consent_scan
        issue = {"request_id": str(uuid4()), "number": uuid4().hex, "registered": day}
        assert (
            await client.post(register_url + "/record", headers=p, json=issue)
        ).status_code == 200
        rev = (await client.get(base, headers=p)).json()["revision"]
    await write(
        "/actions",
        {"action": "pause", "basis": "Перенесено на прохання", "occurred": day},
    )
    await write("/actions", {"action": "resume", "occurred": day})
    for f in ("I", "IV"):
        doc = (await client.get(base + "/forms/" + f, headers=p)).json()
        with ZipFile(BytesIO(base64.b64decode(doc["data"]))) as z:
            xml = z.read("word/document.xml").decode()
        assert "{{" not in xml
        if f == "IV":
            assert cmd["number"] in xml and "Волевиявлення" in xml
    await write(
        "/actions",
        {"action": "withdraw", "occurred": day, "document_id": consent},
        expect=409,
    )
    another = await write("/files", {**file, "title": "Підписане припинення участі"})
    withdrawal = next(
        f["id"]
        for f in another.json()["files"]
        if f["title"] == "Підписане припинення участі"
    )
    withdraw = await write(
        "/actions", {"action": "withdraw", "occurred": day, "document_id": withdrawal}
    )
    assert withdraw.json()["state"] == "refused"
    repeat = str(uuid4())
    assert (
        await client.put(
            "/selection-cases/" + repeat, headers=p, json={**body, "previous_id": key}
        )
    ).json()["previous_id"] == key
    # Only explicitly attached materials belong to this procedure, even on the same day.
    other = "/selection-cases/" + repeat
    interview = await client.post(
        "/testing/interviews",
        headers=p,
        json={"respondent_id": pid, "activity_type": "ppv", "interview_date": day},
    )
    assert interview.status_code == 201, interview.text
    iid = interview.json()["id"]

    def command(revision, **values):
        return {"revision": revision, "request_id": str(uuid4()), **values}

    async def approve_repeat(path):
        snapshot = (await client.get(path, headers=p)).json()
        assert snapshot["annual"]["blocked"]
        evidence = await client.post(
            path + "/files",
            headers=p,
            json=command(
                snapshot["revision"],
                **{**file, "kind": "protocol", "title": "Підстава повтору"},
            ),
        )
        assert evidence.status_code == 200, evidence.text
        check = evidence.json()
        review = command(
            check["revision"],
            action="annual_review",
            occurred=day,
            review_outcome="allow",
            review_note="Перевірено",
            checked_version=check["annual"]["version"],
        )
        assert (
            await client.post(path + "/actions", headers=p, json=review)
        ).status_code == 403
        ok = await client.post(path + "/actions", headers=h, json=review)
        assert ok.status_code == 200, ok.text
        assert (await client.post(path + "/actions", headers=h, json=review)).json()[
            "revision"
        ] == ok.json()["revision"]
        exceptional = await client.post(
            path + "/actions",
            headers=h,
            json=command(
                ok.json()["revision"],
                action="repeat_basis",
                occurred=day,
                basis="Рішення комісії",
                document_id=evidence.json()["files"][-1]["id"],
            ),
        )
        assert not exceptional.json()["annual"]["blocked"], exceptional.text
        return exceptional.json()["revision"]

    assert (
        await client.post(
            other + "/materials",
            headers=p,
            json=command(1, kind="interview", material_id=iid),
        )
    ).status_code == 409
    repeat_rev = await approve_repeat(other)
    current = await client.post(
        other + "/materials",
        headers=p,
        json=command(repeat_rev, kind="interview", material_id=iid),
    )
    assert current.status_code == 200, current.text
    linked = await client.get("/selection-cases/for/interview/" + iid, headers=p)
    assert linked.json()["id"] == repeat
    assert (
        await client.delete("/testing/interviews/" + iid, headers=p)
    ).status_code == 409
    assert (
        await client.patch(
            "/testing/interviews/" + iid, headers=p, json={"activity_type": "aid"}
        )
    ).status_code == 409
    another = "/selection-cases/" + str(uuid4())
    assert (await client.put(another, headers=p, json=body)).status_code == 200
    target_rev = await approve_repeat(another)
    assert (
        await client.post(
            another + "/materials",
            headers=p,
            json=command(target_rev, kind="interview", material_id=iid),
        )
    ).status_code == 409
    packet = await client.post(
        other + "/files",
        headers=p,
        json=command(
            repeat_rev + 1,
            **{**file, "kind": "protocol", "title": "Підписаний протокол"},
        ),
    )
    assert packet.status_code == 200, packet.text
    fid = packet.json()["files"][0]["id"]
    minutes = {
        "action": "minutes",
        "occurred": day,
        "basis": "Отриманий протокол",
        "document_id": fid,
        "conflicts_checked": True,
        "signatories": ["Особа А", "Особа Б", "Особа В"],
    }
    assert (
        await client.post(
            other + "/actions", headers=p, json=command(repeat_rev + 2, **minutes)
        )
    ).status_code == 403
    assert (
        await client.post(
            other + "/actions",
            headers=h,
            json=command(
                repeat_rev + 2,
                **{**minutes, "signatories": ["Особа А", "Особа А", "Особа Б"]},
            ),
        )
    ).status_code == 422
    accepted = await client.post(
        other + "/actions", headers=h, json=command(repeat_rev + 2, **minutes)
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["history"][-1]["signatories"] == minutes["signatories"]
    move_payload = command(
        accepted.json()["revision"],
        kind="interview",
        material_id=iid,
        target_id=another.rsplit("/", 1)[-1],
        target_revision=target_rev,
        basis="Виправлення помилкової прив’язки",
    )
    assert (
        await client.post(other + "/move", headers=p, json=move_payload)
    ).status_code == 403
    moved = await client.post(other + "/move", headers=h, json=move_payload)
    assert moved.status_code == 200, moved.text
    assert (
        not moved.json()["materials"]
        and (await client.post(other + "/move", headers=h, json=move_payload)).json()[
            "revision"
        ]
        == moved.json()["revision"]
    )
    target = (await client.get(another, headers=p)).json()
    assert (
        target["materials"][0]["id"] == iid
        and target["history"][-1]["action"] == "move_in"
    )
    cfg.selection_writes_enabled = False
    assert (await client.get(base + "/files/" + consent, headers=p)).status_code == 200
    assert (
        await client.put("/selection-cases/" + str(uuid4()), headers=p, json=body)
    ).status_code == 409
    await client.patch(
        "/assignments/" + assignment.json()["id"],
        headers=assignment_head,
        json={"scopes": ["pss"]},
    )
    assert (await client.get(base + "/files/" + consent, headers=p)).status_code == 404
    assert not (
        await client.get("/selection-cases", headers=p, params={"respondent_id": pid})
    ).json()["items"]


@pytest.mark.asyncio
async def test_annual_anniversary_and_unlinked_source(
    uow, psychologist_user, monkeypatch
):
    day = date(2025, 2, 28)
    monkeypatch.setattr(annual, "kyiv_day", lambda: day)
    person = User(
        username="annual-" + uuid4().hex, password="unused", role=UserRole.respondent
    )
    await uow.users.create(person)
    cases = [
        SelectionCase(
            id=uuid4(),
            respondent_id=person.id,
            owner_id=psychologist_user.id,
            opened=day,
            state="open",
            stage=0,
            revision=1,
            referral={"description": " Служба "},
            consent={},
        )
        for _ in range(2)
    ]
    cert = PpvCertificate(
        id=UUID("00c00000-0000-0000-0000-000000000004"),
        respondent_id=person.id,
        psychologist_id=psychologist_user.id,
        certificate_date=date(2024, 2, 29),
        verdict=PpvVerdict.RECOMMENDED,
    )
    uow.session.add_all([*cases, cert])
    await uow.flush()
    checks = [await annual.status(uow.session, case) for case in cases]
    # These fields match the original calculation for both cases.
    version = "12352b3af67986df8de5f3c6f7dbdfbfb41cde5bd50fbaf9986f06a0089c9d81"
    for check in checks:
        assert check["version"] == version and check["blocked"]
        assert check["latest"] == "2024-02-29" and check["unknown_activity"]
    assert all(check["phase"] == "awaiting_decision" for check in checks)
    case = cases[0]
    uow.session.add_all(
        [
            CaseEntry(
                id=uuid4(),
                case_id=case.id,
                author_id=psychologist_user.id,
                occurred=day,
                revision=2,
                action="repeat_basis",
                request_data={"annual_version": version},
            ),
            CaseEntry(
                id=uuid4(),
                case_id=case.id,
                author_id=psychologist_user.id,
                occurred=day,
                revision=3,
                action="annual_review",
                request_data={"annual_version": version, "review_outcome": "allow"},
            ),
        ]
    )
    await uow.flush()
    assert (await annual.status(uow.session, case))["phase"] == "awaiting_basis"
    case.referral = {"description": "Інша діяльність"}
    changed = await annual.status(uow.session, case)
    assert changed["phase"] == "awaiting_decision" and changed["redecision"]
    case.referral = {"description": " Служба "}
    second = PpvCertificate(
        respondent_id=person.id,
        psychologist_id=psychologist_user.id,
        certificate_date=day,
        verdict=PpvVerdict.RECOMMENDED,
    )
    uow.session.add(second)
    await uow.flush()
    with_both = await annual.status(uow.session, case)
    assert with_both["redecision"] and with_both["version"] != version
    day += timedelta(days=1)
    partial = await annual.status(uow.session, case)
    assert partial["redecision"] and partial["version"] != with_both["version"]
    day = date(2026, 3, 1)
    expired = await annual.status(uow.session, case)
    assert (
        expired["phase"] == "none"
        and not expired["blocked"]
        and not expired["redecision"]
    )


@pytest.mark.asyncio
async def test_review_journal_scope_before_pagination_and_commands(
    client,
    uow,
    engine,
    user,
    psychologist_user,
    authenticated_user,
    authenticated_psychologist,
    monkeypatch,
):
    day = routes.today()
    uid = uuid4().hex[:8]
    lead = await _create_user(uow, "lead-" + uid, "case-review", UserRole.psychologist)
    deputy = await _create_user(
        uow, "deputy-" + uid, "case-review", UserRole.psychologist
    )
    centre = await _create_user(
        uow, "centre-" + uid, "case-review", UserRole.psychologist
    )
    cfg = SimpleNamespace(
        care_leaders={centre.id},
        care_registrars={psychologist_user.id},
        selection_writes_enabled=True,
    )
    monkeypatch.setattr(routes, "get_config", lambda: cfg)
    real_cfg = professional_access.get_config()
    monkeypatch.setattr(real_cfg, "care_leaders", cfg.care_leaders)

    def header(token):
        return {"Authorization": "Bearer " + token["access_token"]}

    async def login(actor):
        response = await client.post(
            "/auth/login", json={"username": actor.username, "password": "case-review"}
        )
        assert response.status_code == 200, response.text
        return header(response.json())

    lead_h, deputy_h, centre_h = [
        await login(actor) for actor in (lead, deputy, centre)
    ]
    owner_h = header(authenticated_psychologist)
    admin_h = header(authenticated_user)
    unit, other_unit = (
        PsychologyUnit(id=uuid4(), name=uid),
        PsychologyUnit(id=uuid4(), name=uid),
    )
    uow.session.add_all([unit, other_unit])
    await uow.flush()
    owner_post = StaffPosting(
        user_id=psychologist_user.id,
        unit_id=unit.id,
        authority="member",
        start_date=day,
        basis="QA",
    )
    uow.session.add_all(
        [
            owner_post,
            StaffPosting(
                user_id=lead.id,
                unit_id=unit.id,
                authority="head",
                start_date=day,
                basis="QA",
            ),
            StaffPosting(
                user_id=deputy.id,
                unit_id=unit.id,
                authority="deputy",
                start_date=day,
                basis="QA",
            ),
        ]
    )
    people = [
        User(
            id=uuid4(),
            username=f"{uid}-{i}",
            password="unused",
            role=UserRole.respondent,
            is_archived=i == 2,
        )
        for i in range(3)
    ]
    uow.session.add_all(people)
    await uow.flush()
    subject, clear, archive = people
    assignment = RespondentAssignment(
        respondent_id=subject.id,
        psychologist_id=psychologist_user.id,
        scopes=["ppv"],
        start_date=day,
    )

    def case_for(person, opened, state="open", owner=psychologist_user):
        return SelectionCase(
            id=uuid4(),
            respondent_id=person.id,
            owner_id=owner.id,
            opened=opened,
            state=state,
            stage=0,
            revision=1,
            referral={},
            consent={},
        )

    matches = [case_for(subject, day - timedelta(days=1)) for _ in range(26)]
    target = matches[0]
    target.state = "paused"
    inactive = [
        case_for(subject, day, "closed"),
        case_for(subject, day, "refused"),
        case_for(archive, day),
    ]
    head_case = case_for(subject, day, owner=lead)
    unlinked = PpvCertificate(
        respondent_id=subject.id,
        psychologist_id=psychologist_user.id,
        certificate_date=day,
        verdict=PpvVerdict.RECOMMENDED,
    )
    uow.session.add_all(
        [
            assignment,
            *matches,
            *inactive,
            head_case,
            *(case_for(clear, day) for _ in range(30)),
            unlinked,
            PpvCertificate(
                respondent_id=archive.id,
                psychologist_id=psychologist_user.id,
                certificate_date=day,
                verdict=PpvVerdict.RECOMMENDED,
            ),
        ]
    )
    await uow.flush()
    hidden = CaseFile(
        id=uuid4(),
        case_id=target.id,
        kind="other",
        title="Прихований документ",
        issued=day,
        pages=1,
        recipient="Приховано",
        mime="application/pdf",
        content=b"QA",
    )
    uow.session.add(hidden)
    await uow.commit()

    base = "/selection-cases"
    path = f"{base}/{target.id}"
    params = {"review": "mine", "owner_id": str(psychologist_user.id)}
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    async def journal(headers, **filters):
        response = await client.get(base, headers=headers, params=filters)
        assert response.status_code == 200, response.text
        return response.json()

    event.listen(engine.sync_engine, "before_cursor_execute", capture)
    try:
        first = await journal(lead_h, **params)
        first_cost = len(statements)
        statements.clear()
        await journal(lead_h, **params, respondent_id=str(archive.id))
        assert first_cost <= len(statements) + 4
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", capture)
    second = await journal(lead_h, **params, offset=25)
    assert len(first["items"]) == 25 and first["more"]
    assert len(second["items"]) == 1 and not second["more"]
    assert {i["id"] for i in [*first["items"], *second["items"]]} == {
        str(c.id) for c in matches
    }
    assert first["owners"] == []
    assert len((await journal(lead_h))["items"]) == 25
    assert (await journal(lead_h, **params, state="paused"))["items"][0]["id"] == str(
        target.id
    )
    assert not (await journal(lead_h, **params, since=day))["items"]
    assert (
        await client.get(
            base, headers=lead_h, params={"since": day, "until": target.opened}
        )
    ).status_code == 422
    for headers in (owner_h, admin_h):
        page = await journal(headers, **params)
        assert not page["items"] and not page["can_review_selection"]
        assert not (await client.get("/users/me", headers=headers)).json()[
            "can_review_selection"
        ]
    for headers in (lead_h, deputy_h, centre_h):
        assert (await client.get("/users/me", headers=headers)).json()[
            "can_review_selection"
        ]
        page = await journal(headers, **params)
        assert page["more"] and page["can_review_selection"]
    assert (
        await client.get(f"{base}/{head_case.id}", headers=deputy_h)
    ).status_code == 404
    assert (
        await client.get(f"{base}/{head_case.id}", headers=lead_h)
    ).status_code == 404

    async def read(headers=lead_h, at=path):
        response = await client.get(at, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    details = await read()
    assert details["review_only"] and details["can_review"] and details["files"] == []
    assert (await read(owner_h))["files"][0]["id"] == str(hidden.id)
    assert (
        await client.get(path + "/files/" + str(hidden.id), headers=lead_h)
    ).status_code == 404
    assert (await client.get(path + "/forms/IV", headers=lead_h)).status_code == 404
    assert (await client.get(path, headers=admin_h)).status_code == 404
    for c in inactive:
        assert (await read(at=f"{base}/{c.id}"))["annual"]["phase"] == "none"
    interview = await client.post(
        "/testing/interviews",
        headers=owner_h,
        json={
            "respondent_id": str(subject.id),
            "activity_type": "ppv",
            "interview_date": day.isoformat(),
        },
    )
    assert interview.status_code == 201, interview.text
    replaced = await client.patch(
        f"/testing/certificates/{unlinked.id}",
        headers=owner_h,
        json={"interview_id": interview.json()["id"]},
    )
    assert replaced.status_code == 200, replaced.text
    for c in matches[:2]:
        cpath = f"{base}/{c.id}"
        current = (await read(owner_h, at=cpath))["annual"]
        assert current["version"] == details["annual"]["version"] and current["blocked"]
        attached = await client.post(
            cpath + "/materials",
            headers=owner_h,
            json={
                "revision": 1,
                "request_id": str(uuid4()),
                "kind": "certificate",
                "material_id": str(unlinked.id),
            },
        )
        assert attached.status_code == 409, attached.text

    review = {
        "action": "annual_review",
        "review_outcome": "allow",
        "revision": 1,
        "request_id": str(uuid4()),
        "occurred": day.isoformat(),
        "checked_version": details["annual"]["version"],
    }

    async def action(body, headers=lead_h, at=path, status=200):
        response = await client.post(at + "/actions", headers=headers, json=body)
        assert response.status_code == status, response.text
        return response.json()

    await action(review, owner_h, status=403)
    await action(review, admin_h, status=404)
    await action(review, at=f"{base}/{inactive[-1].id}", status=409)
    draft_body = {
        "version": 0,
        "source_revision": 1,
        "fields": {"action": "annual_review"},
    }
    owner_draft = f"/workspace/drafts/case-action/{target.id}"
    leader_draft = f"/workspace/drafts/case-review/{target.id}"
    assert (
        await client.put(owner_draft, headers=owner_h, json=draft_body)
    ).status_code == 403
    assert (await client.get(leader_draft, headers=owner_h)).status_code == 403
    assert (
        await client.put(leader_draft, headers=lead_h, json=draft_body)
    ).status_code == 200

    approved = await action(review)
    assert (
        approved["state"] == "paused"
        and approved["annual"]["phase"] == "awaiting_basis"
    )
    assert not approved["annual"]["has_basis_document"]
    assert (await action(review))["revision"] == approved["revision"]
    decision_page = await journal(
        lead_h, review="decision", owner_id=str(psychologist_user.id)
    )
    assert len(decision_page["items"]) == 25 and not decision_page["more"]
    row = (await journal(lead_h, **params, state="paused"))["items"][0]
    assert not row["has_basis_document"]
    owner_row = (
        await journal(owner_h, owner_id=str(psychologist_user.id), state="paused")
    )["items"][0]
    assert owner_row["has_basis_document"] and owner_row["phase"] == "awaiting_basis"

    repeat = {
        "action": "repeat_basis",
        "request_id": str(uuid4()),
        "occurred": day.isoformat(),
        "revision": approved["revision"],
        "basis": "Протокол",
        "document_id": str(hidden.id),
    }
    await action(repeat, status=422)
    await action(repeat, centre_h, status=422)
    fid = str(uuid4())
    upload = await client.post(
        path + "/files",
        headers=owner_h,
        json={
            "request_id": fid,
            "revision": approved["revision"],
            "kind": "protocol",
            "title": "Підписано",
            "issued": day.isoformat(),
            "pages": 1,
            "scan": base64.b64encode(b"%PDF-1.4\nQA\n%%EOF").decode(),
        },
    )
    assert upload.status_code == 200, upload.text
    assert (await client.get(path + "/files/" + fid, headers=lead_h)).status_code == 200
    row = (await journal(lead_h, **params, state="paused"))["items"][0]
    assert row["has_basis_document"]
    repeat.update(document_id=fid, revision=upload.json()["revision"])
    await action(repeat, owner_h, status=403)
    cleared = await action(repeat)
    assert (await action(repeat))["revision"] == cleared["revision"]
    assert cleared["state"] == "paused" and cleared["annual"]["phase"] == "cleared"
    assert not (await journal(lead_h, **params, state="paused"))["items"]
    assert [item["action"] for item in cleared["history"]] == [
        "annual_review",
        "repeat_basis",
    ]

    assignment.is_active = False
    await uow.commit()
    assert (await client.get(path, headers=owner_h)).status_code == 404
    assert not (await read())["owner_assigned"]
    cfg.selection_writes_enabled = False
    assert not (await journal(lead_h, **params))["writes_enabled"]
    await action(review, status=409)
    assert (await client.get(leader_draft, headers=lead_h)).status_code == 409
    cfg.selection_writes_enabled = True
    owner_post.unit_id = other_unit.id
    await uow.commit()
    assert (await client.get(path, headers=lead_h)).status_code == 404
    assert (await client.get(leader_draft, headers=lead_h)).status_code == 404
    await action(review, status=404)
    await action(repeat, status=404)
    cfg.care_leaders.add(user.id)
    assert (await read(admin_h))["can_review"]


@pytest.mark.asyncio
async def test_create_material_in_one_case(
    client, uow, psychologist_user, authenticated_psychologist, authenticated_user, monkeypatch
):
    cfg = SimpleNamespace(
        care_leaders=set(), care_registrars=set(), selection_writes_enabled=True
    )
    monkeypatch.setattr(routes, "get_config", lambda: cfg)
    owner = {"Authorization": "Bearer " + authenticated_psychologist["access_token"]}
    outsider = {"Authorization": "Bearer " + authenticated_user["access_token"]}
    person = User(username=uuid4().hex, password="unused", role=UserRole.respondent)
    await uow.users.create(person)
    await uow.commit()
    pid, day = str(person.id), routes.today().isoformat()
    uow.session.add(RespondentAssignment(
        respondent_id=person.id, psychologist_id=psychologist_user.id,
        scopes=["ppv"], start_date=routes.today(),
    ))
    await uow.commit()

    async def create_case(headers=owner):
        key = "/selection-cases/" + str(uuid4())
        result = await client.put(key, headers=headers, json={
            "respondent_id": pid, "referral": {"by_phone": True},
        })
        assert result.status_code == 200, result.text
        return key
    case, other = await create_case(), await create_case()
    cmd = {
        "request_id": str(uuid4()), "revision": 1, "kind": "interview",
        "payload": {"respondent_id": pid, "interview_date": day, "questions": "Синтетична бесіда"},
    }

    async def post(body, expected=200, path=case, headers=owner):
        response = await client.post(path + "/materials/new", headers=headers, json=body)
        assert response.status_code == expected, response.text
        return response

    await post(cmd, 404, headers=outsider)
    await post({**cmd, "payload": {**cmd["payload"], "activity_type": "pss"}}, 422)
    await post({**cmd, "payload": {**cmd["payload"], "respondent_id": str(uuid4())}}, 422)
    result = (await post(cmd)).json()
    assert result["case"]["revision"] == 2
    assert result["case"]["materials"][0]["id"] == result["material_id"]
    assert (await post(cmd)).json()["material_id"] == result["material_id"]
    await post({**cmd, "payload": {**cmd["payload"], "questions": "Інша бесіда"}}, 409)
    await post(cmd, 409, path=other)
    await post({**cmd, "request_id": str(uuid4())}, 409)
    reread = (await client.get(case, headers=owner)).json()
    assert reread["materials"] == result["case"]["materials"]
    assert [h["action"] for h in reread["history"]] == ["create", "material_created"]


    certificate = {
        "kind": "certificate",
        "request_id": str(uuid4()),
        "revision": 2,
        "payload": {
            "respondent_id": pid,
            "certificate_date": day,
            "verdict": "recommended",
            "interview_id": result["material_id"],
        },
    }
    await post({**certificate, "revision": 1}, 422, path=other)
    created = (await post(certificate)).json()
    assert created["case"]["annual"]["phase"] == "none"
    assert (await client.get(other, headers=owner)).json()["annual"]["phase"] == "awaiting_decision"

    protocol = {
        "kind": "protocol",
        "request_id": str(uuid4()),
        "revision": 3,
        "payload": {
            "respondent_id": pid,
            "protocol_date": day,
            "certificate_id": created["material_id"],
            "items": {"unknown": {"present": True}},
        },
    }
    await post(protocol, 400)
    assert (await client.get(case, headers=owner)).json()["revision"] == 3
    protocol["payload"]["items"] = {"certificate_copy": {"present": True}}
    saved = (await post(protocol)).json()
    assert (await post(protocol)).json()["material_id"] == saved["material_id"]
    assert saved["case"]["stage"] == 0
    assert {m["kind"] for m in saved["case"]["materials"]} == {"interview", "certificate", "protocol"}
