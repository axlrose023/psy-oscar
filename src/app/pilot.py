"""Internal probes and startup checks for the pilot deployment."""

import asyncio
import logging
import os
import sys
from functools import lru_cache
from time import time
from urllib.request import urlopen
from uuid import uuid4
from zoneinfo import ZoneInfo

from alembic.config import Config as AlembicConfig
from alembic.script import ScriptDirectory
from redis.asyncio import Redis
from sqlalchemy import text
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.database.engine import engine
from app.settings import Config, get_config

logger = logging.getLogger(__name__)
HEARTBEAT = "oscar:pilot:queue-heartbeat"
HEARTBEAT_TTL = 150


@lru_cache
def migration_heads() -> set[str]:
    return set(ScriptDirectory.from_config(AlembicConfig("alembic.ini")).get_heads())


def check_resources(config: Config) -> None:
    ZoneInfo("Europe/Kyiv")
    resources = {
        "testing": ("annex_a_v1.json", "mbdo.json", "group_G_V.docx"),
        "care": ("care_G_VIII.docx",),
        "adaptation": ("adaptation_G_XII.docx",),
        "selection": ("selection_G_I.docx",),
    }
    for module, names in resources.items():
        for name in names:
            if not (config.paths.modules_path / module / "data" / name).is_file():
                raise RuntimeError(f"Missing packaged resource: {module}/{name}")
    if not config.report_converter or not os.access(config.report_converter, os.X_OK):
        raise RuntimeError("Report converter is unavailable")
    if not migration_heads():
        raise RuntimeError("Alembic heads are unavailable")


def redis_client() -> Redis:
    return Redis.from_url(
        get_config().redis_url, socket_connect_timeout=1, socket_timeout=1
    )


async def check_dependencies() -> None:
    async with asyncio.timeout(2):
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
            installed = await connection.scalars(
                text("SELECT version_num FROM alembic_version")
            )
            if set(installed) != migration_heads():
                raise RuntimeError("Database revision mismatch")
        async with redis_client() as redis:
            if not await redis.ping():
                raise RuntimeError("Redis ping failed")


async def check_migration() -> None:
    async with engine.begin() as connection:
        installed = await connection.scalars(
            text("SELECT version_num FROM alembic_version")
        )
        if set(installed) != migration_heads():
            raise RuntimeError("Database revision mismatch")
        await connection.execute(
            text("REVOKE INSERT, UPDATE, DELETE ON alembic_version FROM oscar_app")
        )


async def record_queue_heartbeat() -> None:
    async with redis_client() as redis:
        await redis.set(HEARTBEAT, int(time()), ex=HEARTBEAT_TTL)


async def check_queue() -> None:
    async with redis_client() as redis:
        heartbeat = await redis.get(HEARTBEAT)
    if not heartbeat or not 0 <= time() - int(heartbeat) < HEARTBEAT_TTL:
        raise RuntimeError("Queue heartbeat expired")


class SafeServerErrors:
    """Keep SQL details, submitted data and query strings out of pilot error logs."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def track_start(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, track_start)
        except Exception as error:
            route = getattr(scope.get("route"), "path", "unknown")
            incident = uuid4().hex
            logger.error(
                "Request failed: %s %s [%s]", route, type(error).__name__, incident
            )
            if started:
                # Abort an incomplete stream without exposing the underlying exception.
                raise RuntimeError(f"Response interrupted [{incident}]") from None
            response = JSONResponse(
                {"detail": "Внутрішня помилка сервера.", "request_id": incident},
                status_code=500,
            )
            await response(scope, receive, send)


def main() -> None:
    check = sys.argv[1]
    try:
        if check == "api":
            with urlopen("http://127.0.0.1:8000/ready", timeout=3) as response:
                if response.status != 200:
                    raise RuntimeError("API not ready")
        elif check == "queue":
            asyncio.run(check_queue())
        elif check == "migrate-check":
            asyncio.run(check_migration())
        else:
            raise ValueError("Unknown pilot check")
    except Exception as error:
        sys.exit(f"Pilot check {check} failed ({type(error).__name__})")


if __name__ == "__main__":
    main()
