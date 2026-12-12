from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select

from app.api.common.utils import build_filters
from app.api.modules.adaptation.access import calendar_meeting_names
from app.api.modules.adaptation.models import AdaptationMeeting
from app.api.modules.care.access import care_calendar_names, care_calendar_people
from app.api.modules.care.models import CareVisit
from app.api.modules.events import calendar_access
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.manager import EventManager
from app.api.modules.events.models import Event, EventAssignee, EventParticipant
from app.api.modules.events.schedule import (
    checked_command,
    mark_due,
    performer_ids,
    previous_creation,
    slot,
)
from app.api.modules.events.schema import (
    ArchiveEventRequest,
    CancelEventRequest,
    CompleteEventRequest,
    CreateEventRequest,
    EventResponse,
    EventsPaginationParams,
    EventsPaginationResponse,
    PostponeEventRequest,
    UpdateEventRequest,
)
from app.api.modules.recovery.models import RecoveryRecord
from app.api.modules.selection.integrity import protect_inventory
from app.api.modules.testing.models import ClimateCollection, GroupProtocol
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.personnel import check_category_rollout


def has_group_study(event_id):
    return or_(
        select(GroupProtocol.event_id)
        .where(GroupProtocol.event_id == event_id)
        .exists(),
        select(ClimateCollection.event_id)
        .where(ClimateCollection.event_id == event_id)
        .exists(),
    )


CARE_COMPLETION_REQUIRED = "Завершіть прийом у розділі «Запис прийому»"


class EventService(EventManager):
    async def _build_assignees(
        self, requested_ids: list[UUID] | None, current_user: User, *, initial=False
    ) -> list[EventAssignee]:
        if calendar_access.administrative_entry(current_user, requested_ids):
            await calendar_access.may_schedule(
                self.uow.session, current_user, requested_ids, initial=initial
            )
        requested_ids = requested_ids or [current_user.id]
        unique_ids = list(dict.fromkeys(requested_ids))
        assignees = []
        for user_id in unique_ids:
            user = await self.uow.users.get_by_id(user_id)
            if user is None or user.role not in (UserRole.admin, UserRole.psychologist):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Psychologist {user_id} not found",
                )
            assignees.append(EventAssignee(user_id=user_id))
        return assignees

    async def _build_participants(
        self, participant_ids: list[UUID] | None
    ) -> list[EventParticipant]:
        """Особовий склад, що брав участь у заході (групові заходи ППсП тощо)."""
        if not participant_ids:
            return []
        unique_ids = list(dict.fromkeys(participant_ids))
        participants = []
        for user_id in unique_ids:
            user = await self.uow.users.get_by_id(user_id)
            if user is None or user.role != UserRole.respondent:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Учасника {user_id} не знайдено серед особового складу",
                )
            participants.append(EventParticipant(user_id=user_id))
        return participants

    def _request_assignee_ids(
        self, request: CreateEventRequest | UpdateEventRequest
    ) -> list[UUID] | None:
        if request.psychologist_ids is not None:
            return request.psychologist_ids
        if request.psychologist_id is not None:
            return [request.psychologist_id]
        return None

    async def _ensure_no_overlap(
        self,
        assignee_ids,
        date,
        start_time,
        end_time,
        exclude_id=None,
        previous=(),
        *,
        allow_partial=False,
    ):
        if not allow_partial and bool(start_time) != bool(end_time):
            raise HTTPException(
                422, "Вкажіть початок і кінець або залиште обидва поля порожніми"
            )
        if start_time and end_time and end_time <= start_time:
            raise HTTPException(422, "Кінець має бути пізніше початку")
        # Stable order serializes competing bookings, including legacy primary assignees.
        users = (
            (
                await self.uow.session.scalars(
                    select(User)
                    .where(User.id.in_(set(assignee_ids) | set(previous)))
                    .order_by(User.id)
                    .with_for_update(of=User)
                )
            )
            .unique()
            .all()
        )
        if not start_time or not end_time:
            return
        for user in users:
            if user.id not in assignee_ids:
                continue
            conflict = await self.uow.events.find_overlap(
                user.id, date, start_time, end_time, exclude_id
            )
            if conflict is not None:
                name = (
                    " ".join(filter(None, [user.last_name, user.first_name]))
                    or user.username
                )
                raise HTTPException(
                    409,
                    f"{name}: час {conflict.start_time:%H:%M}–{conflict.end_time:%H:%M} на {date:%d.%m.%Y} зайнято. Оберіть інший час.",
                )

    async def create_event(
        self, request: CreateEventRequest, current_user: User
    ) -> Event:
        existing_id = await previous_creation(
            self.uow.session, current_user.id, request
        )
        if existing_id:
            existing = await self._get_event_or_404(existing_id)
            if existing.created_by_id != current_user.id:
                self._ensure_can_modify(existing, current_user)
            return existing
        event = await self.prepare_event(request, current_user)
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def prepare_event(
        self, request: CreateEventRequest, current_user: User
    ) -> Event:
        """Stage the calendar event and history for an atomic professional workflow."""
        if (
            request.activity_type == ActivityType.AID
            and request.respondent_id
            and request.status == EventStatus.COMPLETED
        ):
            raise HTTPException(409, CARE_COMPLETION_REQUIRED)
        check_category_rollout(request.personnel_category)
        assignees = await self._build_assignees(
            self._request_assignee_ids(request), current_user, initial=True
        )
        assignee_ids = [assignee.user_id for assignee in assignees]
        delegated = calendar_access.administrative_entry(current_user, assignee_ids)
        if delegated and (
            request.end_time
            or request.result
            or request.actual_count is not None
            or request.status not in (EventStatus.PLANNED, EventStatus.DRAFT)
            or request.extra_work
            or request.recovery
            or request.training_plan_id
        ):
            raise HTTPException(
                422,
                "Для первинного запису вкажіть дату, початок, вид, зміст, об’єкт і виконавця",
            )
        await self.check_extra_work(
            request.activity_type, request.extra_work, request.specialist_recipient_id
        )
        await self._ensure_no_overlap(
            assignee_ids,
            request.date,
            request.start_time,
            request.end_time,
            allow_partial=bool(delegated),
        )

        if request.task_id:
            task = await self.uow.tasks.get_by_id(request.task_id)
            if (
                task is not None
                and current_user.role != UserRole.admin
                and task.created_by_id != current_user.id
                and not task.is_assigned_to(current_user.id)
            ):
                raise HTTPException(403, "Немає доступу до поручення")
            if task is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Task not found",
                )

        event = Event(
            date=request.date,
            start_time=request.start_time,
            end_time=request.end_time,
            activity_type=request.activity_type,
            extra_work=request.extra_work.model_dump() if request.extra_work else None,
            specialist_recipient_id=request.specialist_recipient_id,
            content=request.content,
            target_unit=request.target_unit,
            respondent_id=request.respondent_id,
            respondent_name=request.respondent_name,
            hr_officer_name=request.hr_officer_name,
            personnel_category=request.personnel_category,
            planned_count=request.planned_count,
            actual_count=request.actual_count,
            is_controlled=request.is_controlled,
            control_source=request.control_source,
            execution_deadline=request.execution_deadline,
            status=request.status,
            result=request.result,
            psychologist_id=assignee_ids[0],
            created_by_id=current_user.id,
            task_id=request.task_id,
            assignees=assignees,
            participants=await self._build_participants(request.participant_ids),
        )
        if request.training_plan_id:
            from app.api.modules.testing.training.models import (
                ScheduledTopic,
                TrainingPlan,
            )
            from app.settings import get_config

            plan = await self.uow.session.get(
                TrainingPlan, request.training_plan_id, with_for_update=True
            )
            if not get_config().training_extras_enabled:
                raise HTTPException(409, "Планування з теми призупинено")
            if not plan or (
                request.activity_type.value,
                request.date.year,
                request.target_unit,
                request.content,
            ) != ("ppsp", plan.year, plan.unit, plan.topic):
                raise HTTPException(
                    422, "Перевірте рік, тему та підрозділ річного плану"
                )
        await self.uow.events.create(event)
        if request.recovery:
            from app.api.modules.recovery.service import store

            await store(
                self.uow,
                event,
                current_user,
                request.recovery,
                actual=event.actual_count,
                complete=event.status == EventStatus.COMPLETED,
            )
        if request.training_plan_id:
            self.uow.session.add(
                ScheduledTopic(event_id=event.id, plan_id=request.training_plan_id)
            )
        await self._record_history(
            event.id,
            current_user.id,
            "created",
            "Захід створено",
            schedule=(event, slot(event), request) if request.command_id else None,
        )
        return event

    async def check_extra_work(
        self, activity, detail, recipient, *, previous_recipient=None
    ):
        if detail and activity != ActivityType.OTHER:
            raise HTTPException(422, "Підвид належить до додаткових заходів")
        kind = (
            detail.get("kind")
            if isinstance(detail, dict)
            else detail.kind
            if detail
            else None
        )
        if recipient and kind not in ("supervision", "psychologist_training"):
            raise HTTPException(
                422, "Отримувача-фахівця обирають для супервізії або навчання"
            )
        if recipient != previous_recipient:
            await calendar_access.validate_recipient(self.uow.session, recipient)

    async def get_events(
        self, params: EventsPaginationParams, current_user: User
    ) -> EventsPaginationResponse:
        if await mark_due(
            self.uow.session,
            condition=None
            if current_user.role == UserRole.admin
            else (Event.psychologist_id == current_user.id)
            | Event.assignees.any(EventAssignee.user_id == current_user.id),
        ):
            await self.uow.commit()
        filter_data = params.model_dump(exclude_unset=True)
        filter_data.pop("page_size", None)
        filter_data.pop("page", None)

        # Handle custom range filters
        date_gte = filter_data.pop("date__gte", None)
        date_lte = filter_data.pop("date__lte", None)
        psychologist_id = filter_data.pop("psychologist_id", None)

        groups = filter_data.pop("activity_types", [])
        statuses = filter_data.pop("statuses", [])
        object_kind = filter_data.pop("object_kind", None)
        search = filter_data.pop("search", None)
        unit = filter_data.pop("unit", None)
        single_status = filter_data.pop("status", None)
        calendar_scope = filter_data.pop("calendar_scope", None)
        filters = build_filters(Event, filter_data)
        covered = (
            await calendar_access.area(self.uow.session, current_user)
            if calendar_scope == "unit"
            or current_user.role == UserRole.admin
            and calendar_scope != "mine"
            else {current_user.id}
        )
        if covered is not None:
            filters.append(
                or_(
                    calendar_access.scope(covered),
                    Event.specialist_recipient_id == current_user.id
                    if object_kind == "specialist"
                    else False,
                )
            )
        if groups:
            filters.append(Event.activity_type.in_(groups))
        if object_kind == "group":
            filters.extend(
                [
                    Event.respondent_id.is_(None),
                    ~Event.participants.any(),
                    or_(
                        and_(
                            Event.activity_type.in_(
                                (ActivityType.SCREENING, ActivityType.SPD)
                            ),
                            func.trim(Event.target_unit) != "",
                            func.coalesce(func.trim(Event.respondent_name), "") == "",
                        ),
                        has_group_study(Event.id),
                    ),
                ]
            )
        elif object_kind == "person":
            filters.append(
                or_(Event.respondent_id.is_not(None), Event.participants.any())
            )
        elif object_kind == "specialist":
            filters.append(Event.specialist_recipient_id.is_not(None))
        if unit:
            filters.append(Event.target_unit == unit.strip())
        if search and search.strip():
            term = search.strip()
            own = (
                True
                if current_user.role == UserRole.admin
                else calendar_access.scope({current_user.id})
            )
            people = care_calendar_people(current_user).subquery()
            adaptation_names = calendar_meeting_names(current_user).subquery()
            care_name_matches = (
                select(people.c.id)
                .where(
                    people.c.id == Event.respondent_id,
                    func.coalesce(
                        func.nullif(Event.respondent_name, ""), people.c.name
                    ).icontains(term, autoescape=True),
                )
                .exists()
            )
            filters.append(
                or_(
                    Event.target_unit.icontains(term, autoescape=True),
                    and_(
                        own,
                        or_(
                            Event.content.icontains(term, autoescape=True),
                            and_(
                                Event.activity_type == ActivityType.AID,
                                care_name_matches,
                            ),
                            and_(
                                Event.activity_type == ActivityType.ADAPTATION,
                                Event.id.in_(
                                    select(adaptation_names.c.id).where(
                                        adaptation_names.c.name.icontains(
                                            term, autoescape=True
                                        )
                                    )
                                ),
                            ),
                            and_(
                                Event.activity_type != ActivityType.ADAPTATION,
                                or_(
                                    Event.activity_type != ActivityType.AID,
                                    Event.respondent_id.is_(None),
                                ),
                                Event.respondent_name.icontains(term, autoescape=True),
                            ),
                        ),
                    ),
                )
            )
        if psychologist_id:
            filters.append(
                (Event.psychologist_id == psychologist_id)
                | Event.assignees.any(EventAssignee.user_id == psychologist_id)
            )

        if date_gte:
            filters.append(Event.date >= date_gte)
        if date_lte:
            filters.append(Event.date <= date_lte)

        counts = dict(
            (
                await self.uow.session.execute(
                    select(Event.status, func.count())
                    .where(*filters)
                    .group_by(Event.status)
                )
            ).all()
        )
        if single_status:
            filters.append(Event.status == single_status)
        if statuses:
            filters.append(Event.status.in_(statuses))
        events = await self.uow.events.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )

        total = await self.uow.events.get_total_count(filters)
        return EventsPaginationResponse(
            total=total,
            status_counts=counts,
            items=await self.calendar_responses(events, current_user),
            page=params.page,
            page_size=params.page_size,
        )

    async def calendar_responses(
        self, events: Sequence[Event], user: User
    ) -> list[EventResponse]:
        responses = [EventResponse.model_validate(event) for event in events]
        for raw, row in zip(events, responses, strict=True):
            if (
                user.role != UserRole.admin
                and raw.psychologist_id != user.id
                and not raw.is_assigned_to(user.id)
            ):
                if raw.specialist_recipient_id == user.id and raw.extra_work:
                    row.received_subtype = raw.extra_work.get("kind")
                row.calendar_only = True
                row.respondent_id = row.respondent_name = row.result = (
                    row.hr_officer_name
                ) = row.status_reason = None
                row.extra_work = row.personnel_category = row.content = row.task_id = (
                    None
                )
                row.actual_count = row.planned_count = row.control_source = (
                    row.execution_deadline
                ) = None
                row.specialist_recipient_id = None
                row.is_controlled = False
                row.participants = []
                row.can_delete_draft = row.can_archive_professional = False
        recipients = {
            row.specialist_recipient_id
            for row in responses
            if row.specialist_recipient_id
        }
        if recipients:
            staff = await self.uow.session.execute(
                select(User.id, User.last_name, User.first_name, User.username).where(
                    User.id.in_(recipients)
                )
            )
            names = {
                pid: " ".join(filter(None, (last, first))) or login
                for pid, last, first, login in staff
            }
            for row in responses:
                row.specialist_recipient_name = names.get(row.specialist_recipient_id)
        care_entries = [
            event
            for event in responses
            if event.activity_type == ActivityType.AID and event.respondent_id
        ]
        if care_entries:
            names = await care_calendar_names(
                self.uow, {event.respondent_id for event in care_entries}, user
            )
            for event in care_entries:
                if event.respondent_id in names:
                    event.respondent_name = (
                        event.respondent_name or names[event.respondent_id]
                    )
                else:
                    event.respondent_name = None
        adaptation_entries = [
            row
            for row in responses
            if row.activity_type == ActivityType.ADAPTATION and not row.calendar_only
        ]
        if adaptation_entries:
            names = dict(
                (
                    await self.uow.session.execute(
                        calendar_meeting_names(user).where(
                            Event.id.in_([r.id for r in adaptation_entries])
                        )
                    )
                ).all()
            )
            for row in adaptation_entries:
                row.respondent_name = names.get(row.id)
        return responses

    async def get_hr_officers(self) -> list[str]:
        return list(await self.uow.events.get_hr_officers())

    async def get_event(
        self, event_id: UUID, current_user: User, *, calendar=False
    ) -> Event:
        event = await self._get_event_or_404(event_id)
        if calendar:
            covered = await calendar_access.area(self.uow.session, current_user)
            if covered is not None and not (
                {event.psychologist_id, *(a.user_id for a in event.assignees)} & covered
                or event.specialist_recipient_id == current_user.id
            ):
                raise HTTPException(403, "Захід недоступний")
        else:
            self._ensure_can_modify(event, current_user)
        if await mark_due(self.uow.session, condition=Event.id == event_id):
            await self.uow.commit()
            event = await self._get_event_or_404(event_id)
        from app.api.modules.selection.routes import leader

        event.can_archive_professional = leader(current_user)
        if (
            event.status == EventStatus.DRAFT
            and not event.is_archived
            and not event.is_controlled
        ):
            from app.api.modules.selection.models import CaseMaterial
            from app.api.modules.testing.training.models import TrainingRecord

            links = [
                select(model.event_id).where(model.event_id == event.id).exists()
                for model in (
                    RecoveryRecord,
                    TrainingRecord,
                    CareVisit,
                    AdaptationMeeting,
                    CaseMaterial,
                    ClimateCollection,
                    GroupProtocol,
                )
            ]
            event.can_delete_draft = not await self.uow.session.scalar(
                select(or_(*links))
            )
        return event

    async def update_event(
        self, event_id: UUID, request: UpdateEventRequest, current_user: User
    ) -> Event:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await checked_command(
            self.uow.session, event, current_user, "updated", request
        ):
            return event
        before = slot(event)
        data = request.model_dump(
            exclude_unset=True,
            exclude={
                "recovery",
                "command_id",
                "expected_revision",
                "correction_reason",
            },
        )
        if request.correction_reason is not None:
            if (
                event.is_archived
                or event.status != EventStatus.COMPLETED
                or event.activity_type != ActivityType.OTHER
                or not request.correction_reason.strip()
                or request.expected_revision is None
                or not data
                or data.keys()
                - {"extra_work", "specialist_recipient_id", "actual_count"}
            ):
                raise HTTPException(
                    422,
                    "Уточнення завершеного заходу потребує актуальної редакції, підстави й показників додаткової роботи",
                )
        else:
            self._ensure_modifiable(event)
        check_category_rollout(request.personnel_category, event.personnel_category)
        await self.check_extra_work(
            data.get("activity_type", event.activity_type),
            data.get("extra_work", event.extra_work),
            data.get("specialist_recipient_id", event.specialist_recipient_id),
            previous_recipient=event.specialist_recipient_id,
        )
        object_changed = any(
            key in data and data[key] != getattr(event, key)
            for key in ("activity_type", "respondent_id", "target_unit")
        ) or (
            "participant_ids" in data
            and bool(data["participant_ids"]) != bool(event.participants)
        )
        if object_changed and await self.uow.session.scalar(
            select(has_group_study(event.id))
        ):
            raise HTTPException(
                409,
                "Для заходу вже є групове дослідження. Збережіть його напрям, підрозділ і тип участі.",
            )
        if event.activity_type.value == "recovery":
            profile = await self.uow.session.get(RecoveryRecord, event.id)
            if profile and any(
                k in data and data[k] != getattr(event, k)
                for k in ("activity_type", "respondent_id", "target_unit")
            ):
                raise HTTPException(
                    409,
                    "Заходу з профілем відновлення не можна змінювати адресата або напрям",
                )
            if (
                profile
                and "participant_ids" in data
                and not set(profile.data.get("confirmed", [])).issubset(
                    {str(x) for x in (data["participant_ids"] or [])}
                    | {str(event.respondent_id)}
                )
            ):
                raise HTTPException(
                    409, "У журналі вже підтверджено участь цієї людини"
                )
        if data.get("status") is None:
            data.pop("status", None)
        elif event.status not in (EventStatus.DRAFT, EventStatus.PLANNED):
            raise HTTPException(409, "Запланувати можна лише чернетку")
        from app.api.modules.testing.training.models import TrainingRecord

        await protect_inventory(self.uow.session, "event", event, data)
        if any(
            key in data and data[key] != getattr(event, key)
            for key in ("activity_type", "respondent_id")
        ):
            if await self.uow.session.get(AdaptationMeeting, event_id):
                raise HTTPException(409, "До заходу прив’язано етап адаптації")
            if await self.uow.session.get(CareVisit, event_id):
                raise HTTPException(
                    409, "До заходу вже прив’язано індивідуальний прийом"
                )
        if data.get("activity_type", event.activity_type) != event.activity_type:
            from app.api.modules.testing.training.models import (
                ScheduledTopic,
                TrainingHomework,
            )

            has_training = (
                await self.uow.session.get(TrainingRecord, event_id)
                or await self.uow.session.get(ScheduledTopic, event_id)
                or await self.uow.session.scalar(
                    select(TrainingHomework.id)
                    .where(TrainingHomework.event_id == event_id)
                    .limit(1)
                )
            )
            if has_training:
                raise HTTPException(
                    409, "Захід пов’язаний з обліком ППсП. Напрям змінити не можна."
                )

        if (
            current_user.role == UserRole.admin
            and event.task_id
            and "task_id" in data
            and data["task_id"] != event.task_id
        ):
            from app.api.modules.tasks.services.task import TaskService

            await TaskService(self.uow).check_review(
                await self.uow.tasks.get_by_id(event.task_id), current_user
            )
        if "task_id" in data and data["task_id"] is not None:
            task = await self.uow.tasks.get_by_id(data["task_id"])
            if (
                task is not None
                and current_user.role != UserRole.admin
                and task.created_by_id != current_user.id
                and not task.is_assigned_to(current_user.id)
            ):
                raise HTTPException(403, "Немає доступу до поручення")
            if task is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Task not found",
                )
        participants = None
        if "participant_ids" in data:
            participants = await self._build_participants(data.pop("participant_ids"))

        assignees = None
        if "psychologist_ids" in data or "psychologist_id" in data:
            requested_ids = data.pop("psychologist_ids", None)
            legacy_id = data.pop("psychologist_id", None)
            assignees = await self._build_assignees(
                requested_ids
                if requested_ids is not None
                else ([legacy_id] if legacy_id else None),
                current_user,
            )

        # Check overlap if time/date changed
        new_date = data.get("date", event.date)
        new_start = data.get("start_time", event.start_time)
        new_end = data.get("end_time", event.end_time)
        assignee_ids = (
            [assignee.user_id for assignee in assignees]
            if assignees is not None
            else [assignee.user_id for assignee in event.assignees]
            or [event.psychologist_id]
        )
        if request.correction_reason is None:
            await self._ensure_no_overlap(
                assignee_ids,
                new_date,
                new_start,
                new_end,
                exclude_id=event.id,
                previous=performer_ids(event),
                allow_partial=(new_start, new_end)
                == (event.start_time, event.end_time),
            )

        for key, value in data.items():
            setattr(event, key, value)
        if assignees is not None:
            event.assignees = assignees
            event.psychologist_id = assignee_ids[0]
        if participants is not None:
            event.participants = participants

        if request.recovery:
            from app.api.modules.recovery.service import store

            await store(
                self.uow,
                event,
                current_user,
                request.recovery,
                actual=event.actual_count,
            )
        await self._record_history(
            event.id,
            current_user.id,
            "updated",
            ("Уточнено облік: " + request.correction_reason.strip())
            if request.correction_reason is not None
            else "Захід оновлено",
            schedule=(event, before, request),
        )
        event_id = event.id
        await self.uow.commit()
        self.uow.session.expunge(event)
        return await self.uow.events.get_by_id(event_id)

    async def complete_event(
        self, event_id: UUID, request: CompleteEventRequest, current_user: User
    ) -> Event:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await checked_command(
            self.uow.session, event, current_user, "completed", request
        ):
            return event
        before = slot(event)
        from app.api.modules.testing.training.models import TrainingRecord

        recovery_body = request.recovery
        if event.activity_type == ActivityType.RECOVERY:
            from app.api.modules.recovery.service import access, normalized_profile

            profile = await self.uow.session.get(RecoveryRecord, event_id)
            if profile:
                await access(self.uow, event, current_user)
            if (
                event.status == EventStatus.COMPLETED
                and request.recovery
                and profile
                and not event.is_archived
            ):
                data = normalized_profile(request.recovery, profile)
                if (
                    event.respondent_id
                    and not event.participants
                    and event.actual_count in (0, 1)
                ):
                    data["confirmed"] = (
                        [str(event.respondent_id)] if event.actual_count else []
                    )
                if (
                    profile.data == data
                    and request.actual_count in (None, event.actual_count)
                    and request.result in (None, event.result)
                ):
                    return event
                raise HTTPException(409, "Захід уже завершено. Оновіть дані")
            if profile and not request.recovery and profile.data.get("confirmed"):
                raise HTTPException(409, "Перевірте присутність у профілі зустрічі")
            actual = (
                request.actual_count
                if request.actual_count is not None
                else event.actual_count
            )
            if actual is None:
                raise HTTPException(422, "Вкажіть фактичну кількість учасників")
            if event.respondent_id and not event.participants and actual > 1:
                raise HTTPException(422, "Для індивідуальної зустрічі вкажіть 0 або 1")
            if (
                profile
                and not recovery_body
                and event.respondent_id
                and not event.participants
            ):
                from app.api.modules.recovery.schema import RecoveryInput

                recovery_body = RecoveryInput(revision=profile.revision, **profile.data)
        self._ensure_modifiable(event)
        if event.activity_type == ActivityType.AID and event.respondent_id:
            raise HTTPException(409, CARE_COMPLETION_REQUIRED)
        recorded_training = await self.uow.session.get(TrainingRecord, event_id)
        if recorded_training and recorded_training.session_date != event.date:
            raise HTTPException(
                409, "Дату заняття змінено. Спочатку оновіть облік ППсП."
            )
        if event.status not in (
            EventStatus.DRAFT,
            EventStatus.PLANNED,
            EventStatus.POSTPONED,
            EventStatus.OVERDUE,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Can only complete draft, planned, postponed, or overdue events",
            )

        if (
            event.activity_type == ActivityType.PPSP
            and "actual_count" in request.model_fields_set
        ):
            # Clearing a draft total lets the journal establish the final attendance.
            event.actual_count = request.actual_count
        if recorded_training and (
            recorded_training.attendance or recorded_training.civilian_count is not None
        ):
            attendance = recorded_training.attendance
            present = sum(p["status"] == "present" for p in attendance) + (
                recorded_training.civilian_count or 0
            )
            total = event.actual_count
            if total is not None and total < present:
                raise HTTPException(
                    422,
                    "Фактична кількість менша за кількість присутніх у журналі ППсП",
                )
            invited = {str(p.user_id) for p in event.participants}
            if event.respondent_id:
                invited.add(str(event.respondent_id))
            roster = {p["respondent_id"] for p in attendance}
            complete = (
                invited.issubset(roster)
                and (event.planned_count or 0)
                <= len(roster) + (recorded_training.civilian_count or 0)
                and all(p["status"] != "planned" for p in attendance)
            )
            if total is None and complete:
                event.actual_count = present

        work_fields = request.model_fields_set & {
            "extra_work",
            "specialist_recipient_id",
        }
        if work_fields:
            if event.activity_type != ActivityType.OTHER:
                raise HTTPException(
                    422, "Облік додаткової роботи доступний лише для додаткового заходу"
                )
            detail = event.extra_work
            if "extra_work" in work_fields:
                detail = request.extra_work.model_dump() if request.extra_work else None
            recipient = (
                request.specialist_recipient_id
                if "specialist_recipient_id" in work_fields
                else event.specialist_recipient_id
            )
            await self.check_extra_work(
                event.activity_type,
                detail,
                recipient,
                previous_recipient=event.specialist_recipient_id,
            )
            event.extra_work = detail
            event.specialist_recipient_id = recipient
        if recovery_body:
            from app.api.modules.recovery.service import store

            await store(
                self.uow,
                event,
                current_user,
                recovery_body,
                complete=True,
                actual=request.actual_count
                if request.actual_count is not None
                else event.actual_count,
            )
        event.status = EventStatus.COMPLETED
        if request.result is not None:
            event.result = request.result
        if request.actual_count is not None or (
            event.activity_type == ActivityType.OTHER
            and "actual_count" in request.model_fields_set
        ):
            event.actual_count = request.actual_count

        await self._record_history(
            event.id,
            current_user.id,
            "completed",
            "Захід виконано",
            schedule=(event, before, request),
        )
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def postpone_event(
        self, event_id: UUID, request: PostponeEventRequest, current_user: User
    ) -> Event:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await checked_command(
            self.uow.session, event, current_user, "postponed", request
        ):
            return event
        before = slot(event)
        self._ensure_modifiable(event)
        if event.status in (EventStatus.COMPLETED, EventStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot postpone completed or cancelled events",
            )

        if not request.reason.strip():
            raise HTTPException(422, "Вкажіть причину перенесення")
        old_ids = performer_ids(event)
        staff = (
            await self._build_assignees(request.psychologist_ids, current_user)
            if request.psychologist_ids is not None
            else None
        )
        ids = [s.user_id for s in staff] if staff is not None else old_ids
        day = request.new_date or event.date
        start = (
            request.start_time
            if "start_time" in request.model_fields_set
            else event.start_time
        )
        end = (
            request.end_time
            if "end_time" in request.model_fields_set
            else event.end_time
        )
        await self._ensure_no_overlap(
            ids,
            day,
            start,
            end,
            event.id,
            old_ids,
            allow_partial=(start, end) == (event.start_time, event.end_time),
        )
        if (
            event.status == EventStatus.POSTPONED
            and event.status_reason == request.reason.strip()
            and (event.date, event.start_time, event.end_time, old_ids)
            == (day, start, end, ids)
        ):
            return event
        event.date, event.start_time, event.end_time = day, start, end
        if staff is not None:
            event.assignees = staff
            event.psychologist_id = ids[0]
        event.status = EventStatus.POSTPONED
        event.status_reason = request.reason.strip()

        await self._record_history(
            event.id,
            current_user.id,
            "postponed",
            f"Захід перенесено: {request.reason.strip()}",
            schedule=(event, before, request),
        )
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def cancel_event(
        self, event_id: UUID, request: CancelEventRequest, current_user: User
    ) -> Event:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await checked_command(
            self.uow.session, event, current_user, "cancelled", request
        ):
            return event
        before = slot(event)
        if (
            event.status == EventStatus.CANCELLED
            and not event.is_archived
            and event.status_reason == request.reason
        ):
            return event
        if not request.reason.strip():
            raise HTTPException(422, "Вкажіть причину скасування")
        self._ensure_modifiable(event)
        if event.status in (EventStatus.COMPLETED, EventStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot cancel completed or already cancelled events",
            )

        event.status = EventStatus.CANCELLED
        event.status_reason = request.reason

        await self._record_history(
            event.id,
            current_user.id,
            "cancelled",
            f"Захід скасовано: {request.reason}",
            schedule=(event, before, request),
        )
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def archive_event(
        self,
        event_id: UUID,
        current_user: User,
        request: ArchiveEventRequest | None = None,
    ) -> Event:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await checked_command(
            self.uow.session, event, current_user, "archived", request
        ):
            return event
        before = slot(event)
        if event.activity_type.value in {"recovery", "other"}:
            from app.api.modules.selection.routes import leader

            if not leader(current_user):
                raise HTTPException(403, "Архівування цього напряму доступне керівнику")
        if event.is_archived:
            return event
        if event.is_controlled and event.status == EventStatus.DRAFT:
            from app.api.modules.selection.routes import leader

            if not leader(current_user):
                raise HTTPException(
                    403, "Архів контрольної чернетки доступний керівнику"
                )
            if not request or not request.reason.strip():
                raise HTTPException(
                    422, "Вкажіть підставу архівування контрольної чернетки"
                )
        elif event.status == EventStatus.DRAFT:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot archive draft events, delete them instead",
            )

        event.is_archived = True
        event.archived_at = datetime.now(UTC)

        await self._record_history(
            event.id,
            current_user.id,
            "archived",
            "Захід архівовано"
            + (
                f" · {request.reason.strip()}"
                if request and request.reason.strip()
                else ""
            ),
            schedule=(event, before, request),
        )
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def delete_event(self, event_id: UUID, current_user: User) -> None:
        event = await self._get_event_for_update(event_id)
        self._ensure_can_modify(event, current_user)
        if await self.uow.session.scalar(select(has_group_study(event.id))):
            raise HTTPException(409, "Захід містить групове дослідження")
        if await self.uow.session.get(RecoveryRecord, event.id):
            raise HTTPException(409, "До заходу вже долучено професійний запис")
        if event.status != EventStatus.DRAFT:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Видалити можна лише чернетку. Оновіть захід, щоб побачити доступні дії.",
            )
        if event.is_controlled:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Видалення заходу на контролі недоступне.",
            )

        from app.api.modules.testing.training.models import TrainingRecord

        await protect_inventory(self.uow.session, "event", event)
        if await self.uow.session.get(AdaptationMeeting, event_id):
            raise HTTPException(409, "До заходу прив’язано етап адаптації")
        if await self.uow.session.get(CareVisit, event_id):
            raise HTTPException(409, "Для заходу є приватний запис прийому")
        if await self.uow.session.get(TrainingRecord, event_id):
            raise HTTPException(
                409,
                "Для заняття вже є облік ППсП. Скористайтеся архівуванням, щоб зберегти дані.",
            )
        await self.uow.events.delete(event)
        await self.uow.commit()

    # --- Private helpers ---

    def _ensure_modifiable(self, event: Event) -> None:
        if event.status in (EventStatus.COMPLETED, EventStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot modify completed or cancelled events",
            )
        if event.is_archived:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot modify archived events",
            )
