from uuid import uuid5

from fastapi import HTTPException
from sqlalchemy import case, func, select, update
from sqlalchemy.exc import IntegrityError

from app.api.modules.testing.interactive.models import QuestionnaireAttempt as Attempt
from app.api.modules.testing.interactive.schema import AssignAttempt
from app.api.modules.testing.interactive.service import visibility
from app.api.modules.testing.models import (
    InterviewProtocol,
    Methodic,
    PpvCertificate,
    PpvProtocol,
)
from app.api.modules.testing.workflow.models import (
    Assessment,
    AssessmentHistory,
    AssessmentItem,
    AssessmentTemplate,
)
from app.api.modules.users.enums import UserRole


def assessment_status(total, completed, cancelled, started):
    if completed == total:
        return "completed"
    if cancelled == total:
        return "cancelled"
    if cancelled:
        return "interrupted"
    return "in_progress" if started or completed else "assigned"


async def attempt_assessments(db, attempt_ids, user):
    """Return membership only for sets whose entire contents are visible."""
    requested = select(AssessmentItem.assessment_id).where(
        AssessmentItem.attempt_id.in_(attempt_ids)
    )
    accessible = (
        select(AssessmentItem.assessment_id)
        .join(Attempt, Attempt.id == AssessmentItem.attempt_id)
        .where(AssessmentItem.assessment_id.in_(requested))
        .group_by(AssessmentItem.assessment_id)
        .having(
            func.sum(case((visibility(user), 1), else_=0)) == func.count(Attempt.id)
        )
    )
    rows = await db.execute(
        select(AssessmentItem.attempt_id, Assessment.id, Assessment.name)
        .join(Assessment, Assessment.id == AssessmentItem.assessment_id)
        .where(
            AssessmentItem.attempt_id.in_(attempt_ids),
            AssessmentItem.assessment_id.in_(accessible),
        )
    )
    return {row.attempt_id: {"id": row.id, "name": row.name} for row in rows}


async def visit_tests(db, event_id, respondent_id, user):
    """Only testing assigned at this visit, retaining the ID of each original assignment."""
    from app.api.modules.testing.interactive.models import QuestionnaireVersion

    members = select(AssessmentItem.attempt_id)
    single = (
        select(Attempt.id, QuestionnaireVersion.title, Attempt.status)
        .join(QuestionnaireVersion, QuestionnaireVersion.id == Attempt.version_id)
        .where(
            Attempt.event_id == event_id,
            Attempt.respondent_id == respondent_id,
            Attempt.id.not_in(members),
            visibility(user),
        )
        .order_by(Attempt.created_at, Attempt.id)
    )
    sets = (
        select(
            Assessment.id,
            Assessment.name,
            func.count(Attempt.id).label("total"),
            func.sum(case((Attempt.status == "scored", 1), else_=0)).label("scored"),
            func.sum(case((Attempt.status == "cancelled", 1), else_=0)).label(
                "cancelled"
            ),
            func.sum(case((Attempt.started_at.is_not(None), 1), else_=0)).label(
                "started"
            ),
            func.sum(
                case((Attempt.status.in_(("assigned", "in_progress")), 1), else_=0)
            ).label("active"),
        )
        .join(AssessmentItem, AssessmentItem.assessment_id == Assessment.id)
        .join(Attempt, Attempt.id == AssessmentItem.attempt_id)
        .where(
            Assessment.event_id == event_id, Assessment.respondent_id == respondent_id
        )
        .group_by(Assessment.id)
        .having(
            func.sum(case((visibility(user), 1), else_=0)) == func.count(Attempt.id)
        )
        .order_by(Assessment.created_at, Assessment.id)
    )
    items = [
        {
            "kind": "assessment",
            "id": r.id,
            "title": r.name,
            "status": assessment_status(r.total, r.scored, r.cancelled, r.started),
            "completed": r.scored,
            "total": r.total,
            "can_continue": bool(r.active),
        }
        for r in await db.execute(sets)
    ]
    items.extend(
        {"kind": "attempt", "id": r.id, "title": r.title, "status": r.status}
        for r in await db.execute(single)
    )
    return items


class WorkflowService:
    def __init__(self, questionnaires):
        self.q = questionnaires
        self.db = questionnaires.db

    async def queue(self, user, view, page, page_size, search, respondent_id=None):
        clauses = [visibility(user)]
        if respondent_id:
            clauses.append(Attempt.respondent_id == respondent_id)
        counts = (
            (
                await self.db.execute(
                    select(
                        *[
                            func.sum(case((condition, 1), else_=0)).label(key)
                            for key, condition in [
                                ("assigned", Attempt.status == "assigned"),
                                ("in_progress", Attempt.status == "in_progress"),
                                (
                                    "pending",
                                    (Attempt.status == "scored")
                                    & Attempt.reviewed_at.is_(None),
                                ),
                                (
                                    "reviewed",
                                    (Attempt.status == "scored")
                                    & Attempt.reviewed_at.is_not(None),
                                ),
                            ]
                        ]
                    ).where(*clauses)
                )
            )
            .mappings()
            .one()
        )
        totals = {key: value or 0 for key, value in counts.items()}
        # Search can only narrow the visible queue. No second count or row
        # query is needed if the whole selected queue is already empty.
        if not totals[view]:
            return {
                "counts": totals,
                "items": [],
                "total": 0,
                "page": page,
                "page_size": page_size,
            }
        return {
            "counts": totals,
            **await self.q.list(
                user,
                respondent_id,
                page,
                page_size,
                status=view if view in ("assigned", "in_progress") else "scored",
                search=search,
                review=view if view in ("pending", "reviewed") else None,
            ),
        }

    async def preview(self, version_id, user, page, page_size):
        v = await self.q.version(version_id)
        m = await self.db.get(Methodic, v.methodic_id)
        if user.role != UserRole.admin and (v.status != "published" or not m.is_active):
            raise HTTPException(404, "Методику не знайдено")
        questions = v.content["questions"]
        return {
            "id": v.id,
            "title": v.title,
            "version": v.version,
            "instructions": v.content.get("instructions", ""),
            "norm_groups": v.content.get("norm_groups", {}),
            "total": len(questions),
            "page": page,
            "page_size": page_size,
            "items": questions[(page - 1) * page_size : page * page_size],
        }

    async def templates(self, user):
        rows = (
            await self.db.scalars(
                select(AssessmentTemplate)
                .where(
                    AssessmentTemplate.owner_id == user.id,
                    AssessmentTemplate.is_active.is_(True),
                )
                .order_by(AssessmentTemplate.created_at.desc())
            )
        ).all()
        return [
            {"id": r.id, "name": r.name, "version_ids": r.version_ids} for r in rows
        ]

    async def create_template(self, body, user):
        for id in body.version_ids:
            v = await self.q.version(id)
            m = await self.db.get(Methodic, v.methodic_id)
            if v.status != "published" or not m.is_active:
                raise HTTPException(400, "До набору можна додати лише активні редакції")
            self.q.ensure_runnable(v)
        row = AssessmentTemplate(
            owner_id=user.id,
            name=body.name,
            version_ids=[str(id) for id in body.version_ids],
            is_active=True,
        )
        self.db.add(row)
        await self.db.commit()
        return {"id": row.id, "name": row.name, "version_ids": row.version_ids}

    async def archive_template(self, id, user):
        row = await self.db.get(AssessmentTemplate, id)
        if not row or row.owner_id != user.id:
            raise HTTPException(404, "Набір не знайдено")
        row.is_active = False
        await self.db.commit()
        return {"id": row.id}

    async def assign(self, body, user):
        actor_id = user.id
        await self.q.resolve_event(body, user)
        spec = body.model_dump(mode="json", exclude={"request_id"})
        if not body.event_id:
            spec.pop(
                "event_id", None
            )  # Historical specifications omit this optional field.
        previous = await self.db.scalar(
            select(Assessment).where(
                Assessment.owner_id == user.id, Assessment.request_id == body.request_id
            )
        )
        if previous:
            if previous.specification != spec:
                raise HTTPException(409, "Повторний запит містить інші дані")
            return await self.detail(previous.id, user)
        choices = []
        for position, item in enumerate(body.items):
            request = AssignAttempt(
                respondent_id=body.respondent_id,
                version_id=item.version_id,
                norm_group=item.norm_group,
                event_id=body.event_id,
                activity_type=body.activity_type,
                request_id=uuid5(body.request_id, str(position)),
            )
            _, _, mandate_id = await self.q.validate_assignment(request, user)
            choices.append((request, mandate_id))
        record = Assessment(
            owner_id=user.id,
            respondent_id=body.respondent_id,
            request_id=body.request_id,
            name=body.name,
            activity_type=body.activity_type.value,
            event_id=body.event_id,
            specification=spec,
            materials={},
            revision=0,
        )
        self.db.add(record)
        try:
            await self.db.flush()
            for position, (choice, mandate_id) in enumerate(choices):
                attempt = Attempt(
                    **choice.model_dump(exclude={"activity_type"}),
                    assigned_by_id=user.id,
                    mandate_id=mandate_id,
                    activity_type=body.activity_type.value,
                    status="assigned",
                    revision=0,
                    answers={},
                )
                self.db.add(attempt)
                await self.db.flush()
                self.db.add(
                    AssessmentItem(
                        assessment_id=record.id,
                        position=position,
                        attempt_id=attempt.id,
                    )
                )
                self.q.audit(
                    attempt, user, "assigned", "Призначено у складі обстеження"
                )
            self.db.add(
                AssessmentHistory(
                    assessment_id=record.id,
                    actor_id=user.id,
                    changes={"action": "created"},
                )
            )
            if body.save_template:
                self.db.add(
                    AssessmentTemplate(
                        owner_id=user.id,
                        name=body.name,
                        version_ids=[str(item.version_id) for item in body.items],
                        is_active=True,
                    )
                )
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            old = await self.db.scalar(
                select(Assessment).where(
                    Assessment.owner_id == actor_id,
                    Assessment.request_id == body.request_id,
                )
            )
            if old and old.specification == spec:
                await self.db.refresh(user)
                return await self.detail(old.id, user)
            raise HTTPException(
                409,
                "Активна спроба однієї з редакцій уже існує. Нових призначень не створено.",
            ) from None
        return await self.detail(record.id, user)

    async def get(self, id, user):
        row = await self.db.get(Assessment, id)
        if not row:
            raise HTTPException(404, "Обстеження не знайдено")
        # Access requires visibility of every member, never only the first test.
        ids = (
            await self.db.scalars(
                select(AssessmentItem.attempt_id).where(
                    AssessmentItem.assessment_id == id
                )
            )
        ).all()
        visible = await self.db.scalar(
            select(func.count())
            .select_from(Attempt)
            .where(Attempt.id.in_(ids), visibility(user))
        )
        if not ids or visible != len(ids):
            raise HTTPException(404, "Обстеження не знайдено або доступ закрито")
        return row

    async def detail(self, id, user):
        row = await self.get(id, user)
        attempts = (
            await self.db.scalars(
                select(Attempt)
                .join(AssessmentItem, AssessmentItem.attempt_id == Attempt.id)
                .where(AssessmentItem.assessment_id == id)
                .order_by(AssessmentItem.position)
            )
        ).all()
        limited = any(a.mandate_id and a.assigned_by_id == user.id for a in attempts)
        items = await self.q.summaries(attempts, user)
        completed = sum(a.status == "scored" for a in attempts)
        cancelled = sum(a.status == "cancelled" for a in attempts)
        screening_source = None
        if row.event_id and all(
            (a.event_id, a.respondent_id, a.activity_type)
            == (row.event_id, row.respondent_id, row.activity_type)
            for a in attempts
        ):
            screening_source = await self.q.screening_source(attempts[0], user)
        return {
            "id": row.id,
            "name": row.name,
            "respondent_id": row.respondent_id,
            "respondent_name": items[0]["respondent_name"],
            "created_at": row.created_at,
            "event_id": row.event_id,
            "activity_type": row.activity_type,
            "care_visit_id": await self.q.care_visit_id(attempts[0], user),
            "screening_source": screening_source,
            "can_link_materials": not limited,
            "completed": completed,
            "total": len(items),
            "status": assessment_status(
                len(items), completed, cancelled, any(a.started_at for a in attempts)
            ),
            "next_attempt_id": next(
                (a.id for a in attempts if a.status in ("assigned", "in_progress")),
                None,
            ),
            "items": items,
            "materials": {} if limited else row.materials,
            "conclusion": row.conclusion,
            "revision": row.revision,
        }

    async def for_person(self, respondent_id, user, offset=0, limit=100, search=""):
        # The overview needs summaries, not N full questionnaire DTOs per examination.
        total = func.count(Attempt.id)
        scored = func.sum(case((Attempt.status == "scored", 1), else_=0))
        cancelled = func.sum(case((Attempt.status == "cancelled", 1), else_=0))
        started = func.sum(case((Attempt.started_at.is_not(None), 1), else_=0))
        query = (
            select(Assessment, total, scored, cancelled, started)
            .join(AssessmentItem, AssessmentItem.assessment_id == Assessment.id)
            .join(Attempt, AssessmentItem.attempt_id == Attempt.id)
            .where(Assessment.respondent_id == respondent_id)
            .group_by(Assessment.id)
            .having(func.sum(case((visibility(user), 1), else_=0)) == total)
            .order_by(Assessment.created_at.desc(), Assessment.id.desc())
            .offset(offset)
            .limit(limit)
        )
        if term := search.strip():
            query = query.where(Assessment.name.icontains(term, autoescape=True))
        rows = (await self.db.execute(query)).all()
        return [
            {
                "id": row.id,
                "name": row.name,
                "created_at": row.created_at,
                "activity_type": row.activity_type,
                "total": count,
                "completed": done,
                "status": assessment_status(count, done, stopped, begun),
            }
            for row, count, done, stopped, begun in rows
        ]

    async def for_attempt(self, attempt_id, user):
        await self.q.get(attempt_id, user)
        item = await self.db.scalar(
            select(AssessmentItem).where(AssessmentItem.attempt_id == attempt_id)
        )
        return await self.detail(item.assessment_id, user) if item else None

    async def update(self, id, body, user):
        row = await self.get(id, user)
        delegated = await self.db.scalar(
            select(Attempt.id)
            .join(AssessmentItem, AssessmentItem.attempt_id == Attempt.id)
            .where(
                AssessmentItem.assessment_id == id,
                Attempt.mandate_id.is_not(None),
                Attempt.assigned_by_id == user.id,
            )
            .limit(1)
        )
        if delegated and body.materials:
            raise HTTPException(403, "Допуск до плану не відкриває інші матеріали КПС")
        for kind, material_id in body.materials.items():
            model = {
                "interview": InterviewProtocol,
                "certificate": PpvCertificate,
                "protocol": PpvProtocol,
            }[kind]
            material = await self.db.get(model, material_id)
            if not material or material.respondent_id != row.respondent_id:
                raise HTTPException(400, "Матеріал має належати цьому респонденту")
        if body.materials.get("protocol") and body.materials.get("certificate"):
            protocol = await self.db.get(PpvProtocol, body.materials["protocol"])
            if (
                protocol.certificate_id
                and protocol.certificate_id != body.materials["certificate"]
            ):
                raise HTTPException(400, "Обраний протокол пов’язаний з іншою довідкою")
        values = {
            "materials": row.materials
            if delegated
            else {k: str(v) for k, v in body.materials.items()},
            "conclusion": body.conclusion or None,
            "revision": row.revision + 1,
        }
        old = {"materials": row.materials, "conclusion": row.conclusion}
        changed = await self.db.execute(
            update(Assessment)
            .where(Assessment.id == id, Assessment.revision == body.revision)
            .values(**values)
            .execution_options(synchronize_session=False)
        )
        if changed.rowcount != 1:
            await self.db.rollback()
            raise HTTPException(409, "Обстеження змінено. Оновіть сторінку")
        self.db.add(
            AssessmentHistory(
                assessment_id=id,
                actor_id=user.id,
                changes={"before": old, "after": values},
            )
        )
        await self.db.commit()
        await self.db.refresh(row)
        return await self.detail(id, user)

    async def public_progress(self, attempt_id):
        item = await self.db.scalar(
            select(AssessmentItem).where(AssessmentItem.attempt_id == attempt_id)
        )
        if not item:
            return None
        items = (
            await self.db.execute(
                select(AssessmentItem.position, Attempt.id, Attempt.status)
                .join(Attempt, AssessmentItem.attempt_id == Attempt.id)
                .where(AssessmentItem.assessment_id == item.assessment_id)
                .order_by(AssessmentItem.position)
            )
        ).all()
        # No clinical result, identity, other responses or arbitrary target IDs are exposed.
        return {
            "position": item.position + 1,
            "total": len(items),
            "completed": sum(status == "scored" for _, _, status in items),
            "has_next": any(
                pos == item.position + 1 and status in ("assigned", "in_progress")
                for pos, _, status in items
            ),
        }
