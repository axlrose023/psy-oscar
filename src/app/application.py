import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from dishka.integrations.fastapi import setup_dishka
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator

from app.api import register_routers
from app.ioc import get_async_container
from app.services.logging import setup_logging
from app.settings import get_config

config = get_config()
setup_logging(config.env)
logger = logging.getLogger(__name__)


async def ping() -> None | dict:
    """Ping endpoint to check if the service is alive."""
    return {"message": "pong"}


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    if config.pilot_deployment:
        from app.pilot import check_resources

        check_resources(config)
    logger.info("Starting application...")
    yield
    logger.info("Shutting down application...")


async def readiness():
    from app.pilot import check_dependencies

    try:
        await check_dependencies()
    except Exception:
        return JSONResponse({"ready": False}, status_code=503)
    return {"ready": True}


def get_production_app() -> FastAPI:
    """Get the FastAPI application instance."""
    app = FastAPI(
        title=config.api.title,
        version=config.api.version,
        lifespan=lifespan,
        openapi_url=None if config.pilot_deployment else "/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.api.allowed_hosts,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    router = APIRouter()
    router.add_api_route("/ping", ping, methods=["GET"])
    if config.pilot_deployment:
        router.add_api_route(
            "/ready", readiness, methods=["GET"], include_in_schema=False
        )
    register_routers(router)
    app.include_router(router)

    setup_dishka(get_async_container(), app)

    # Setup Prometheus metrics
    if not config.pilot_deployment:
        Instrumentator().instrument(app).expose(app)
    else:
        from app.pilot import SafeServerErrors

        app.add_middleware(SafeServerErrors)

    return app
