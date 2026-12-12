"""Unsubmitted form data belongs only to its author with current subject access."""

import json
from typing import Literal
from uuid import UUID

from dishka import FromDishka
from dishka.integrations.fastapi import DishkaRoute
from fastapi import APIRouter, HTTPException
from pydantic import Field, JsonValue
from sqlalchemy import select

from app.api.modules.adaptation import routes as adaptation
from app.api.modules.adaptation.models import AdaptationStage
from app.api.modules.adaptation.schema import StageNotes
from app.api.modules.care import routes as care
from app.api.modules.care.models import CarePlan
from app.api.modules.care.schema import Input, PlanNotes, VisitNotes
from app.api.modules.selection import routes as selection
from app.api.modules.selection.schema import Referral
from app.api.modules.users.models import User
from app.api.modules.workspace.models import ProfessionalDraft
from app.database.uow import UnitOfWork

router = APIRouter(route_class=DishkaRoute)
Kind = Literal[
    "visit", "plan", "new-plan", "stage", "case-referral", "case-action", "case-review"
]
action_fields = {
    "action",
    "occurred",
    "basis",
    "recipient",
    "review_note",
    "signatories",
}
allowed = {
    "visit": VisitNotes.model_fields,
    "plan": PlanNotes.model_fields,
    "new-plan": PlanNotes.model_fields,
    "stage": StageNotes.model_fields,
    "case-referral": Referral.model_fields,
    "case-action": action_fields,
    "case-review": action_fields,
}


class DraftUpdate(Input):
    source_revision: int = Field(ge=0)
    version: int = Field(ge=0)
    fields: dict[str, JsonValue] = Field(max_length=60)


async def source_revision(uow, user, kind, key, *, lock=False):
    db = uow.session
    if kind in ("visit", "new-plan"):
        care.require_writes()
        event, visit = await care.visit_context(uow, key, user, lock=lock)
        person_id = event.respondent_id
        revision = visit.revision if visit else 0
        closed = event.is_archived or event.status in ("cancelled", "completed")
        if kind == "new-plan":
            await care.person_access(uow, person_id, user)
            closed = (
                event.is_archived
                or event.status == "cancelled"
                or not visit
                or bool(visit.plan_id)
            )
    elif kind == "plan":
        care.require_writes()
        plan = await db.get(CarePlan, key, with_for_update=lock)
        if not plan:
            raise HTTPException(404, "План не знайдено")
        await care.plan_access(uow, plan, plan.respondent_id, user)
        person_id, revision, closed = (
            plan.respondent_id,
            plan.revision,
            plan.state != "active",
        )
    elif kind == "stage":
        adaptation.enable_writes()
        period_id = await db.scalar(
            select(AdaptationStage.period_id).where(AdaptationStage.id == key)
        )
        if not period_id:
            raise HTTPException(404, "Етап не знайдено")
        period = await adaptation.access(uow, period_id, user, lock=lock)
        stage = await adaptation.stage_for(uow, period, key)
        person_id, revision = period.respondent_id, stage.revision
        closed = (
            period.closed
            or stage.completed
            or (stage.ordinal <= 2 and not period.first_contract)
        )
    else:
        selection.writable()
        case = await selection.get_case(
            db, key, user, lock=lock, review=kind == "case-review"
        )
        if kind == "case-review":
            await selection.require_review(db, case, user)
        person_id, revision, closed = (
            case.respondent_id,
            case.revision,
            case.state not in ("open", "paused"),
        )
    if closed or (await db.get(User, person_id)).is_archived:
        raise HTTPException(409, "Запис закрито для редагування")
    return revision


def state(row, revision):
    if row and row.source_revision == revision:
        return {
            "source_revision": revision,
            "version": row.version,
            "fields": row.fields,
        }
    return {"source_revision": revision, "version": 0, "fields": {}}


async def visible_state(db, user, kind, key, row, revision):
    current = state(row, revision)
    if (
        kind == "case-action"
        and current["fields"].get("action") in selection.review_actions
    ):
        case = await db.get(selection.SelectionCase, key)
        if not await selection.can_review_case(db, case, user):
            return state(None, revision)
    return current


def validate_fields(kind, fields):
    if fields.keys() - set(allowed[kind]):
        raise HTTPException(422, "Чернетка містить сторонні поля")
    if len(json.dumps(fields, ensure_ascii=False).encode()) > 120_000:
        raise HTTPException(422, "Скоротіть текст чернетки")
    for name, value in fields.items():
        if name == "result_ids":
            valid = (
                isinstance(value, list)
                and len(value) <= 100
                and all(isinstance(v, str) and len(v) <= 36 for v in value)
            )
        elif name == "outgoing_referral":
            valid = value is None or (
                isinstance(value, dict)
                and not value.keys()
                - {"id", "issued_on", "kind", "recipient", "reason"}
                and all(
                    v is None or isinstance(v, str) and len(v) <= 5000
                    for v in value.values()
                )
            )
        elif name in {"by_phone", "video_consent"}:
            valid = isinstance(value, bool)
        else:
            valid = value is None or isinstance(value, str) and len(value) <= 5000
        if not valid:
            raise HTTPException(422, "Перевірте значення у полі чернетки")


@router.get("/drafts/{kind}/{key}")
async def read_draft(
    kind: Kind, key: UUID, uow: FromDishka[UnitOfWork], user: User = care.staff
):
    rev = await source_revision(uow, user, kind, key)
    row = await uow.session.get(ProfessionalDraft, (user.id, kind, key))
    return await visible_state(uow.session, user, kind, key, row, rev)


@router.put("/drafts/{kind}/{key}")
async def save_draft(
    kind: Kind,
    key: UUID,
    body: DraftUpdate,
    uow: FromDishka[UnitOfWork],
    user: User = care.staff,
):
    rev = await source_revision(uow, user, kind, key, lock=True)
    validate_fields(kind, body.fields)
    if (
        kind == "case-review"
        and body.fields
        and body.fields.get("action") not in selection.review_actions
    ):
        raise HTTPException(403, "Ця дія потребує доступу до справи")
    if kind == "case-action" and body.fields.get("action") in selection.review_actions:
        case = await uow.session.get(selection.SelectionCase, key)
        await selection.require_review(uow.session, case, user)
    row = await uow.session.get(ProfessionalDraft, (user.id, kind, key))
    current = await visible_state(uow.session, user, kind, key, row, rev)
    if rev != body.source_revision:
        raise HTTPException(409, "Запис оновлено. Відкрийте актуальну редакцію.")
    if body.fields == current["fields"]:
        return current
    if current["version"] != body.version:
        raise HTTPException(
            409, "Чернетку змінено в іншій вкладці. Перечитайте збережені поля."
        )
    if not row:
        row = ProfessionalDraft(author_id=user.id, kind=kind, subject_id=key)
        uow.session.add(row)
    row.source_revision, row.version, row.fields = (
        rev,
        current["version"] + 1,
        body.fields,
    )
    result = state(row, rev)
    await uow.session.commit()
    return result
