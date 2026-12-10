import logging

from dishka import FromDishka
from dishka.integrations.taskiq import inject

from app.api.modules.events.schedule import mark_due
from app.database.uow import UnitOfWork
from app.tiq import broker

logger = logging.getLogger(__name__)


@broker.task(
    task_name="app.tasks.overdue_events:check_overdue_events",
    schedule=[{"cron": "*/5 * * * *"}],
)  # Every 5 minutes
@inject
async def check_overdue_events(uow: FromDishka[UnitOfWork]):
    count = await mark_due(uow.session)
    await uow.commit()

    if count:
        logger.info("Marked %d events as overdue", count)
