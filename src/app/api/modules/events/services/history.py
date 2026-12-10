from collections.abc import Sequence
from uuid import UUID

from app.api.modules.events.manager import EventManager
from app.api.modules.events.schema import EventHistoryResponse
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.settings import get_config


class EventHistoryService(EventManager):
    async def get_event_history(
        self, event_id: UUID, current_user: User
    ) -> Sequence[EventHistoryResponse]:
        event = await self._get_event_or_404(event_id)
        self._ensure_can_modify(event, current_user)
        records = await self.uow.event_history.get_by_event_id(event_id)
        rows = [EventHistoryResponse.model_validate(r) for r in records]
        if (
            current_user.role == UserRole.admin
            and current_user.id in get_config().care_leaders
        ):
            return rows
        for row in rows:
            if not row.schedule_change:
                continue
            if current_user.role != UserRole.psychologist:
                row.schedule_change = None
            else:
                row.schedule_change.details = {
                    side: {
                        key: value for key, value in snapshot.items() if key != "staff"
                    }
                    for side, snapshot in row.schedule_change.details.items()
                }
        return rows
