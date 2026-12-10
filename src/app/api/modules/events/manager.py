from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select

from app.api.modules.events.models import Event, EventHistory
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork


class EventManager:
    def __init__(self, uow: UnitOfWork):
        self.uow = uow

    async def _get_event_or_404(self, event_id: UUID) -> Event:
        event = await self.uow.events.get_by_id(event_id)
        if event is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
            )
        return event

    async def _get_event_for_update(self, event_id: UUID) -> Event:
        # Lock only the calendar row, without the outer joins used for display.
        await self.uow.session.scalar(
            select(Event.id).where(Event.id == event_id).with_for_update()
        )
        return await self._get_event_or_404(event_id)

    def _ensure_can_modify(self, event: Event, user: User) -> None:
        if user.role == UserRole.admin:
            return
        if event.psychologist_id != user.id and not event.is_assigned_to(user.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only access assigned events",
            )

    async def _record_history(
        self,
        event_id: UUID,
        changed_by_id: UUID,
        event_type: str,
        description: str,
        *,
        schedule=None,
    ) -> None:
        history = EventHistory(
            event_id=event_id,
            changed_by_id=changed_by_id,
            event_type=event_type,
            description=description,
        )
        await self.uow.event_history.create(history)
        if schedule:
            event, before, body = schedule
            from app.api.modules.events.models import ScheduleChange
            from app.api.modules.events.schedule import signature, slot

            self.uow.session.add(
                ScheduleChange(
                    history_id=history.id,
                    author_id=changed_by_id,
                    command_id=body.command_id if body else None,
                    fingerprint=signature(event_type, body),
                    details={"before": before, "after": slot(event)},
                )
            )
