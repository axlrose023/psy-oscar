import datetime
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import and_, exists, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.modules.care.access import has_care_scope
from app.api.modules.care.models import CarePlan, CareVisit
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.manager import EventManager
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.testing.examination_date import check_test_date
from app.api.modules.testing.interactive.annex import (
    raven_age_group,
    raven_calculation_view,
    valid_answer,
)
from app.api.modules.testing.interactive.authoring import (
    authoring_summary,
    validate_manual_methodic,
)
from app.api.modules.testing.interactive.editions import (
    MBDO_LEGACY_WARNING,
    is_mbdo,
    packaged,
    publication_hold,
)
from app.api.modules.testing.interactive.models import QuestionnaireAttempt as Attempt
from app.api.modules.testing.interactive.models import QuestionnaireAudit as Audit
from app.api.modules.testing.interactive.models import QuestionnaireVersion as Version
from app.api.modules.testing.interactive.models import QuestionPresentation
from app.api.modules.testing.interactive.report import build_report
from app.api.modules.testing.interactive.schema import AssignAttempt, ImportVersion
from app.api.modules.testing.interactive.scoring import calculate
from app.api.modules.testing.models import TestResult, TestResultHistory
from app.api.modules.testing.result_view import review_state
from app.api.modules.testing.workflow.models import AssessmentItem
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import ProfessionalMandate, RespondentAssignment, User
from app.api.modules.users.services.assignment import is_assigned_psychologist
from app.api.modules.users.services.professional_access import (
    current_assignment,
    is_centre_leader,
    valid_dates,
)
from app.database.uow import UnitOfWork


def question_count():
    return func.json_array_length(Version.content["questions"]).label("total")


def as_utc(value):
    return (
        value.astimezone(datetime.UTC)
        if value.tzinfo
        else value.replace(tzinfo=datetime.UTC)
    )


def visit_grant(event_id, respondent_id, owner_id):
    return (
        select(ProfessionalMandate.id)
        .select_from(ProfessionalMandate)
        .join(CarePlan, CarePlan.id == ProfessionalMandate.plan_id)
        .join(CareVisit, CareVisit.plan_id == CarePlan.id)
        .join(Event, Event.id == CareVisit.event_id)
        .join(User, User.id == ProfessionalMandate.recipient_id)
        .where(
            User.is_active.is_(True),
            User.is_archived.is_(False),
            Event.id == event_id,
            Event.respondent_id == respondent_id,
            Event.psychologist_id == owner_id,
            CarePlan.primary_id == owner_id,
            CarePlan.respondent_id == respondent_id,
            ProfessionalMandate.recipient_id == owner_id,
            ProfessionalMandate.applied_at.is_not(None),
            ProfessionalMandate.revoked_at.is_(None),
            *valid_dates(ProfessionalMandate, kyiv_day()),
        )
    )


def visibility(user: User):
    """Apply the original source of authority to all reads, including clinical reports."""
    active = (
        visit_grant(Attempt.event_id, Attempt.respondent_id, Attempt.assigned_by_id)
        .where(ProfessionalMandate.id == Attempt.mandate_id)
        .correlate(Attempt)
        .exists()
    )
    if user.role == UserRole.respondent:
        return and_(
            Attempt.respondent_id == user.id, or_(Attempt.mandate_id.is_(None), active)
        )
    normal = staff_visibility(user, Attempt.respondent_id, Attempt.assigned_by_id)
    if is_centre_leader(user):
        return normal
    return or_(
        and_(Attempt.mandate_id.is_(None), normal),
        and_(Attempt.assigned_by_id == user.id, active),
    )


def staff_visibility(user, respondent_id, author_id):
    if user.role == UserRole.admin:
        return True
    today = kyiv_day()
    assigned = exists(
        select(RespondentAssignment.id).where(
            RespondentAssignment.respondent_id == respondent_id,
            RespondentAssignment.psychologist_id == user.id,
            *current_assignment(today),
        )
    )
    return or_(author_id == user.id, assigned)


def result_visibility(user: User):
    return or_(
        TestResult.attempt_id.is_(None)
        & (
            TestResult.scan_type.is_(None)
            | staff_visibility(
                user, TestResult.respondent_id, TestResult.psychologist_id
            )
        ),
        TestResult.attempt_id.in_(select(Attempt.id).where(visibility(user))),
    )


class QuestionnaireService:
    def __init__(self, uow: UnitOfWork):
        self.uow = uow
        self.db = uow.session

    def audit(self, attempt, user, action, description=None):
        self.db.add(
            Audit(
                attempt_id=attempt.id,
                actor_id=user.id,
                action=action,
                description=description,
            )
        )

    async def version(self, version_id):
        v = await self.db.get(Version, version_id)
        if not v:
            raise HTTPException(404, "Версію тесту не знайдено")
        return v

    async def get(self, attempt_id, user):
        a = await self.db.scalar(
            select(Attempt)
            .where(Attempt.id == attempt_id, visibility(user))
            .execution_options(populate_existing=True)
        )
        if not a:
            raise HTTPException(404, "Тестування не знайдено або доступ закрито")
        if (
            a.status == "in_progress"
            and a.deadline_at
            and as_utc(a.deadline_at) <= datetime.datetime.now(datetime.UTC)
        ):
            version = await self.version(a.version_id)
            if publication_hold(version):
                return a
            try:
                await self.finish(
                    a, version, user, a.revision, expired=True
                )
            except HTTPException as exc:
                if exc.status_code != 409:
                    raise
                # A competing submit or last answer won the version check.
                return await self.get(attempt_id, user)
        return a

    async def care_visit_id(self, attempt, user):
        if (
            not attempt.event_id
            or attempt.activity_type != "aid"
            or user.role == UserRole.respondent
        ):
            return None
        query = select(Event.id).where(
            Event.id == attempt.event_id, Event.respondent_id == attempt.respondent_id
        )
        if user.role != UserRole.admin:
            query = query.where(
                or_(
                    Event.psychologist_id == user.id,
                    Event.assignees.any(EventAssignee.user_id == user.id),
                )
            )
        if not await has_care_scope(self.uow, attempt.respondent_id, user):
            if not attempt.mandate_id or user.id != attempt.assigned_by_id:
                return None
            query = query.where(
                visit_grant(attempt.event_id, attempt.respondent_id, user.id)
                .where(ProfessionalMandate.id == attempt.mandate_id)
                .exists()
            )
        return await self.db.scalar(query)

    async def screening_source(self, attempt, user):
        if (
            not attempt.event_id
            or attempt.activity_type != ActivityType.SCREENING
            or user.role == UserRole.respondent
        ):
            return None
        manager = EventManager(self.uow)
        try:
            event = await manager._get_event_or_404(attempt.event_id)
            manager._ensure_can_modify(event, user)
        except HTTPException as exc:
            if exc.status_code in (403, 404):
                return None
            raise
        if (
            event.activity_type != ActivityType.SCREENING
            or not event.includes_respondent(attempt.respondent_id)
        ):
            return None
        return {
            "event_id": event.id,
            "respondent_id": attempt.respondent_id,
            "date": event.date,
        }

    async def serialize(self, a, user, detail=False, *, references=None):
        if references is None:
            v = await self.version(a.version_id)
            total = len(v.content["questions"])
            respondent = await self.db.get(User, a.respondent_id)
            author = await self.db.get(User, a.assigned_by_id)
        else:
            versions, people = references
            v = versions[a.version_id]
            total = v.total
            respondent = people[a.respondent_id]
            author = people[a.assigned_by_id]

        def label(u):
            return (
                " ".join(filter(None, [u.last_name, u.first_name, u.patronymic]))
                or u.username
            )

        result = {
            "id": a.id,
            "version_id": v.id,
            "title": v.title,
            "version": v.version,
            "respondent_id": a.respondent_id,
            "respondent_name": label(respondent),
            "assigned_by_name": label(author),
            "activity_type": a.activity_type,
            "status": a.status,
            "revision": a.revision,
            "deadline_at": as_utc(a.deadline_at) if a.deadline_at else None,
            "answered": len(a.answers),
            "total": total,
            "created_at": a.created_at,
            "submitted_at": a.submitted_at,
            "norm_group": a.norm_group,
            "can_manage": user.role != UserRole.respondent,
        }
        if user.role != UserRole.respondent:
            result.update(
                assigned_norm_group=a.norm_group,
                norm_group=self.report_norm(a, v, raven_calculation_view(a.calculation, v.code, v.version)),
                source_mode=a.source_mode or "electronic",
                reviewed_at=a.reviewed_at,
                specialist_status=review_state(a.reviewed_at, a.conclusion)
                if a.status == "scored" else None,
                started_at=a.started_at,
                event_id=a.event_id,
            )
        if detail:
            if user.role == UserRole.respondent:
                if a.status in ("assigned", "in_progress"):
                    if publication_hold(v):
                        result["testing_paused"] = True
                    else:
                        content = v.content
                        if a.status == "assigned" and content.get("requires_consent"):
                            content = {**content, "questions": []}
                        result.update(content=content, answers=a.answers)
            else:
                reviewer = (
                    await self.db.get(User, a.reviewed_by_id)
                    if a.reviewed_by_id
                    else None
                )
                stored_result = await self.db.scalar(
                    select(TestResult).where(TestResult.attempt_id == a.id)
                )
                observations = stored_result.notes if stored_result else None
                warnings = list(v.warnings or [])
                if a.status == "scored" and is_mbdo(v):
                    warnings.append(MBDO_LEGACY_WARNING)
                if (
                    observations
                    == "Автоматичний розрахунок. Достовірність і одиниці показників див. у профілі тестування."
                ):
                    observations = None
                result["care_visit_id"] = await self.care_visit_id(a, user)
                result["screening_source"] = await self.screening_source(a, user)
                self.audit(a, user, "viewed")
                await self.db.commit()
                calculation = raven_calculation_view(a.calculation, v.code, v.version)
                norm_group = self.report_norm(a, v, calculation)
                result.update(
                    calculation=calculation,
                    report=build_report(calculation),
                    conclusion=a.conclusion,
                    observations=observations,
                    test_date=stored_result.test_date if stored_result else None,
                    reviewed_at=a.reviewed_at,
                    reviewed_by_name=label(reviewer) if reviewer else None,
                    started_at=a.started_at,
                    norm_group=norm_group,
                    norm_group_label=v.content.get("norm_groups", {}).get(norm_group),
                    run_hold=publication_hold(v) if a.status in ("assigned", "in_progress") else None,
                    source=v.source,
                    checksum=v.checksum,
                    warnings=warnings,
                )
        return result

    @staticmethod
    def report_norm(attempt, version, calculation):
        if calculation and version.code == "raven" and packaged(version):
            return calculation.get("norm_group", "none")
        return attempt.norm_group

    async def answers_for_staff(self, attempt_id, user):
        a = await self.get(attempt_id, user)
        if a.status != "scored":
            raise HTTPException(409, "Відповіді доступні після завершення тестування")
        v = await self.version(a.version_id)
        times = {
            row.question_id: row
            for row in await self.db.scalars(
                select(QuestionPresentation).where(
                    QuestionPresentation.attempt_id == a.id
                )
            )
        }

        def timing(qid):
            row = times.get(qid)
            if not row or not row.confirmed_at:
                return {"seconds": None, "timing_quality": "unavailable"}
            seconds = (row.confirmed_at - row.presented_at).total_seconds()
            return {
                "seconds": seconds,
                "timing_quality": "interrupted" if row.interrupted else "measured",
            }

        self.audit(a, user, "answers_viewed")
        await self.db.commit()
        return {
            "attempt_id": a.id,
            "timing_available": bool(times),
            "items": [
                {
                    "question_id": q["id"],
                    **timing(q["id"]),
                    "text": q["text"],
                    "answer": a.answers.get(q["id"]),
                    "label": next(
                        (
                            o["label"]
                            for o in q["options"]
                            if o["value"] == a.answers.get(q["id"])
                        ),
                        a.answers.get(q["id"])
                        if q.get("kind") in ("text", "points")
                        else None,
                    ),
                }
                for q in v.content["questions"]
            ],
        }

    async def dynamics_for_staff(self, respondent_id, user):
        rows = (
            await self.db.execute(
                select(Attempt, TestResult.test_date)
                .outerjoin(
                    TestResult,
                    (TestResult.attempt_id == Attempt.id) & (TestResult.respondent_id == Attempt.respondent_id),
                )
                .where(
                    visibility(user),
                    Attempt.respondent_id == respondent_id,
                    Attempt.status == "scored",
                )
                .order_by(
                    TestResult.test_date.desc().nulls_last(),
                    Attempt.submitted_at.desc().nulls_last(),
                    Attempt.id.desc(),
                )
                .limit(100)
            )
        ).all()
        versions = (
            {
                v.id: v
                for v in (
                    await self.db.scalars(
                        select(Version).where(
                            Version.id.in_({a.version_id for a, _ in rows})
                        )
                    )
                ).all()
            }
            if rows
            else {}
        )
        for a, _ in rows:
            self.audit(a, user, "dynamics_viewed")
        await self.db.commit()
        items = []
        for a, test_date in rows:
            if not a.calculation:
                continue
            version = versions[a.version_id]
            calculation = raven_calculation_view(a.calculation, version.code, version.version)
            report = build_report(calculation)
            if not report or not report["scales"]:
                continue
            norm_group = self.report_norm(a, version, calculation)
            items.append(
                {
                    "id": a.id,
                    "title": version.title,
                    "version_id": a.version_id,
                    "version": version.version,
                    "assigned_norm_group": a.norm_group,
                    "norm_group": norm_group,
                    "norm_group_label": version.content.get("norm_groups", {}).get(norm_group),
                    "submitted_at": a.submitted_at,
                    "test_date": test_date,
                    "validity": calculation.get("validity"),
                    "validity_flags": calculation.get("flags") or [],
                    "specialist_status": review_state(a.reviewed_at, a.conclusion),
                    "warnings": [MBDO_LEGACY_WARNING] if is_mbdo(version) else [],
                    "scales": report["scales"],
                }
            )
        return {"limit": 100, "items": items}

    async def list(
        self,
        user,
        respondent_id=None,
        page=1,
        page_size=20,
        status=None,
        search=None,
        review=None,
    ):
        clauses = [visibility(user)]
        if respondent_id:
            clauses.append(Attempt.respondent_id == respondent_id)
        if status:
            clauses.append(Attempt.status == status)
        if review == "pending":
            clauses.extend([Attempt.status == "scored", Attempt.reviewed_at.is_(None)])
        elif review == "reviewed":
            clauses.extend(
                [Attempt.status == "scored", Attempt.reviewed_at.is_not(None)]
            )
        if search and search.strip():
            pattern = (
                "%"
                + search.strip()
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_")
                + "%"
            )
            clauses.append(
                or_(
                    Attempt.version_id.in_(
                        select(Version.id).where(
                            Version.title.ilike(pattern, escape="\\")
                        )
                    ),
                    Attempt.respondent_id.in_(
                        select(User.id).where(
                            or_(
                                User.last_name.ilike(pattern, escape="\\"),
                                User.first_name.ilike(pattern, escape="\\"),
                                User.patronymic.ilike(pattern, escape="\\"),
                                User.username.ilike(pattern, escape="\\"),
                            )
                        )
                    ),
                )
            )
        count = await self.db.scalar(
            select(func.count()).select_from(Attempt).where(*clauses)
        )
        rows = (
            await self.db.scalars(
                select(Attempt)
                .where(*clauses)
                .order_by(Attempt.created_at.desc(), Attempt.id.desc())
                .limit(page_size)
                .offset((page - 1) * page_size)
            )
        ).all()
        items = await self.summaries(rows, user)
        if rows and user.role != UserRole.respondent:
            from app.api.modules.testing.workflow.service import attempt_assessments

            memberships = await attempt_assessments(
                self.db, [row.id for row in rows], user
            )
            for item in items:
                if membership := memberships.get(item["id"]):
                    item["assessment"] = membership
        return {
            "items": items,
            "total": count,
            "page": page,
            "page_size": page_size,
        }

    async def summaries(self, attempts, user):
        if not attempts:
            return []
        versions = await self.db.execute(
            select(Version.id, Version.title, Version.code, Version.version, question_count()).where(
                Version.id.in_({item.version_id for item in attempts})
            )
        )
        person_ids = {item.respondent_id for item in attempts} | {
            item.assigned_by_id for item in attempts
        }
        people = await self.db.execute(
            select(
                User.id, User.username, User.last_name, User.first_name, User.patronymic
            ).where(User.id.in_(person_ids))
        )
        references = ({v.id: v for v in versions}, {p.id: p for p in people})
        return [
            await self.serialize(item, user, references=references) for item in attempts
        ]

    async def catalog(self, user):
        query = select(
            Version.id,
            Version.methodic_id,
            Version.code,
            Version.version,
            Version.title,
            Version.status,
            Version.warnings,
            Version.source,
            Version.checksum,
            Version.scoring["engine"].as_string().label("scoring_engine"),
            Version.content["norm_groups"].label("norm_groups"),
            question_count(),
        ).order_by(Version.title, Version.created_at.desc())
        if user.role != UserRole.admin:
            query = query.where(Version.status == "published")
        else:
            query = query.add_columns(Version.authoring)
        rows = await self.db.execute(query)
        return [
            {
                "id": v.id,
                "methodic_id": v.methodic_id,
                "code": v.code,
                "version": v.version,
                "title": v.title,
                "status": v.status,
                "total": v.total,
                "norm_groups": v.norm_groups or {},
                "warnings": v.warnings,
                "packaged": bool(packaged(v)),
                "publication_hold": publication_hold(v),
                "source": v.source,
                "checksum": v.checksum,
                **(
                    {"authoring": authoring_summary(v)}
                    if user.role == UserRole.admin and v.authoring
                    else {}
                ),
            }
            for v in rows
            if user.role == UserRole.admin or not publication_hold(v)
        ]

    async def import_version(self, request: ImportVersion):
        if packaged(request):
            raise HTTPException(409, "Цю редакцію постачають з оригінальним бланком")
        methodic = await self.uow.methodics.get_by_id(request.methodic_id)
        validate_manual_methodic(methodic)
        data = request.model_dump(mode="json")
        v = Version(
            **{
                k: data[k]
                for k in (
                    "code",
                    "version",
                    "title",
                    "source",
                    "content",
                    "scoring",
                    "warnings",
                )
            },
            methodic_id=request.methodic_id,
            status="draft",
            checksum=hashlib.sha256(
                json.dumps(data, sort_keys=True, ensure_ascii=False).encode()
            ).hexdigest(),
        )
        self.db.add(v)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, "Така версія вже існує") from None
        return {"id": v.id}

    async def update_draft(self, version_id, request):
        v = await self.version(version_id)
        if v.authoring:
            raise HTTPException(409, "Збережіть ручну редакцію через конструктор")
        if packaged(v) or packaged(request):
            raise HTTPException(
                409, "Поставлену редакцію оновлюють окремою версією за джерелом."
            )
        methodic = await self.uow.methodics.get_by_id(request.methodic_id)
        if not methodic:
            raise HTTPException(404, "Методику не знайдено")
        validate_manual_methodic(methodic)
        data = request.model_dump(mode="json", exclude={"expected_checksum"})
        values = {
            key: data[key]
            for key in (
                "code",
                "version",
                "title",
                "source",
                "content",
                "scoring",
                "warnings",
            )
        }
        values["methodic_id"] = request.methodic_id
        values["checksum"] = hashlib.sha256(
            json.dumps(data, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        try:
            result = await self.db.execute(
                update(Version)
                .where(
                    Version.id == version_id,
                    Version.status == "draft",
                    Version.checksum == request.expected_checksum,
                    ~exists(select(Attempt.id).where(Attempt.version_id == version_id)),
                )
                .values(**values)
                .execution_options(synchronize_session=False)
            )
            if result.rowcount != 1:
                await self.db.rollback()
                raise HTTPException(
                    409,
                    "Чернетку вже змінено або активовано. Оновіть каталог; опубліковані редакції незмінні.",
                )
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, "Така редакція вже існує") from None
        await self.db.refresh(v)
        return {"id": version_id, "checksum": values["checksum"]}

    async def resolve_event(self, request, user):
        if not request.event_id:
            return
        events = EventManager(self.uow)
        event = await events._get_event_or_404(request.event_id)
        events._ensure_can_modify(event, user)
        if event.is_archived or event.status == EventStatus.CANCELLED:
            raise HTTPException(409, "Захід закрито для призначення")
        if not event.includes_respondent(request.respondent_id):
            raise HTTPException(400, "Респондент не бере участі в обраному заході")
        if (
            "activity_type" in request.model_fields_set
            and request.activity_type != event.activity_type
        ):
            raise HTTPException(400, "Напрям має відповідати заходу")
        request.activity_type = event.activity_type

    async def validate_assignment(self, request, user):
        respondent = await self.db.get(User, request.respondent_id)
        if (
            not respondent
            or respondent.role != UserRole.respondent
            or not respondent.is_active
            or respondent.is_archived
        ):
            raise HTTPException(400, "Оберіть активного респондента")
        v = await self.version(request.version_id)
        methodic = await self.uow.methodics.get_by_id(v.methodic_id)
        self.ensure_runnable(v)
        if v.status != "published" or not methodic.is_active:
            raise HTTPException(400, "Ця версія недоступна для призначення")
        groups = v.content.get("norm_groups", {})
        if (groups and request.norm_group not in groups) or (
            not groups and request.norm_group is not None
        ):
            raise HTTPException(400, "Оберіть передбачену методикою таблицю норм")
        if packaged(v) and v.code == "raven":
            date = getattr(request, "test_date", None) or kyiv_day()
            expected = raven_age_group(respondent.birth_date, date)
            if request.norm_group != expected:
                raise HTTPException(
                    400,
                    "Для віку на дату обстеження оберіть «" + groups[expected] + "».",
                )
        mandate_id = None
        if (
            request.event_id
            and request.activity_type == "aid"
            and not await has_care_scope(self.uow, respondent.id, user)
        ):
            if user.role == UserRole.psychologist:
                mandate_id = await self.db.scalar(
                    visit_grant(request.event_id, respondent.id, user.id)
                )
            if mandate_id is None:
                raise HTTPException(
                    403,
                    "Для тестування у прийомі потрібне закріплення ПсС або допуск до цього плану",
                )
        elif user.role != UserRole.admin and not await is_assigned_psychologist(
            self.uow, respondent.id, user.id
        ):
            raise HTTPException(403, "Призначення потребує чинного закріплення")
        return respondent, v, mandate_id

    async def assign(self, request: AssignAttempt, user):
        await self.resolve_event(request, user)
        actor_id = user.id
        old = await self.db.scalar(
            select(Attempt).where(
                Attempt.assigned_by_id == user.id,
                Attempt.request_id == request.request_id,
            )
        )
        if old:
            if old.source_mode == "paper":
                raise HTTPException(409, "Цим запитом уже внесено паперовий бланк")
            if (
                old.version_id,
                old.respondent_id,
                old.activity_type,
                old.norm_group,
                old.event_id,
            ) != (
                request.version_id,
                request.respondent_id,
                request.activity_type.value,
                request.norm_group,
                request.event_id,
            ):
                raise HTTPException(
                    409, "Ключ повторного запиту використано з іншими даними"
                )
            return await self.serialize(await self.get(old.id, user), user)
        respondent, v, mandate_id = await self.validate_assignment(request, user)
        a = Attempt(
            version_id=v.id,
            mandate_id=mandate_id,
            event_id=request.event_id,
            respondent_id=respondent.id,
            assigned_by_id=user.id,
            request_id=request.request_id,
            activity_type=request.activity_type.value,
            norm_group=request.norm_group,
            answers={},
            status="assigned",
            revision=0,
        )
        self.db.add(a)
        try:
            await self.db.flush()
            self.audit(a, user, "assigned")
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            old = await self.db.scalar(
                select(Attempt).where(
                    Attempt.assigned_by_id == actor_id,
                    Attempt.request_id == request.request_id,
                )
            )
            if old:
                await self.db.refresh(user)
                return await self.assign(request, user)
            raise HTTPException(
                409,
                "Цьому респонденту вже призначено активну спробу цієї версії. Відкрийте її або скасуйте з причиною",
            ) from None
        return await self.serialize(a, user)

    async def mutate(self, a, revision, values):
        result = await self.db.execute(
            update(Attempt)
            .where(
                Attempt.id == a.id,
                Attempt.revision == revision,
                Attempt.status == a.status,
            )
            .values(**values, revision=revision + 1)
            .execution_options(synchronize_session=False)
        )
        if result.rowcount != 1:
            await self.db.rollback()
            raise HTTPException(
                409, "Тестування змінено в іншій вкладці. Оновіть сторінку"
            )
        await self.db.refresh(a)

    @staticmethod
    def ensure_runnable(v):
        if reason := publication_hold(v):
            raise HTTPException(409, reason)

    async def start(self, attempt_id, user, confirmations=None, *, supervised=False):
        a = await self.get(attempt_id, user)
        version = await self.version(a.version_id)
        self.ensure_runnable(version)
        if a.status == "assigned":
            if supervised or version.content.get("requires_consent"):
                if not confirmations or not (
                    confirmations.understood and confirmations.consent
                ):
                    raise HTTPException(
                        400, "Підтвердьте розуміння інструкції та згоду на участь"
                    )
                self.audit(
                    a,
                    user,
                    "consent",
                    "Інструкцію прочитано й зрозуміло. Участь підтверджено.",
                )
            now = datetime.datetime.now(datetime.UTC)
            if packaged(version) and version.code == "raven":
                on_start = raven_age_group(
                    user.birth_date, kyiv_day(now)
                )
                if a.norm_group != on_start:
                    raise HTTPException(
                        409,
                        "Потрібно уточнити вікову норму на дату початку. Запросіть психолога.",
                    )
            seconds = version.content.get("time_limit_seconds")
            await self.mutate(
                a,
                a.revision,
                {
                    "deadline_at": now + datetime.timedelta(seconds=seconds)
                    if seconds
                    else None,
                    "status": "in_progress",
                    "started_at": now,
                },
            )
            self.audit(a, user, "started")
            await self.db.commit()
        elif a.status != "in_progress":
            raise HTTPException(409, "Тестування вже завершене або скасоване")
        return await self.serialize(a, user, True)

    async def decline(self, attempt_id, request, user, *, supervised=False):
        a = await self.get(attempt_id, user)
        v = await self.version(a.version_id)
        if not supervised and not v.content.get("requires_consent"):
            raise HTTPException(400, "Дія недоступна для цієї редакції")
        if a.status == "cancelled":
            return {"status": a.status}
        if a.status not in ("assigned", "in_progress"):
            raise HTTPException(409, "Тестування вже завершено")
        await self.mutate(a, request.revision, {"status": "cancelled"})
        self.audit(a, user, "declined", "Респондент відмовився від продовження")
        member = await self.db.scalar(
            select(AssessmentItem).where(AssessmentItem.attempt_id == a.id)
        )
        if member:
            cancelled = await self.db.scalars(
                update(Attempt)
                .where(
                    Attempt.id.in_(
                        select(AssessmentItem.attempt_id).where(
                            AssessmentItem.assessment_id == member.assessment_id,
                            AssessmentItem.position > member.position,
                        )
                    ),
                    Attempt.status == "assigned",
                )
                .values(status="cancelled", revision=Attempt.revision + 1)
                .returning(Attempt)
            )
            for following in cancelled:
                self.audit(
                    following,
                    user,
                    "cancelled",
                    "Набір зупинено після відмови від участі",
                )
        await self.db.commit()
        return {"status": a.status}

    async def present(self, attempt_id, question_id, request, user):
        a = await self.get(attempt_id, user)
        v = await self.version(a.version_id)
        self.ensure_runnable(v)
        first = next(
            (q["id"] for q in v.content["questions"] if q["id"] not in a.answers), None
        )
        if (
            not v.content.get("record_response_time")
            or a.status != "in_progress"
            or request.revision != a.revision
            or first != question_id
        ):
            raise HTTPException(409, "Оновіть поточне запитання")
        key = (a.id, question_id)
        shown = await self.db.get(QuestionPresentation, key)
        if shown is None:
            try:
                async with self.db.begin_nested():
                    self.db.add(
                        QuestionPresentation(
                            attempt_id=a.id,
                            question_id=question_id,
                            view_id=request.view_id,
                            presented_at=datetime.datetime.now(datetime.UTC),
                        )
                    )
                    await self.db.flush()
            except IntegrityError:
                shown = await self.db.get(QuestionPresentation, key)
                if shown is None:
                    raise
        if shown and shown.view_id != request.view_id:
            shown.interrupted = True
        await self.db.commit()
        return {"question_id": question_id}

    async def answer(self, attempt_id, question_id, request, user):
        a = await self.get(attempt_id, user)
        if a.status != "in_progress":
            raise HTTPException(
                409, "Відповіді можна змінювати лише під час проходження"
            )
        v = await self.version(a.version_id)
        self.ensure_runnable(v)
        q = next((q for q in v.content["questions"] if q["id"] == question_id), None)
        if not q or not valid_answer(q, request.answer):
            raise HTTPException(400, "Неприпустиме запитання або відповідь")
        if (
            question_id in a.answers
            and a.answers[question_id] == request.answer
            and not v.content.get("allow_answer_edit")
        ):
            return {"revision": a.revision, "answered": len(a.answers)}
        if a.revision != request.revision:
            raise HTTPException(
                409, "Тестування змінено в іншій вкладці. Оновіть сторінку"
            )
        if question_id in a.answers:
            if a.answers[question_id] == request.answer:
                return {"revision": a.revision, "answered": len(a.answers)}
            if not (
                v.content.get("allow_answer_edit", False)
                and (v.content.get("answer_edit_source") or "").strip()
            ):
                raise HTTPException(
                    409,
                    "Підтверджену відповідь змінювати не можна: джерело методики не передбачає редагування",
                )
        else:
            first_missing = next(
                (
                    item["id"]
                    for item in v.content["questions"]
                    if item["id"] not in a.answers
                ),
                None,
            )
            if question_id != first_missing:
                raise HTTPException(
                    400,
                    "Запитання проходяться послідовно. Спочатку підтвердьте відповідь на поточне запитання",
                )
        if v.content.get("record_response_time") and question_id not in a.answers:
            shown = await self.db.get(QuestionPresentation, (a.id, question_id))
            if shown is not None:
                shown.confirmed_at = datetime.datetime.now(datetime.UTC)
                shown.interrupted = (
                    shown.interrupted
                    or request.interrupted
                    or request.view_id != shown.view_id
                )
        await self.mutate(
            a, request.revision, {"answers": {**a.answers, question_id: request.answer}}
        )
        await self.db.commit()
        return {"revision": a.revision, "answered": len(a.answers)}

    async def paper_answers(self, body, user):
        await self.resolve_event(body, user)
        v = await self.version(body.version_id)
        expected = {q["id"]: q for q in v.content["questions"]}
        if body.answers.keys() != expected.keys() or any(
            not valid_answer(expected[key], value)
            for key, value in body.answers.items()
        ):
            raise HTTPException(
                400, "Заповніть бланк усіма відповідями обраної редакції"
            )
        prior = await self.db.scalar(
            select(Attempt).where(
                Attempt.request_id == body.request_id, Attempt.assigned_by_id == user.id
            )
        )
        if prior:
            result = await self.db.scalar(
                select(TestResult).where(TestResult.attempt_id == prior.id)
            )
            if (
                prior.source_mode,
                prior.respondent_id,
                prior.version_id,
                prior.event_id,
                prior.norm_group,
                prior.activity_type,
                prior.answers,
                result and result.test_date,
            ) != (
                "paper",
                body.respondent_id,
                body.version_id,
                body.event_id,
                body.norm_group,
                body.activity_type.value,
                body.answers,
                body.test_date,
            ):
                raise HTTPException(
                    409, "Ключ повторного запиту використано з іншими даними"
                )
            return await self.serialize(await self.get(prior.id, user), user)
        check_test_date(body.test_date)
        _, _, mandate_id = await self.validate_assignment(body, user)
        a = Attempt(
            version_id=v.id,
            respondent_id=body.respondent_id,
            event_id=body.event_id,
            mandate_id=mandate_id,
            assigned_by_id=user.id,
            request_id=body.request_id,
            activity_type=body.activity_type.value,
            norm_group=body.norm_group,
            source_mode="paper",
            answers=body.answers,
            status="paper_entry",
            revision=0,
        )
        actor_id = user.id
        self.db.add(a)
        try:
            await self.db.flush()
        except IntegrityError:
            await self.db.rollback()
            if not await self.db.scalar(
                select(Attempt.id).where(
                    Attempt.request_id == body.request_id,
                    Attempt.assigned_by_id == actor_id,
                )
            ):
                raise
            await self.db.refresh(user)
            return await self.paper_answers(body, user)
        return await self.finish(a, v, user, 0, body.test_date)

    async def submit(self, attempt_id, request, user):
        a = await self.get(attempt_id, user)
        # Repeated submit is naturally idempotent even when the response was lost.
        if a.status == "scored":
            return await self.serialize(a, user)
        if a.status != "in_progress":
            raise HTTPException(409, "Тестування не перебуває в процесі проходження")
        v = await self.version(a.version_id)
        self.ensure_runnable(v)
        missing = [
            q["id"]
            for q in v.content["questions"]
            if not valid_answer(q, a.answers.get(q["id"]))
        ]
        if missing:
            raise HTTPException(
                400,
                "Дайте відповідь на всі запитання. Пропущено: "
                + ", ".join(missing[:20]),
            )
        return await self.finish(a, v, user, request.revision)

    async def finish(self, a, v, user, revision, test_date=None, expired=False):
        self.ensure_runnable(v)
        now = as_utc(a.deadline_at) if expired else datetime.datetime.now(datetime.UTC)
        study_date = test_date or kyiv_day(as_utc(a.started_at) if a.started_at else now)
        norm = a.norm_group
        if packaged(v) and v.code == "raven":
            person = await self.db.get(User, a.respondent_id)
            expected = raven_age_group(person.birth_date, study_date)
            norm = norm if norm == expected else "none"
        calculated = calculate(v.scoring, a.answers, norm)
        if packaged(v) and v.code == "raven":
            calculated["norm_group"] = norm
        calculated["checksum"] = v.checksum
        if expired:
            calculated["time_expired"] = True
        await self.mutate(
            a,
            revision,
            {"status": "scored", "submitted_at": now, "calculation": calculated},
        )
        # Attempt CAS and result creation commit together. A failure rolls back both.
        result = TestResult(
            respondent_id=a.respondent_id,
            psychologist_id=a.assigned_by_id,
            methodic_id=v.methodic_id,
            attempt_id=a.id,
            event_id=a.event_id,
            test_date=study_date,
            activity_type=a.activity_type,
            scale_results={
                (
                    s["label"]
                    + " ["
                    + s["id"]
                    + "]"
                    + (" (T)" if s["t"] is not None else " (сирі бали)")
                ): str(s["t"] if s["t"] is not None else s["raw"])
                for s in calculated["scales"]
                if s["t"] is not None or s["raw"] is not None
            },
            is_valid=calculated["validity"] == "valid",
            notes=None,
        )
        for item in calculated.get("derived", []):
            if item["value"] is not None:
                label = f"{item['label']} [{item['id']}] ({item['unit']})"
                result.scale_results[label] = str(item["value"])
        self.db.add(result)
        await self.db.flush()
        self.db.add(
            TestResultHistory(
                test_result_id=result.id,
                changed_by_id=user.id,
                event_type="created",
                description="Психолог переніс відповіді з паперового бланка"
                if test_date
                else "Респондент завершив призначене тестування",
            )
        )
        self.audit(
            a,
            user,
            "timed_out"
            if expired
            else ("paper_recorded" if test_date else "submitted"),
        )
        await self.db.commit()
        return await self.serialize(a, user)

    async def cancel(self, attempt_id, request, user):
        a = await self.get(attempt_id, user)
        if a.status not in ("assigned", "in_progress"):
            raise HTTPException(409, "Завершене тестування не можна скасувати")
        await self.mutate(a, request.revision, {"status": "cancelled"})
        self.audit(a, user, "cancelled", request.reason)
        await self.db.commit()
        return await self.serialize(a, user, True)

    async def review(self, attempt_id, request, user):
        a = await self.get(attempt_id, user)
        if a.status != "scored":
            raise HTTPException(409, "Результат ще не розрахований")
        await self.mutate(
            a,
            request.revision,
            {
                "conclusion": request.conclusion,
                "reviewed_by_id": user.id,
                "reviewed_at": datetime.datetime.now(datetime.UTC),
            },
        )
        stored_result = await self.db.scalar(
            select(TestResult).where(TestResult.attempt_id == a.id)
        )
        if not stored_result:
            raise HTTPException(
                409, "Запис результату відсутній. Зверніться до адміністратора"
            )
        if "observations" in request.model_fields_set:
            stored_result.notes = request.observations
        self.db.add(
            TestResultHistory(
                test_result_id=stored_result.id,
                changed_by_id=user.id,
                event_type="updated",
                description="Збережено висновок психолога та додаткові спостереження в профілі тестування",
            )
        )
        self.audit(
            a,
            user,
            "reviewed",
            json.dumps(
                {
                    "conclusion": request.conclusion,
                    "observations": stored_result.notes,
                },
                ensure_ascii=False,
            ),
        )
        await self.db.commit()
        return await self.serialize(a, user, True)
