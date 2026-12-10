import logging

from dishka import FromDishka
from dishka.integrations.taskiq import inject

from app.api.modules.users.services.staff_access import apply_inactivity_policy
from app.database.uow import UnitOfWork
from app.settings import Config
from app.tiq import broker

logger = logging.getLogger(__name__)


@broker.task(
    task_name="app.tasks.staff_access:check_staff_inactivity",
    schedule=[{"cron": "0 * * * *"}],
)
@inject
async def check_staff_inactivity(
    uow: FromDishka[UnitOfWork], config: FromDishka[Config]
):
    count = await apply_inactivity_policy(uow.session, config.inactivity)
    if count:
        logger.info("Suspended %d inactive psychologist accounts", count)
