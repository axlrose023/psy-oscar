from datetime import date
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from app.api.modules.testing.interactive.annex import valid_answer
from app.api.modules.testing.interactive.editions import (
    package_checksum,
    packages,
    verify_package,
)
from app.api.modules.testing.interactive.models import QuestionnaireVersion
from app.api.modules.testing.interactive.scoring import calculate
from tests.api.modules.testing.test_questionnaires import assign, headers, version


def form(code):
    return packages()[code, "annex-a-1"]


def scores(form, answers):
    return [r["raw"] for r in calculate(form["scoring"], answers, None)["scales"]]


def test_two_pilots_against_hand_counted_paper_examples():
    p = form("podoliak")
    # On paper the 13 odd versus 12 even agreements yield +1 in each block.
    answers = {q["id"]: "yes" for q in p["content"]["questions"]}
    assert scores(p, answers) == [1, 1, 1]
    answers.update(t1_1="no", t2_2="no", t3_25="no")
    assert scores(p, answers) == [-1, 3, -1]
    t = form("trauma_experience")
    zero = {str(i): "0" for i in range(1, 46)}
    # A, tables 4–5: eight, seven and seven reverse items, worth 5 each.
    assert scores(t, zero) == [40, 35, 35, 110]
    assert scores(t, dict.fromkeys(zero, "5")) == [35, 40, 40, 115]
    assert scores(t, {**zero, "5": "4", "38": "3", "40": "2"}) == [36, 38, 33, 107]


def test_bundled_forms_have_complete_references_and_no_unreviewed_publication():
    for (code, _), entry in packages().items():
        qs = {q["id"]: q for q in entry["content"]["questions"]}
        key = entry["scoring"]
        if key["engine"] == "kot_v1":
            assert set(key["keys"]) == qs.keys()
            assert valid_answer(qs["29"], "2-13")
            assert not valid_answer(qs["29"], "2-2")
            assert scores(entry, {"29": "13-2"}) == [1]
        else:
            for scale in key["scales"]:
                for qid, mapping in scale["weights"].items():
                    assert all(valid_answer(qs[qid], value) for value in mapping)
        if code in (
            "podoliak",
            "trauma_experience",
            "accent_2_90",
            "ito",
            "koz_2",
            "barko",
            "bdhi",
        ):
            verify_package(SimpleNamespace(**entry))
        else:
            with pytest.raises(HTTPException) as held:
                verify_package(SimpleNamespace(**entry))
            assert held.value.status_code == 409


@pytest.mark.asyncio
async def test_consent_paper_and_electronic_scores_match(
    client, authenticated_user, authenticated_respondent, respondent_user, session
):
    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    _, seed = await version(client, admin)
    data = form("trauma_experience")
    edition = QuestionnaireVersion(
        **{k: v for k, v in data.items() if k != "short_name"},
        methodic_id=UUID(seed["methodic_id"]),
        status="draft",
        checksum=package_checksum(data, seed["methodic_id"]),
    )
    session.add(edition)
    await session.commit()
    vid = str(edition.id)
    assert (
        await client.post(
            f"/testing/questionnaires/{vid}/status",
            headers=admin,
            json={"status": "published"},
        )
    ).status_code == 200
    a = await assign(client, admin, vid, respondent_user.id)
    assert a.status_code == 201, a.text
    aid = a.json()["id"]
    url = f"/testing/my/attempts/{aid}"
    assert (await client.get(url, headers=resp)).json()["content"]["questions"] == []
    assert (await client.post(url + "/start", headers=resp)).status_code == 400
    start = await client.post(
        url + "/start", headers=resp, json={"understood": True, "consent": True}
    )
    assert start.status_code == 200, start.text
    revision = start.json()["revision"]
    view = str(uuid4())
    answers = {str(n): "0" for n in range(1, 46)}
    for qid, v in answers.items():
        if qid == "1":
            show = await client.post(
                url + "/present/" + qid,
                headers=resp,
                json={"view_id": view, "revision": revision},
            )
            assert show.status_code == 200, show.text
        payload = {"answer": v, "revision": revision, "view_id": view}
        r = await client.put(url + "/answers/" + qid, headers=resp, json=payload)
        assert r.status_code == 200, r.text
        revision = r.json()["revision"]
        if qid == "1":
            assert (
                await client.put(url + "/answers/1", headers=resp, json=payload)
            ).json() == r.json()
    finish = await client.post(
        url + "/submit", headers=resp, json={"revision": revision}
    )
    assert finish.status_code == 200 and "calculation" not in finish.json()
    payload = {
        "version_id": vid,
        "respondent_id": str(respondent_user.id),
        "request_id": str(uuid4()),
        "test_date": str(date.today()),
        "answers": answers,
    }
    first = await client.post("/testing/paper-answers", headers=admin, json=payload)
    assert first.status_code == 201, first.text
    paper_id = first.json()["id"]
    assert (
        await client.post("/testing/paper-answers", headers=admin, json=payload)
    ).json()["id"] == paper_id
    for attempt_id, source in ((aid, "electronic"), (paper_id, "paper")):
        obj = (
            await client.get(f"/testing/attempts/{attempt_id}", headers=admin)
        ).json()
        assert obj["source_mode"] == source
        assert [s["raw"] for s in obj["calculation"]["scales"]] == [40, 35, 35, 110]
        entries = (
            await client.get(f"/testing/attempts/{attempt_id}/answers", headers=admin)
        ).json()["items"]
        assert entries[0]["timing_quality"] == (
            "measured" if source == "electronic" else "unavailable"
        )
        assert entries[1]["seconds"] is None


def test_accent_profile_weights_and_zone_boundaries():
    f = form("accent_2_90")
    values = {str(n): "yes" for n in range(1, 91)}
    assert scores(f, values) == [24, 18, 21, 22, 21, 24, 22, 24, 15, 24, 6]
    # In the first key each agreement counts three. Five agreements yield 15.
    values.update({str(n): "no" for n in (55, 67, 77)})
    result = calculate(f["scoring"], values, None)
    assert result["profile_max"] == 24
    assert [r["id"] for r in result["conclusions"] if r["id"].startswith("s1_")] == [
        "s1_15"
    ]


def test_koz_two_approaches_and_overlapping_boundary():
    f = form("koz_2")
    values = {str(n): "yes" for n in range(1, 41)}
    values["1"] = "no"
    result = calculate(f["scoring"], values, None)
    assert [r["raw"] for r in result["scales"]] == [9, 10]
    assert [m["value"] for m in result["derived"]] == [0.45, None, 0.50, 1]
    assert result["derived"][1]["issue"]


def test_ito_control_scales_and_ambiguous_boundary():
    f = form("ito")
    values = {str(n): "no" for n in range(1, 92)}
    values.update({str(n): "yes" for n in (12, 27)})
    result = calculate(f["scoring"], values, None)
    assert [r["raw"] for r in result["scales"]] == [0, 1, 5, 3, 2, 3, 3, 4, 2, 4]
    assert result["scales"][2]["issue"] and result["validity"] == "not_evaluated"
    values.update({str(n): "yes" for n in (16, 31, 45, 46, 60, 61, 2, 17, 32, 47, 62)})
    result = calculate(f["scoring"], values, None)
    assert result["validity"] == "invalid"
    assert [r["id"] for r in result["conclusions"]] == ["validity"]


def test_barko_fourth_option_percentages_and_multiple_rules():
    # First column of the paper key, then change the first choice from Г to Б.
    values = {str(i): letter for i, letter in enumerate("ГБААБВААБГАВГБАБГВГГ", 1)}
    values["1"] = "Б"
    result = calculate(form("barko")["scoring"], values, None)
    assert [r["raw"] for r in result["scales"]] == [19, 1, 0, 0]
    assert [r["value"] for r in result["derived"]] == [95, 5, 0, 0]
    assert [r["text"] for r in result["conclusions"]] == [
        "Однобічний",
        "Ініціативний",
        "Демократичний",
    ]


@pytest.mark.asyncio
async def test_group_protocol_access_freeze_and_documents(
    client,
    authenticated_user,
    authenticated_psychologist,
    authenticated_respondent,
    psychologist_user,
):
    import base64
    from io import BytesIO
    from xml.etree.ElementTree import fromstring
    from zipfile import ZipFile

    admin = headers(authenticated_user)
    psych = headers(authenticated_psychologist)
    event = await client.post(
        "/events",
        headers=admin,
        json={
            "activity_type": "spd",
            "date": "2026-01-10",
            "status": "planned",
            "target_unit": "Демонстрація",
            "content": "Групове дослідження",
            "psychologist_id": str(psychologist_user.id),
        },
    )
    assert event.status_code == 201, event.text
    url = "/testing/group-studies/" + event.json()["id"]
    data = {
        "method": "climate",
        "unit": "Демо & група",
        "basis": "Річний план",
        "planned": True,
        "starts": "2026-01-10",
        "ends": "2026-01-15",
        "received": 4,
        "listed": 10,
        "excluded": 1,
        "exclusion_reason": "Порожній бланк",
        "indicators": [
            {"question": "Потреба у підтримці", "option": "Так & ні", "count": 0}
        ],
        "approved_by": "Психолог",
        "recipient": "Керівник",
        "registration": "1",
        "conclusion": "Є потреба в консультаціях",
    }
    assert (
        await client.get(url, headers=headers(authenticated_respondent))
    ).status_code == 403
    first = await client.put(url, headers=psych, json=data)
    assert first.status_code == 200, first.text
    assert first.json()["accepted"] == 3 and first.json()["coverage"] == 40
    assert (await client.put(url, headers=psych, json=data)).json()["revision"] == 1
    assert (
        await client.put(url, headers=psych, json={**data, "received": 2})
    ).status_code == 409
    assert (
        await client.get(url + "/climate/documents/VII", headers=psych)
    ).status_code == 409
    final = await client.put(
        url, headers=psych, json={**data, "revision": 1, "finalize": True}
    )
    assert final.status_code == 200 and final.json()["finalized_at"]
    assert (
        await client.put(
            url, headers=psych, json={**data, "conclusion": "Інший", "revision": 2}
        )
    ).status_code == 409
    for name in ("V", "VI", "VII"):
        r = await client.get(url + "/climate/documents/" + name, headers=psych)
        assert r.status_code == 200, r.text
        assert r.headers["cache-control"] == "no-store"
        with ZipFile(BytesIO(base64.b64decode(r.json()["data"]))) as z:
            xml = z.read("word/document.xml")
            assert "{{" not in xml.decode()
            assert "Демо & група" in "".join(fromstring(xml).itertext())
            if name == "VI":
                assert "Потреба у підтримці · Так & ні" in "".join(
                    fromstring(xml).itertext()
                )
            assert all(
                not s.startswith(("docProps/", "customXml/")) for s in z.namelist()
            )


@pytest.mark.asyncio
async def test_paper_scan_access_conflict_and_retry(
    client, authenticated_user, authenticated_psychologist, respondent_user
):
    import base64

    admin = headers(authenticated_user)
    other = headers(authenticated_psychologist)
    _, draft = await version(client, admin)
    # Tiny valid JPEG envelope with synthetic contents; the upload validates its file signature.
    scan = base64.b64encode(
        bytes.fromhex("ffd8ff") + b"synthetic" + bytes.fromhex("ffd9")
    ).decode()
    data = {
        "respondent_id": str(respondent_user.id),
        "methodic_id": draft["methodic_id"],
        "test_date": "2026-01-10",
        "request_id": str(uuid4()),
        "scale_results": {"A": "0"},
        "scan": scan,
    }
    first = await client.post("/testing/results/paper-scales", headers=admin, json=data)
    assert first.status_code == 201, first.text
    result = first.json()["id"]
    assert (
        await client.post("/testing/results/paper-scales", headers=admin, json=data)
    ).json()["id"] == result
    assert (
        await client.post(
            "/testing/results/paper-scales",
            headers=admin,
            json={**data, "scale_results": {"A": "1"}},
        )
    ).status_code == 409
    r = await client.get("/testing/results/" + result + "/scan", headers=admin)
    assert r.status_code == 200 and r.json() == {"type": "image/jpeg", "data": scan}
    assert (
        await client.get("/testing/results/" + result + "/scan", headers=other)
    ).status_code in (403, 404)
    assert (
        await client.post(
            "/testing/results/paper-scales",
            headers=admin,
            json={**data, "scan": "bm90IGEgcGhvdG8="},
        )
    ).status_code == 400


def test_raven_paper_series_and_age_table():
    import base64
    import struct

    f = form("raven")
    answers = {}
    # Appendix A table 2 transcribed one series at a time, not question order.
    for series, row in zip(
        "ABCDE",
        (
            "451263621345",
            "261213564345",
            "823845614712",
            "353487651267",
            "478216173256",
        ),
        strict=True,
    ):
        for n, value in enumerate(row, 1):
            answers[f"{series}{n}"] = value
    qs = f["content"]["questions"]
    assert len({q["image"] for q in qs}) == 60
    for q in qs:
        img = base64.b64decode(q["image"].split(",", 1)[1])
        width, height = struct.unpack(">II", img[16:24])
        assert img.startswith(b"\x89PNG") and min(width, height) >= 120
    answers["E12"] = "1"
    result = calculate(f["scoring"], answers, "35")
    assert [r["raw"] for r in result["scales"]] == [12, 12, 12, 12, 11, 59]
    metrics = {m["id"]: m["value"] for m in result["derived"]}
    assert metrics["variation"] == 0 and metrics["iq"] == 134.02
    assert (
        next(
            m
            for m in calculate(f["scoring"], answers, "none")["derived"]
            if m["id"] == "iq"
        )["value"]
        is None
    )


def test_bdhi_paper_primary_scales_and_indices():
    f = form("bdhi")
    yes = {str(i): "yes" for i in range(1, 76)}
    result = calculate(f["scoring"], yes, None)
    assert [r["raw"] for r in result["scales"]] == [7, 7, 8, 4, 8, 8, 9, 9]
    assert [r["value"] for r in result["derived"]] == [
        70,
        77.78,
        72.73,
        80,
        100,
        80,
        69.23,
        100,
        23,
        16,
        1.615,
    ]
    result = calculate(f["scoring"], dict.fromkeys(yes, "no"), None)
    assert result["derived"][-1]["value"] is None and result["derived"][-1]["issue"]


@pytest.mark.asyncio
async def test_bundle_refusal_closes_future_attempts_and_preserves_visit(
    client,
    authenticated_user,
    authenticated_respondent,
    respondent_user,
    psychologist_user,
    session,
    user,
    monkeypatch,
):
    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    _, draft = await version(client, admin)
    versions = []
    for code in ("podoliak", "trauma_experience", "koz_2"):
        f = form(code)
        row = QuestionnaireVersion(
            **{k: v for k, v in f.items() if k not in ("short_name", "code")},
            code="qa_" + code,
            methodic_id=UUID(draft["methodic_id"]),
            status="published",
            checksum="b" * 64,
        )
        session.add(row)
        await session.flush()
        versions.append(str(row.id))
    await session.commit()
    visit = {
        "activity_type": "aid",
        "respondent_id": str(respondent_user.id),
        "psychologist_id": str(psychologist_user.id),
        "date": "2026-01-10",
        "status": "planned",
        "content": "Консультація",
    }
    event = (await client.post("/events", headers=admin, json=visit)).json()["id"]
    other = (await client.post("/events", headers=admin, json=visit)).json()["id"]
    body = {
        "event_id": event,
        "respondent_id": str(respondent_user.id),
        "name": "Обстеження",
        "request_id": str(uuid4()),
        "items": [{"version_id": v} for v in versions],
    }
    url = "/testing/workflow/assessments"
    from app.settings import get_config

    assert (await client.post(url, headers=admin, json=body)).status_code == 403
    monkeypatch.setattr(get_config(), "care_leaders", {user.id})
    r = await client.post(url, headers=admin, json=body)
    assert r.status_code == 201, r.text
    assert (
        await client.post(url, headers=admin, json={**body, "event_id": other})
    ).status_code == 409
    assert (
        await client.post(url, headers=admin, json={**body, "activity_type": "ppv"})
    ).status_code == 400
    first, second, third = r.json()["items"]
    assert first["event_id"] == event and first["activity_type"] == "aid"
    # Earlier completed member is a synthetic pre-existing result for this transition.
    from app.api.modules.testing.interactive.models import QuestionnaireAttempt

    prior = await session.get(QuestionnaireAttempt, UUID(first["id"]))
    prior.status = "scored"
    await session.commit()
    target = f"/testing/my/attempts/{second['id']}/decline"
    assert (
        await client.post(target, headers=resp, json={"revision": 0})
    ).status_code == 200
    assert (
        await client.post(target, headers=resp, json={"revision": 0})
    ).status_code == 200
    result = (await client.get(url + "/" + r.json()["id"], headers=admin)).json()
    assert result["status"] == "interrupted" and [
        a["status"] for a in result["items"]
    ] == ["scored", "cancelled", "cancelled"]
    assert result["next_attempt_id"] is None


@pytest.mark.asyncio
async def test_timed_session_expires_exactly_once_without_filling_missing_answers(
    client, authenticated_user, authenticated_respondent, respondent_user, session
):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import func, select

    from app.api.modules.testing.interactive.models import QuestionnaireAttempt
    from app.api.modules.testing.models import TestResult

    admin, resp = headers(authenticated_user), headers(authenticated_respondent)
    _, draft = await version(client, admin)
    f = form("kot")
    # Synthetic private test version exercises the timer separately from publication.
    row = QuestionnaireVersion(
        **{k: v for k, v in f.items() if k not in ("code", "short_name")},
        code="qa_timer",
        methodic_id=UUID(draft["methodic_id"]),
        status="published",
        checksum="c" * 64,
    )
    session.add(row)
    await session.commit()
    assigned = (await assign(client, admin, str(row.id), respondent_user.id)).json()
    aid = assigned["id"]
    url = f"/testing/my/attempts/{aid}"
    data = {"understood": True, "consent": True}
    one = (await client.post(url + "/start", headers=resp, json=data)).json()
    two = (await client.post(url + "/start", headers=resp, json=data)).json()
    assert one["deadline_at"] == two["deadline_at"]
    attempt = await session.get(QuestionnaireAttempt, UUID(aid))
    attempt.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await session.commit()
    for _ in range(2):
        r = await client.get(url, headers=resp)
        assert r.status_code == 200, r.text
        assert (
            r.json()["status"] == "scored"
            and r.json()["answered"] == 0
            and "calculation" not in r.json()
        )
    assert (
        await client.put(
            url + "/answers/1", headers=resp, json={"revision": 1, "answer": "1"}
        )
    ).status_code == 409
    snapshot = (await client.get(f"/testing/attempts/{aid}", headers=admin)).json()[
        "calculation"
    ]
    assert snapshot["time_expired"] and snapshot["scales"][0]["raw"] == 0
    assert (
        await session.scalar(
            select(func.count())
            .select_from(TestResult)
            .where(TestResult.attempt_id == UUID(aid))
        )
        == 1
    )


def test_raven_uses_age_at_examination_without_interpolating():
    from app.api.modules.testing.interactive.annex import raven_age_group

    birth = date(1990, 11, 27)
    assert raven_age_group(birth, date(2021, 11, 26)) == "base"
    assert raven_age_group(birth, date(2021, 11, 27)) == "none"
    assert raven_age_group(birth, date(2025, 11, 27)) == "35"
