"""Verify the documented selection outcome on its anniversary in Kyiv."""

import hashlib
import json
from calendar import monthrange
from datetime import date

from fastapi import HTTPException
from sqlalchemy import select

from app.api.common.dates import kyiv_day
from app.api.modules.selection.models import (
    CaseEntry,
    CaseFile,
    CaseMaterial,
    CaseRegistration,
    SelectionCase,
)
from app.api.modules.testing.models import PpvCertificate


def anniversary(day: date):
    return day.replace(
        year=day.year + 1, day=min(day.day, monthrange(day.year + 1, day.month)[1])
    )


async def sources(db, pid, case_id=None):
    today = kyiv_day()
    earliest = date(today.year - 1, 1, 1)
    local = (
        select(
            PpvCertificate.id,
            PpvCertificate.certificate_date,
            SelectionCase.id,
            SelectionCase.referral,
        )
        .outerjoin(CaseMaterial, CaseMaterial.certificate_id == PpvCertificate.id)
        .outerjoin(SelectionCase, SelectionCase.id == CaseMaterial.case_id)
        .where(
            PpvCertificate.respondent_id == pid,
            PpvCertificate.certificate_date >= earliest,
        )
    )
    records = []
    for key, day, origin, referral in await db.execute(local):
        if case_id and origin == case_id:
            continue
        if day <= today <= anniversary(day):
            records.append(
                (str(key), day.isoformat(), (referral or {}).get("description", ""))
            )
    paper = (
        select(
            CaseFile,
            CaseEntry.request_data,
            CaseRegistration.registered,
            SelectionCase.referral,
        )
        .join(SelectionCase, SelectionCase.id == CaseFile.case_id)
        .outerjoin(CaseEntry, CaseEntry.id == CaseFile.id)
        .outerjoin(CaseRegistration, CaseRegistration.file_id == CaseFile.id)
        .where(
            SelectionCase.respondent_id == pid,
            CaseFile.issued >= earliest,
            CaseFile.kind.in_(("external_conclusion", "signed_final")),
        )
    )
    for file, entry, registered, referral in await db.execute(paper):
        if file.kind == "signed_final" and (file.case_id == case_id or not registered):
            continue
        if file.issued <= today <= anniversary(file.issued):
            activity = (
                (referral or {}).get("description", "")
                if file.kind == "signed_final"
                else (entry or {}).get("examined_activity", "")
            )
            records.append((str(file.id), file.issued.isoformat(), activity))
    return sorted(records)


async def status(db, case):
    records = await sources(db, case.respondent_id, case.id)
    activity = case.referral.get("description", "").strip().casefold()
    stamp = hashlib.sha256(
        json.dumps([activity, records], sort_keys=True).encode()
    ).hexdigest()
    evidence = await db.scalars(
        select(CaseEntry)
        .where(
            CaseEntry.case_id == case.id,
            CaseEntry.action.in_(("annual_review", "repeat_basis")),
        )
        .order_by(CaseEntry.revision.desc())
    )
    verdict = None
    exception = False
    for item in evidence:
        if item.request_data.get("annual_version") != stamp:
            continue
        if item.action == "repeat_basis" and verdict is None:
            exception = True
        elif verdict is None:
            verdict = item.request_data["review_outcome"]
            break
    return {
        "has_current": bool(records),
        "latest": max((r[1] for r in records), default=None),
        "same_activity": bool(
            activity and any(r[2].strip().casefold() == activity for r in records)
        ),
        "unknown_activity": any(not r[2].strip() for r in records),
        "review_outcome": verdict,
        "blocked": bool(records) and (verdict != "allow" or not exception),
        "exception_recorded": exception,
        "version": stamp,
    }


async def require_clear(db, case):
    check = await status(db, case)
    if check["blocked"]:
        raise HTTPException(
            409,
            "Є чинний висновок ППВ. Потрібні перевірка рівня 1 та документована підстава повтору.",
        )
    return check
