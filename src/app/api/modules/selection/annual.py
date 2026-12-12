"""Verify the documented selection outcome on its anniversary in Kyiv."""

import hashlib
import json
from calendar import monthrange
from collections import defaultdict
from datetime import date

from fastapi import HTTPException
from sqlalchemy import or_, select

from app.api.common.dates import kyiv_day
from app.api.modules.selection.models import (
    CaseEntry,
    CaseFile,
    CaseMaterial,
    CaseRegistration,
    SelectionCase,
)
from app.api.modules.testing.models import PpvCertificate

# asyncpg allows at most 32767 bind parameters per statement.
BATCH_SIZE = 30_000


def batches(keys):
    keys = list(keys)
    for offset in range(0, len(keys), BATCH_SIZE):
        yield keys[offset : offset + BATCH_SIZE]


def anniversary(day: date):
    return day.replace(
        year=day.year + 1, day=min(day.day, monthrange(day.year + 1, day.month)[1])
    )


def local_dates(today):
    return PpvCertificate.certificate_date.between(date(today.year - 1, 1, 1), today)


def paper_dates(today):
    return (
        CaseFile.issued.between(date(today.year - 1, 1, 1), today),
        or_(
            CaseFile.kind == "external_conclusion",
            (CaseFile.kind == "signed_final")
            & CaseRegistration.registered.is_not(None),
        ),
    )


def potential_source(today):
    """An inexpensive prefilter. Eligibility still depends on each individual case."""
    paper_origin = SelectionCase.__table__.alias()
    return or_(
        select(PpvCertificate.id)
        .where(
            PpvCertificate.respondent_id == SelectionCase.respondent_id,
            local_dates(today),
        )
        .exists(),
        select(CaseFile.id)
        .join(paper_origin, paper_origin.c.id == CaseFile.case_id)
        .outerjoin(CaseRegistration, CaseRegistration.file_id == CaseFile.id)
        .where(
            paper_origin.c.respondent_id == SelectionCase.respondent_id,
            *paper_dates(today),
        )
        .exists(),
    )


async def source_rows(db, people, today):
    by_person = defaultdict(list)
    for ids in batches(people):
        local = (
            select(
                PpvCertificate.respondent_id,
                PpvCertificate.id,
                PpvCertificate.certificate_date,
                SelectionCase.id,
                SelectionCase.referral,
            )
            .outerjoin(CaseMaterial, CaseMaterial.certificate_id == PpvCertificate.id)
            .outerjoin(SelectionCase, SelectionCase.id == CaseMaterial.case_id)
            .where(PpvCertificate.respondent_id.in_(ids), local_dates(today))
        )
        for person, key, issued, origin, referral in await db.execute(local):
            if today <= anniversary(issued):
                record = (
                    str(key),
                    issued.isoformat(),
                    (referral or {}).get("description", ""),
                )
                by_person[person].append((origin, record))
        paper = (
            select(
                SelectionCase.respondent_id,
                CaseFile.id,
                CaseFile.issued,
                CaseFile.case_id,
                CaseFile.kind,
                CaseEntry.request_data,
                SelectionCase.referral,
            )
            .join(SelectionCase, SelectionCase.id == CaseFile.case_id)
            .outerjoin(CaseEntry, CaseEntry.id == CaseFile.id)
            .outerjoin(CaseRegistration, CaseRegistration.file_id == CaseFile.id)
            .where(SelectionCase.respondent_id.in_(ids), *paper_dates(today))
        )
        for person, key, issued, origin, kind, entry, referral in await db.execute(
            paper
        ):
            if today <= anniversary(issued):
                if kind == "external_conclusion":
                    origin = None
                    activity = (entry or {}).get("examined_activity", "")
                else:
                    activity = (referral or {}).get("description", "")
                by_person[person].append(
                    (origin, (str(key), issued.isoformat(), activity))
                )
    return by_person


def records_for(rows, case_id):
    return sorted(
        record for origin, record in rows if case_id is None or origin != case_id
    )


async def sources(db, pid, case_id=None):
    rows = await source_rows(db, [pid], kyiv_day())
    return records_for(rows[pid], case_id)


def classify(case, records, evidence):
    activity = case.referral.get("description", "").strip().casefold()
    stamp = hashlib.sha256(
        json.dumps([activity, records], sort_keys=True).encode()
    ).hexdigest()
    verdict = None
    exception = False
    older_decision = False
    for action, data in evidence:
        if data.get("annual_version") != stamp:
            older_decision |= action == "annual_review"
        elif action == "repeat_basis":
            exception = True
        else:
            verdict = data["review_outcome"]
            break
    if not records:
        phase = "none"
    elif verdict is None:
        phase = "awaiting_decision"
    elif verdict != "allow":
        phase = "stopped"
    elif not exception:
        phase = "awaiting_basis"
    else:
        phase = "cleared"
    return {
        "has_current": bool(records),
        "latest": max((r[1] for r in records), default=None),
        "same_activity": bool(
            activity and any(r[2].strip().casefold() == activity for r in records)
        ),
        "unknown_activity": any(not r[2].strip() for r in records),
        "review_outcome": verdict,
        "blocked": phase in ("awaiting_decision", "awaiting_basis", "stopped"),
        "exception_recorded": exception,
        "version": stamp,
        "phase": phase,
        "redecision": phase == "awaiting_decision" and older_decision,
    }


async def statuses(db, cases, day):
    rows = await source_rows(db, {c.respondent_id for c in cases}, day)
    evidence = defaultdict(list)
    for ids in batches(c.id for c in cases):
        q = (
            select(CaseEntry.case_id, CaseEntry.action, CaseEntry.request_data)
            .where(
                CaseEntry.case_id.in_(ids),
                CaseEntry.action.in_(("annual_review", "repeat_basis")),
            )
            .order_by(CaseEntry.case_id, CaseEntry.revision.desc())
        )
        for key, action, data in await db.execute(q):
            evidence[key].append((action, data))
    return {
        c.id: classify(c, records_for(rows[c.respondent_id], c.id), evidence[c.id])
        for c in cases
    }


async def status(db, case):
    return (await statuses(db, [case], kyiv_day()))[case.id]


async def require_clear(db, case):
    check = await status(db, case)
    if check["blocked"]:
        raise HTTPException(
            409,
            "Є чинний висновок ППВ. Потрібні перевірка рівня 1 та документована підстава повтору.",
        )
    return check
