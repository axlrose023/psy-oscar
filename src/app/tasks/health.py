import logging

from app.settings import get_config
from app.tiq import broker

logger = logging.getLogger(__name__)


@broker.task(schedule=[{"cron": "* * * * *"}])  # Every minute
async def health_check():
    if get_config().pilot_deployment:
        from app.pilot import record_queue_heartbeat

        await record_queue_heartbeat()
    logger.info("Health check task executed.")
