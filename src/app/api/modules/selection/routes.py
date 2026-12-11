"""Referral registration, evidence inventory and signed records provided by staff."""

import base64
import hashlib
from datetime import date
from importlib.resources import files
from typing import Literal
from uuid import UUID, uuid4

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import String, cast, literal, or_, select
from sqlalchemy.orm import aliased

from app.api.common.dates import kyiv_day
from app.api.common.scans import decode_scan
from app.api.modules.care.documents import name
from app.api.modules.care.routes import commit, conflict, private_response, staff
from app.api.modules.events.models import Event
from app.api.modules.selection import annual
from app.api.modules.selection.models import (
    CaseEntry,
    CaseFile,
    CaseMaterial,
    CaseRegistration,
    SelectionCase,
)
from app.api.modules.selection.schema import (
    REGISTERED_FORMS,
    Attach,
    Create,
    Decision,
    Kind,
    Move,
    Register,
    Update,
    Upload,
)
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.models import (
    InterviewProtocol,
    Methodic,
    PpvCertificate,
    PpvProtocol,
    TestResult,
)
from app.api.modules.testing.workflow.models import Assessment, AssessmentItem
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import RespondentAssignment, User
from app.api.modules.users.services.professional_access import (
    current_assignment,
    subordinate_ids,
)
from app.api.modules.workspace.models import discard_submitted_draft
from app.database.uow import UnitOfWork
from app.settings import get_config

router = APIRouter(route_class=DishkaRoute, dependencies=[Depends(private_response)])
sources = {
    "event": (Event, "psychologist_id", "date"),
    "interview": (InterviewProtocol, "psychologist_id", "interview_date"),
    "result": (TestResult, "psychologist_id", "test_date"),
    "assessment": (Assessment, "owner_id", "created_at"),
    "attempt": (QuestionnaireAttempt, "assigned_by_id", "created_at"),
    "certificate": (PpvCertificate, "psychologist_id", "certificate_date"),
    "protocol": (PpvProtocol, "psychologist_id", "protocol_date"),
}


def today():
    return kyiv_day()


def leader(user):
    return user.role == UserRole.admin and user.id in get_config().care_leaders


def clerk(user):
    return (
        user.role == UserRole.psychologist and user.id in get_config().care_registrars
    )


def assigned(person):
    a = RespondentAssignment
    day = today()
    return select(a.psychologist_id).where(
        a.respondent_id == person,
        *current_assignment(day),
        cast(a.scopes, String).contains('"ppv"'),
    )


def visible(user):
    if leader(user):
        return True
    if user.role != UserRole.psychologist:
        return False
    return (SelectionCase.owner_id == user.id) & SelectionCase.owner_id.in_(
        assigned(SelectionCase.respondent_id)
    )


def writable():
    if not get_config().selection_writes_enabled:
        raise HTTPException(409, "Запис справ призупинено")


async def review_area(db, user):
    if leader(user):
        return True
    covered = await subordinate_ids(db, user, today())
    if covered is None:
        # The clinical centre mandate is verified by the selection module itself.
        return (
            user.role == UserRole.psychologist and user.id in get_config().care_leaders
        )
    return SelectionCase.owner_id.in_(covered - {user.id}) if covered else False


async def get_case(db, key, user, lock=False, review=False):
    permitted = visible(user)
    if review:
        permitted = or_(permitted, await review_area(db, user))
    q = select(SelectionCase).where(SelectionCase.id == key, permitted)
    if lock:
        q = q.with_for_update()
    row = await db.scalar(q)
    if row is None:
        raise HTTPException(404, "Справу не знайдено або доступ відсутній")
    return row


def summary(c):
    return {
        "id": c.id,
        "respondent_id": c.respondent_id,
        "owner_id": c.owner_id,
        "previous_id": c.previous_id,
        "opened": c.opened,
        "state": c.state,
        "stage": c.stage,
        "revision": c.revision,
        "referral": c.referral,
    }


def file_meta(f):
    return {
        "id": f.id,
        "kind": f.kind,
        "title": f.title,
        "number": f.number,
        "pages": f.pages,
        "issued": f.issued,
        "recipient": f.recipient,
    }


async def detail(db, c, user):
    person = await db.get(User, c.respondent_id)
    owner = await db.get(User, c.owner_id)
    ordinary = (
        leader(user)
        or user.id == c.owner_id
        and user.id in await db.scalars(assigned(c.respondent_id))
    )
    can_review = leader(user) or bool(
        await db.scalar(
            select(SelectionCase.id).where(
                SelectionCase.id == c.id, await review_area(db, user)
            )
        )
    )
    history = (
        await db.execute(
            select(CaseEntry, User)
            .join(User, User.id == CaseEntry.author_id)
            .where(
                CaseEntry.case_id == c.id,
                True
                if ordinary
                else CaseEntry.action.in_(("annual_review", "repeat_basis")),
            )
            .order_by(CaseEntry.revision)
        )
    ).all()
    evidence = (
        await db.execute(
            select(CaseFile, CaseRegistration)
            .outerjoin(CaseRegistration, CaseRegistration.file_id == CaseFile.id)
            .where(
                CaseFile.case_id == c.id,
                True
                if ordinary
                else CaseFile.kind.in_(("protocol", "external_conclusion")),
            )
            .order_by(CaseFile.created_at, CaseFile.id)
        )
    ).all()
    external = {
        e.id: e.request_data
        for e, _ in history
        if e.action == "file" and e.request_data.get("kind") == "external_conclusion"
    }
    if not ordinary:
        ids = [f.id for f, _ in evidence if f.kind == "external_conclusion"]
        if ids:
            external = dict(
                (
                    await db.execute(
                        select(CaseEntry.id, CaseEntry.request_data).where(
                            CaseEntry.id.in_(ids)
                        )
                    )
                ).all()
            )
    clerks = (
        await db.scalars(
            select(User)
            .where(
                User.id.in_(get_config().care_registrars),
                User.role == UserRole.psychologist,
                User.is_active.is_(True),
                User.is_archived.is_(False),
            )
            .order_by(User.last_name, User.username)
        )
    ).all()
    links = (
        await db.scalars(
            select(CaseMaterial)
            .where(CaseMaterial.case_id == c.id, ordinary)
            .order_by(CaseMaterial.created_at)
        )
    ).all()
    linked = []
    for kind, (model, _, _) in sources.items():
        ids = [
            getattr(link, kind + "_id") for link in links if getattr(link, kind + "_id")
        ]
        if not ids:
            continue
        rows = (
            await db.execute(
                source_query(c, user, kind).where(model.id.in_(ids)).order_by(model.id)
            )
        ).mappings()
        linked.extend(dict(row) | {"kind": kind} for row in rows)
    return summary(c) | {
        "person": name(person),
        "owner": name(owner),
        "consent": c.consent if ordinary else {},
        "review_only": not ordinary,
        "can_review": can_review,
        "registrars": [{"id": who.id, "name": name(who)} for who in clerks]
        if ordinary
        else [],
        "can_transfer": leader(user),
        "annual": await annual.status(db, c),
        "can_write": get_config().selection_writes_enabled,
        "history": [
            {
                "action": e.action,
                "occurred": e.occurred,
                "author": name(who),
                "basis": e.request_data.get("basis", ""),
                "review_outcome": e.request_data.get("review_outcome"),
                "review_note": e.request_data.get("review_note"),
                "recipient": e.request_data.get("recipient")
                if e.action == "outgoing_referral"
                else None,
                "signatories": e.request_data.get("signatories", [])
                if e.action == "minutes"
                else [],
                "document_id": e.request_data.get("document_id"),
                "revision": e.revision,
            }
            for e, who in history
        ],
        "files": [
            file_meta(f)
            | {
                key: external[f.id].get(key)
                for key in ("origin_unit", "examined_activity", "issued_by")
                if f.id in external
            }
            | (
                {
                    "number": r.number,
                    "registered": r.registered,
                    "awaiting": not r.registered,
                }
                if r
                else {}
            )
            for f, r in evidence
        ],
        "materials": linked,
    }


@router.get("")
async def journal(
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    respondent_id: UUID | None = None,
    owner_id: UUID | None = None,
    state: Literal["open", "paused", "closed", "refused"] | None = None,
    since: date | None = None,
    until: date | None = None,
    offset: int = Query(0, ge=0),
):
    owner = aliased(User)
    q = (
        select(SelectionCase, User, owner)
        .join(User, User.id == SelectionCase.respondent_id)
        .join(owner, owner.id == SelectionCase.owner_id)
        .where(or_(visible(user), await review_area(uow.session, user)))
    )
    if since and until and since > until:
        raise HTTPException(422, "Перевірте період")
    if respondent_id:
        q = q.where(SelectionCase.respondent_id == respondent_id)
    if owner_id:
        q = q.where(SelectionCase.owner_id == owner_id)
    if state:
        q = q.where(SelectionCase.state == state)
    if since:
        q = q.where(SelectionCase.opened >= since)
    if until:
        q = q.where(SelectionCase.opened <= until)
    rows = (
        await uow.session.execute(
            q.order_by(
                SelectionCase.opened.desc(),
                SelectionCase.created_at.desc(),
                SelectionCase.id.desc(),
            )
            .offset(offset)
            .limit(26)
        )
    ).all()
    permitted = leader(user) or (
        user.role == UserRole.psychologist
        and (
            not respondent_id
            or user.id in (await uow.session.scalars(assigned(respondent_id))).all()
        )
    )
    owners = []
    if leader(user):
        owners = (
            await uow.session.scalars(
                select(User)
                .where(User.id.in_(select(SelectionCase.owner_id)))
                .order_by(User.last_name, User.username)
            )
        ).all()
    return {
        "items": [
            summary(c) | {"person": name(p), "owner": name(o)} for c, p, o in rows[:25]
        ],
        "owners": [{"id": o.id, "name": name(o)} for o in owners],
        "more": len(rows) > 25,
        "can_create": bool(permitted and get_config().selection_writes_enabled),
    }


@router.get("/registrations/pending")
async def pending_registration(uow: FromDishka[UnitOfWork], user: User = staff):
    if not clerk(user):
        return []
    rows = (
        (
            await uow.session.execute(
                select(
                    CaseRegistration.id,
                    CaseFile.title,
                    CaseFile.kind,
                    CaseFile.recipient,
                    CaseFile.issued,
                )
                .join(CaseFile, CaseFile.id == CaseRegistration.file_id)
                .where(
                    CaseRegistration.registrar_id == user.id,
                    CaseRegistration.registered.is_(None),
                )
                .order_by(CaseRegistration.created_at)
            )
        )
        .mappings()
        .all()
    )
    return [
        dict(r) | {"can_write": get_config().selection_writes_enabled} for r in rows
    ]


async def packet(uow, id, user, lock=False):
    if not clerk(user):
        raise HTTPException(403, "Потрібне призначення діловода")
    q = select(CaseRegistration).where(
        CaseRegistration.id == id, CaseRegistration.registrar_id == user.id
    )
    if lock:
        q = q.with_for_update()
    r = await uow.session.scalar(q)
    if not r:
        raise HTTPException(404, "Пакет не знайдено")
    return r


@router.get("/registrations/{id}/scan")
async def packet_scan(id: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    r = await packet(uow, id, user)
    return await scanned(uow.session, r.file_id)


@router.post("/registrations/{id}/record")
async def register(
    id: UUID, body: Register, uow: FromDishka[UnitOfWork], user: User = staff
):
    writable()
    r = await packet(uow, id, user, True)
    if r.registered:
        if (r.request_id, r.number, r.registered) != (
            body.request_id,
            body.number,
            body.registered,
        ):
            raise HTTPException(409, "Довідку вже зареєстровано")
        return {"id": r.id}
    f = await uow.session.get(CaseFile, r.file_id)
    if not f.issued <= body.registered <= today():
        raise HTTPException(422, "Перевірте дату реєстрації")
    c = await uow.session.get(SelectionCase, f.case_id, with_for_update=True)
    await uow.session.scalar(
        select(User.id).where(User.id == c.respondent_id).with_for_update()
    )
    r.request_id, r.number, r.registered = body.request_id, body.number, body.registered
    record(
        uow,
        c,
        user,
        "registration",
        {"number": body.number, "file_id": str(f.id)},
        body.request_id,
        body.registered,
    )
    await commit(uow)
    return {"id": r.id}


@router.get("/for/{kind}/{material_id}")
async def containing_case(
    kind: Kind, material_id: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    q = (
        select(SelectionCase)
        .join(CaseMaterial, CaseMaterial.case_id == SelectionCase.id)
        .where(visible(user), getattr(CaseMaterial, kind + "_id") == material_id)
    )
    c = await uow.session.scalar(q)
    return (
        {"id": c.id, "number": c.referral.get("number"), "opened": c.opened}
        if c
        else None
    )


@router.get("/{key}")
async def read(key: UUID, uow: FromDishka[UnitOfWork], user: User = staff):
    return await detail(
        uow.session, await get_case(uow.session, key, user, review=True), user
    )


def record(uow, c, user, operation, payload, request_id, day):
    c.revision += 1
    uow.session.add(
        CaseEntry(
            id=request_id,
            case_id=c.id,
            author_id=user.id,
            action=operation,
            revision=c.revision,
            occurred=day,
            request_data=payload,
        )
    )


async def command(uow, key, user, body, kind, data):
    writable()
    c = await get_case(
        uow.session, key, user, True, review=kind in ("annual_review", "repeat_basis")
    )
    old = await uow.session.get(CaseEntry, body.request_id)
    if old:
        prior = {k: v for k, v in old.request_data.items() if k != "annual_version"}
        if (old.case_id, old.action, old.author_id, prior) != (
            c.id,
            kind,
            user.id,
            data,
        ):
            raise HTTPException(409, conflict)
        return c, True
    if c.revision != body.revision or c.state in ("refused", "closed"):
        raise HTTPException(409, conflict)
    await uow.session.scalar(
        select(User.id).where(User.id == c.respondent_id).with_for_update()
    )
    preliminary = {
        "annual_review",
        "repeat_basis",
        "refuse",
        "withdraw",
        "pause",
        "referral",
        "transfer",
    }
    permitted_file = kind == "file" and data.get("kind") in {
        "external_conclusion",
        "protocol",
        "consent",
        "representative",
        "referral",
        "other",
    }
    if kind not in preliminary and not permitted_file:
        await annual.require_clear(uow.session, c)
    return c, False


@router.put("/{key}")
async def create(
    key: UUID, body: Create, uow: FromDishka[UnitOfWork], user: User = staff
):
    writable()
    db = uow.session
    pid = body.respondent_id
    person = await db.scalar(
        select(User.id)
        .where(User.id == pid, User.role == UserRole.respondent)
        .with_for_update()
    )
    if not person:
        raise HTTPException(404, "Картку не знайдено")
    owners = set((await db.scalars(assigned(pid))).all())
    if not leader(user) and user.id not in owners:
        raise HTTPException(403, "Потрібне чинне закріплення за ППВ")
    if len(owners) != 1:
        raise HTTPException(409, "Уточніть відповідального за напрямом ППВ")
    previous = body.previous_id
    data = body.model_dump(mode="json")
    c = await db.get(SelectionCase, key)
    if c:
        c = await get_case(db, key, user)
        first = await db.scalar(
            select(CaseEntry).where(CaseEntry.case_id == key, CaseEntry.revision == 1)
        )
        if not first or first.author_id != user.id or first.request_data != data:
            raise HTTPException(409, conflict)
        return await detail(db, c, user)
    if previous:
        old = await get_case(db, previous, user)
        if old.respondent_id != pid or old.state not in ("closed", "refused"):
            raise HTTPException(422, "Оберіть завершену попередню справу цієї людини")
    c = SelectionCase(
        id=key,
        respondent_id=pid,
        owner_id=owners.pop(),
        previous_id=previous,
        opened=today(),
        stage=0,
        state="open",
        revision=0,
        referral=data["referral"],
        consent={},
    )
    db.add(c)
    await uow.flush()
    record(uow, c, user, "create", data, uuid4(), today())
    await commit(uow)
    return await detail(db, c, user)


@router.patch("/{key}")
async def update(
    key: UUID, body: Update, uow: FromDishka[UnitOfWork], user: User = staff
):
    data = body.referral.model_dump(mode="json")
    c, retry = await command(uow, key, user, body, "referral", data)
    if not retry:
        await discard_submitted_draft(uow.session, user, key, "case-referral")
        c.referral = data
        record(uow, c, user, "referral", data, body.request_id, today())
        await commit(uow)
    return await detail(uow.session, c, user)


@router.post("/{key}/actions")
async def decision(
    key: UUID, body: Decision, uow: FromDishka[UnitOfWork], user: User = staff
):
    data = body.model_dump(mode="json", exclude={"revision", "request_id"})
    for field in (
        "review_outcome",
        "review_note",
        "checked_version",
        "activity_checked",
        "documents_checked",
        "recipient",
    ):
        if not data[field]:
            del data[field]
    c, retry = await command(uow, key, user, body, body.action, data)
    if retry:
        return await detail(uow.session, c, user)
    action = body.action
    if not c.opened <= body.occurred <= today():
        raise HTTPException(422, "Перевірте дату запису")
    doc = (
        await uow.session.get(CaseFile, body.document_id) if body.document_id else None
    )
    if body.document_id and (
        not doc or doc.case_id != key or doc.issued > body.occurred
    ):
        raise HTTPException(
            422, "Документ не належить цьому запису або має пізнішу дату"
        )
    if action == "annual_review":
        if not await uow.session.scalar(
            select(SelectionCase.id).where(
                SelectionCase.id == c.id, await review_area(uow.session, user)
            )
        ):
            raise HTTPException(403, "Перевірку проводить уповноважений керівник ППВ")
        check = await annual.status(uow.session, c)
        if not check["has_current"] or check["version"] != body.checked_version:
            raise HTTPException(
                409, "Склад попередніх висновків змінився. Оновіть справу."
            )
        if not body.review_outcome:
            raise HTTPException(422, "Укажіть рішення за результатом перевірки")
        data["annual_version"] = check["version"]
    elif action == "outgoing_referral":
        if not body.basis or not body.recipient:
            raise HTTPException(422, "Укажіть підставу та адресата направлення")
    elif action in ("minutes", "repeat_basis"):
        if not leader(user) and (
            action != "repeat_basis"
            or not await uow.session.scalar(
                select(SelectionCase.id).where(
                    SelectionCase.id == c.id, await review_area(uow.session, user)
                )
            )
        ):
            raise HTTPException(403, "Запис підтверджує уповноважений керівник")
        if (
            action == "repeat_basis"
            and not leader(user)
            and user.id != c.owner_id
            and doc
            and doc.kind != "protocol"
        ):
            raise HTTPException(422, "Оберіть підписаний протокол")
        if not body.basis or not doc or doc.kind not in ("protocol", "other"):
            raise HTTPException(422, "Додайте підписаний документ та зазначте підставу")
        if action == "minutes" and (
            not body.conflicts_checked
            or len({n.casefold() for n in body.signatories if n}) < 3
        ):
            raise HTTPException(
                422,
                "Перевірте склад комісії та підтвердьте перевірку конфлікту інтересів",
            )
        if action == "repeat_basis":
            check = await annual.status(uow.session, c)
            if not (c.previous_id or check["has_current"]):
                raise HTTPException(422, "Це рішення належить повторній процедурі")
            if check["has_current"] and check["review_outcome"] != "allow":
                raise HTTPException(409, "Спочатку перевірте чинний висновок")
            data["annual_version"] = check["version"]
    elif action == "transfer":
        if not leader(user) or not body.basis:
            raise HTTPException(403, "Передачу з підставою фіксує керівник")
        owners = set((await uow.session.scalars(assigned(c.respondent_id))).all())
        if len(owners) != 1 or c.owner_id in owners:
            raise HTTPException(409, "Спочатку змініть чинне закріплення ППВ")
        c.owner_id = owners.pop()
    elif action in ("consent", "refuse", "withdraw"):
        if not doc or doc.kind != "consent":
            raise HTTPException(422, "Долучіть підписане волевиявлення цієї особи")
        if c.consent.get("document_id") == str(doc.id):
            raise HTTPException(
                409, "Для нового волевиявлення долучіть окремий підписаний документ"
            )
        if c.consent.get("decision") == "consent" and action == "refuse":
            raise HTTPException(409, "Для наданої згоди оберіть припинення участі")
        if action == "withdraw" and c.consent.get("decision") != "consent":
            raise HTTPException(409, "Попередньої згоди немає")
        person = await uow.session.get(User, c.respondent_id)
        birth = person.birth_date
        if action == "consent" and (not birth or birth > body.occurred):
            raise HTTPException(
                422, "Уточніть дату народження у картці перед реєстрацією згоди"
            )
        if (
            action == "consent"
            and birth
            and (
                body.occurred.year
                - birth.year
                - ((body.occurred.month, body.occurred.day) < (birth.month, birth.day))
            )
            < 18
        ):
            rep = await uow.session.scalar(
                select(CaseFile.id).where(
                    CaseFile.case_id == key,
                    CaseFile.kind == "representative",
                    CaseFile.issued <= body.occurred,
                )
            )
            if not rep:
                raise HTTPException(422, "Долучіть документ законного представника")
        c.consent = {
            "decision": action,
            "occurred": data["occurred"],
            "recording": body.recording if action == "consent" else "unrecorded",
            "document_id": data["document_id"],
        }
        if action != "consent":
            c.state = "refused"
    elif action == "resume" and c.state == "paused":
        c.state = "open"
    elif action == "pause" and c.state == "open" and body.basis:
        c.state = "paused"
    elif action == "stage" and c.state == "open" and c.stage < 5:
        if (
            not body.basis
            or not doc
            or doc.kind
            not in ("referral", "examination", "interview", "protocol", "other")
        ):
            raise HTTPException(
                422, "Вкажіть підставу й долучений документ проведеного етапу"
            )
        if not c.referral.get("number") or not c.referral.get("dated"):
            raise HTTPException(422, "Уточніть номер і дату направлення")
        if c.consent.get("decision") != "consent":
            raise HTTPException(422, "Спочатку зафіксуйте підписану згоду")
        if c.stage == 1 and not (
            body.documents_checked
            and body.activity_checked
            and c.referral.get("description", "").strip()
        ):
            raise HTTPException(
                422,
                "Перед етапом II уточніть вид діяльності та підтвердьте обидві перевірки",
            )
        c.stage += 1
    elif (
        action == "close"
        and c.state == "open"
        and c.stage == 5
        and doc
        and doc.kind == "protocol"
    ):
        c.state = "closed"
    else:
        raise HTTPException(409, "Для поточного стану ця дія недоступна")
    await discard_submitted_draft(uow.session, user, key, "case-action", "case-review")
    record(uow, c, user, action, data, body.request_id, body.occurred)
    await commit(uow)
    return await detail(uow.session, c, user)


def source_query(c, user, kind):
    model, owner, when = sources[kind]
    titles = {
        "event": Event.content,
        "assessment": Assessment.name,
        "result": select(Methodic.name)
        .where(Methodic.id == TestResult.methodic_id)
        .scalar_subquery(),
        "attempt": select(QuestionnaireVersion.title)
        .where(QuestionnaireVersion.id == QuestionnaireAttempt.version_id)
        .scalar_subquery(),
    }
    q = select(
        model.id.label("id"),
        getattr(model, when).label("dated"),
        titles.get(kind, literal(None)).label("title"),
    ).where(model.respondent_id == c.respondent_id)
    if hasattr(model, "activity_type"):
        q = q.where(model.activity_type == "ppv")
    if not leader(user):
        q = q.where(getattr(model, owner) == user.id)
    return q


@router.get("/{key}/available/{kind}")
async def available(
    key: UUID,
    kind: Kind,
    uow: FromDishka[UnitOfWork],
    user: User = staff,
    offset: int = Query(0, ge=0),
):
    c = await get_case(uow.session, key, user)
    model, _, when = sources[kind]
    attr = getattr(CaseMaterial, kind + "_id")
    q = (
        source_query(c, user, kind)
        .where(~select(attr).where(attr == model.id).exists())
        .order_by(getattr(model, when).desc(), model.id)
        .offset(offset)
        .limit(26)
    )
    rows = (await uow.session.execute(q)).mappings().all()
    return {"items": rows[:25], "more": len(rows) > 25}


async def check_related(db, c, kind, row):
    # Do not split the graph of an explicitly related interview, event and certificate between procedures.
    related = [
        (k, getattr(row, k + "_id", None))
        for k in ("event", "interview", "attempt", "certificate")
    ]
    if kind == "assessment":
        children = (
            await db.scalars(
                select(AssessmentItem.attempt_id).where(
                    AssessmentItem.assessment_id == row.id
                )
            )
        ).all()
        related.extend(("attempt", id_) for id_ in children)
    elif kind == "attempt":
        parent = await db.scalar(
            select(AssessmentItem.assessment_id).where(
                AssessmentItem.attempt_id == row.id
            )
        )
        related.append(("assessment", parent))
    for parent_kind, parent_id in related:
        if not parent_id:
            continue
        parent_model = sources[parent_kind][0]
        match = select(parent_model.id).where(
            parent_model.id == parent_id,
            parent_model.respondent_id == c.respondent_id,
        )
        if hasattr(parent_model, "activity_type"):
            match = match.where(parent_model.activity_type == "ppv")
        if not await db.scalar(match):
            raise HTTPException(
                409, "Перевірте респондента й напрям пов’язаного матеріалу"
            )
        other = await db.scalar(
            select(CaseMaterial.id).where(
                getattr(CaseMaterial, parent_kind + "_id") == parent_id,
                CaseMaterial.case_id != c.id,
            )
        )
        if other:
            raise HTTPException(409, "Пов’язаний матеріал належить іншій справі")
    if kind == "certificate" and row.previous_certificate_id:
        prior = await db.scalar(
            select(CaseMaterial.case_id).where(
                CaseMaterial.certificate_id == row.previous_certificate_id
            )
        )
        if not prior or prior != c.previous_id:
            raise HTTPException(
                409,
                "Попередня довідка має належати попередній справі цього респондента",
            )

    for child, (child_model, _, _) in sources.items():
        parent_fk = getattr(child_model, kind + "_id", None)
        if parent_fk is None:
            continue
        q = (
            select(CaseMaterial.id)
            .join(
                child_model,
                child_model.id == getattr(CaseMaterial, child + "_id"),
            )
            .where(parent_fk == row.id, CaseMaterial.case_id != c.id)
        )
        if await db.scalar(q):
            raise HTTPException(409, "Пов’язаний матеріал належить іншій справі")


@router.post("/{key}/materials")
async def attach(
    key: UUID, body: Attach, uow: FromDishka[UnitOfWork], user: User = staff
):
    data = body.model_dump(mode="json", exclude={"request_id", "revision"})
    c, retry = await command(uow, key, user, body, "attach", data)
    if not retry:
        await uow.session.scalar(
            select(User.id).where(User.id == c.respondent_id).with_for_update()
        )
        kind = body.kind
        model = sources[kind][0]
        q = (
            source_query(c, user, kind)
            .where(model.id == body.material_id)
            .with_for_update()
        )
        if (await uow.session.execute(q)).first() is None:
            raise HTTPException(404, "Матеріал цього респондента недоступний")
        row = await uow.session.get(model, body.material_id)
        await check_related(uow.session, c, kind, row)
        attr = getattr(CaseMaterial, kind + "_id")
        existing = await uow.session.scalar(
            select(CaseMaterial).where(attr == body.material_id)
        )
        if existing and existing.case_id != key:
            raise HTTPException(409, "Матеріал уже в іншій справі")
        if not existing:
            uow.session.add(
                CaseMaterial(case_id=key, **{kind + "_id": body.material_id})
            )
        record(uow, c, user, "attach", data, body.request_id, today())
        await commit(uow)
    return await detail(uow.session, c, user)


@router.post("/{key}/move")
async def move_material(
    key: UUID, body: Move, uow: FromDishka[UnitOfWork], user: User = staff
):
    writable()
    if not leader(user):
        raise HTTPException(403, "Переприв’язку матеріалу підтверджує керівник")
    if key == body.target_id:
        raise HTTPException(422, "Оберіть іншу справу")
    db = uow.session
    locked = {
        id_: await get_case(db, id_, user, True)
        for id_ in sorted((key, body.target_id))
    }
    origin, target = locked[key], locked[body.target_id]
    vals = body.model_dump(mode="json", exclude={"request_id", "revision"})
    entry = await db.get(CaseEntry, body.request_id)
    if entry:
        if (entry.action, entry.case_id, entry.author_id, entry.request_data) != (
            "move_out",
            key,
            user.id,
            vals,
        ):
            raise HTTPException(409, conflict)
        return await detail(db, origin, user)
    if (
        origin.respondent_id != target.respondent_id
        or origin.state not in ("open", "paused")
        or target.state not in ("open", "paused")
        or origin.revision != body.revision
        or target.revision != body.target_revision
    ):
        raise HTTPException(
            409,
            "Оберіть доступну відкриту справу цієї ж людини та перевірте її редакцію",
        )
    await db.scalar(
        select(User.id).where(User.id == origin.respondent_id).with_for_update()
    )
    await annual.require_clear(db, target)
    link = await db.scalar(
        select(CaseMaterial)
        .where(
            getattr(CaseMaterial, body.kind + "_id") == body.material_id,
            CaseMaterial.case_id == key,
        )
        .with_for_update()
    )
    if not link:
        raise HTTPException(404, "Матеріал у цій справі не знайдено")
    row = await db.get(sources[body.kind][0], body.material_id)
    await check_related(db, target, body.kind, row)
    link.case_id = target.id
    record(uow, origin, user, "move_out", vals, body.request_id, today())
    record(
        uow, target, user, "move_in", vals | {"source_id": str(key)}, uuid4(), today()
    )
    await commit(uow)
    return await detail(db, origin, user)


@router.post("/{key}/files")
async def add_file(
    key: UUID, body: Upload, uow: FromDishka[UnitOfWork], user: User = staff
):
    raw, mime = decode_scan(body.scan)
    data = body.model_dump(mode="json", exclude={"request_id", "revision", "scan"})
    if body.kind != "external_conclusion":
        for field in ("origin_unit", "examined_activity", "issued_by"):
            data.pop(field)
    if body.source_certificate_id is None:
        data.pop("source_certificate_id", None)
    data["sha256"] = hashlib.sha256(raw).hexdigest()
    c, retry = await command(uow, key, user, body, "file", data)
    if not retry:
        if body.source_certificate_id and (
            body.kind not in REGISTERED_FORMS
            or not await uow.session.scalar(
                select(CaseMaterial.id).where(
                    CaseMaterial.case_id == key,
                    CaseMaterial.certificate_id == body.source_certificate_id,
                )
            )
        ):
            raise HTTPException(422, "Оберіть висновок ППВ, долучений до цієї справи")
        if body.issued > today():
            raise HTTPException(422, "Перевірте дату документа")
        if body.kind in REGISTERED_FORMS:
            registrar = await uow.session.get(User, body.registrar_id)
            if (
                not registrar
                or not clerk(registrar)
                or not registrar.is_active
                or registrar.is_archived
            ):
                raise HTTPException(422, "Оберіть чинного психолога-діловода")
        uow.session.add(
            CaseFile(
                id=body.request_id,
                case_id=key,
                kind=body.kind,
                title=body.title,
                number=body.number or None,
                pages=body.pages,
                issued=body.issued,
                recipient=body.recipient,
                mime=mime,
                content=raw,
            )
        )
        if body.kind in REGISTERED_FORMS:
            await uow.flush()
            uow.session.add(
                CaseRegistration(
                    file_id=body.request_id, registrar_id=body.registrar_id
                )
            )
        record(uow, c, user, "file", data, body.request_id, today())
        await commit(uow)
    return await detail(uow.session, c, user)


@router.get("/{key}/files/{fid}")
async def original(
    key: UUID, fid: UUID, uow: FromDishka[UnitOfWork], user: User = staff
):
    c = await get_case(uow.session, key, user, review=True)
    ordinary = leader(user) or (
        user.id == c.owner_id
        and user.id in await uow.session.scalars(assigned(c.respondent_id))
    )
    belongs = await uow.session.scalar(
        select(CaseFile.id).where(
            CaseFile.id == fid,
            CaseFile.case_id == key,
            True
            if ordinary
            else CaseFile.kind.in_(("protocol", "external_conclusion")),
        )
    )
    if not belongs:
        raise HTTPException(404, "Файл не знайдено")
    return await scanned(uow.session, fid)


async def scanned(db, fid):
    row = (
        await db.execute(
            select(CaseFile.mime, CaseFile.content).where(CaseFile.id == fid)
        )
    ).one_or_none()
    if not row:
        raise HTTPException(404, "Файл не знайдено")
    return {
        "mime": row.mime,
        "data": base64.b64encode(row.content).decode(),
        "filename": "Документ-"
        + str(fid)[:8]
        + (".pdf" if row.mime == "application/pdf" else ".jpg"),
    }


@router.get("/{key}/forms/{form}")
async def form(
    key: UUID, form: Literal["I", "IV"], uow: FromDishka[UnitOfWork], user: User = staff
):
    c = await get_case(uow.session, key, user)
    source = files("app.api.modules.selection").joinpath(
        "data", f"selection_G_{form}.docx"
    )
    if form == "I":
        raw = source.read_bytes()
    else:
        data = await detail(uow.session, c, user)
        person = await uow.session.get(User, c.respondent_id)
        from app.api.modules.selection.documents import inventory

        raw = inventory(source, data, person)
    return {
        "filename": f"ППВ-Г-{form}.docx",
        "mime": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "data": base64.b64encode(raw).decode(),
    }
