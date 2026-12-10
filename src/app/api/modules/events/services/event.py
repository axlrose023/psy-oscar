from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import or_, select

from app.api.common.utils import build_filters
from app.api.modules.adaptation.models import AdaptationMeeting
from app.api.modules.care.access import care_calendar_names
from app.api.modules.care.models import CareVisit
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
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User


class EventService(EventManager):
    async def _build_assignees(
        self, requested_ids: list[UUID] | None, current_user: User
    ) -> list[EventAssignee]:
        if current_user.role != UserRole.admin:
            if requested_ids and any(
                user_id != current_user.id for user_id in requested_ids
            ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only create events for yourself",
                )
            requested_ids = [current_user.id]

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
            self._ensure_can_modify(existing, current_user)
            return existing
        event = await self.prepare_event(request, current_user)
        await self.uow.commit()
        return await self.uow.events.get_by_id(event.id)

    async def prepare_event(
        self, request: CreateEventRequest, current_user: User
    ) -> Event:
        """Stage the calendar event and history for an atomic professional workflow."""
        assignees = await self._build_assignees(
            self._request_assignee_ids(request), current_user
        )
        assignee_ids = [assignee.user_id for assignee in assignees]
        await self._ensure_no_overlap(
            assignee_ids, request.date, request.start_time, request.end_time
        )

        if request.task_id:
            task = await self.uow.tasks.get_by_id(request.task_id)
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

        # Psychologists only see their own events
        if current_user.role != UserRole.admin:
            psychologist_id = current_user.id

        filters = build_filters(Event, filter_data)
        if psychologist_id:
            filters.append(
                (Event.psychologist_id == psychologist_id)
                | Event.assignees.any(EventAssignee.user_id == psychologist_id)
            )

        if date_gte:
            filters.append(Event.date >= date_gte)
        if date_lte:
            filters.append(Event.date <= date_lte)

        events = await self.uow.events.get_all(
            limit=params.page_size, offset=params.offset, filters=filters
        )

        total = await self.uow.events.get_total_count(filters)
        return EventsPaginationResponse(
            total=total,
            items=await self.calendar_responses(events, current_user),
            page=params.page,
            page_size=params.page_size,
        )

    async def calendar_responses(
        self, events: Sequence[Event], user: User
    ) -> list[EventResponse]:
        responses = [EventResponse.model_validate(event) for event in events]
        unnamed = [
            event
            for event in responses
            if event.activity_type == ActivityType.AID
            and event.respondent_id
            and not event.respondent_name
        ]
        if unnamed:
            names = await care_calendar_names(
                self.uow, {event.respondent_id for event in unnamed}, user
            )
            for event in unnamed:
                event.respondent_name = names.get(event.respondent_id)
        return responses

    async def get_hr_officers(self) -> list[str]:
        return list(await self.uow.events.get_hr_officers())

    async def get_event(self, event_id: UUID, current_user: User) -> Event:
        event = await self._get_event_or_404(event_id)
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
            from app.api.modules.testing.models import ClimateCollection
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
        self._ensure_modifiable(event)

        data = request.model_dump(
            exclude_unset=True, exclude={"recovery", "command_id", "expected_revision"}
        )
        if any(
            key in data and data[key] != getattr(event, key)
            for key in ("activity_type", "respondent_id", "target_unit")
        ):
            from app.api.modules.testing.models import ClimateCollection

            if await self.uow.session.get(ClimateCollection, event.id):
                raise HTTPException(
                    409, "Після відкриття опитування напрям і підрозділ зафіксовані"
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

        if "task_id" in data and data["task_id"] is not None:
            task = await self.uow.tasks.get_by_id(data["task_id"])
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
        await self._ensure_no_overlap(
            assignee_ids,
            new_date,
            new_start,
            new_end,
            exclude_id=event.id,
            previous=performer_ids(event),
            allow_partial=(new_start, new_end) == (event.start_time, event.end_time),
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
            "Захід оновлено",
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

        if event.activity_type == ActivityType.RECOVERY:
            from app.api.modules.recovery.service import access

            profile = await self.uow.session.get(RecoveryRecord, event_id)
            if profile:
                await access(self.uow, event, current_user)
            if (
                event.status == EventStatus.COMPLETED
                and request.recovery
                and profile
                and not event.is_archived
            ):
                data = request.recovery.model_dump(
                    mode="json", exclude={"reason", "revision"}
                )
                data["confirmed"].sort()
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
        self._ensure_modifiable(event)
        if await self.uow.session.get(CareVisit, event_id):
            raise HTTPException(409, "Завершіть прийом у розділі «Запис прийому»")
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

        if recorded_training and recorded_training.attendance:
            attendance = recorded_training.attendance
            present = sum(p["status"] == "present" for p in attendance)
            total = (
                request.actual_count
                if request.actual_count is not None
                else event.actual_count
            )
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
                and (event.planned_count or 0) <= len(roster)
                and all(p["status"] != "planned" for p in attendance)
            )
            if total is None and complete:
                event.actual_count = present

        if request.recovery:
            from app.api.modules.recovery.service import store

            await store(
                self.uow,
                event,
                current_user,
                request.recovery,
                complete=True,
                actual=request.actual_count
                if request.actual_count is not None
                else event.actual_count,
            )
        event.status = EventStatus.COMPLETED
        if request.result is not None:
            event.result = request.result
        if request.actual_count is not None:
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
        from app.api.modules.testing.models import ClimateCollection

        if await self.uow.session.get(ClimateCollection, event.id):
            raise HTTPException(409, "Захід містить анонімне опитування")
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
