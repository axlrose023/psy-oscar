import base64
from datetime import date, timedelta
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4
from zipfile import ZipFile

import pytest

from app.api.modules.selection import routes
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User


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
