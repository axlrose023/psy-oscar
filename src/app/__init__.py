import uvicorn


def main() -> None:
    from app.settings import get_config

    config = get_config()
    reload = config.env == "local"
    uvicorn.run(
        "app.application:get_production_app",
        host=config.api.host,
        port=config.api.port,
        reload=reload,
        factory=True,
        reload_dirs=["src/app/"] if reload else None,
        root_path="/api" if config.pilot_deployment else "",
        access_log=not config.pilot_deployment,
        proxy_headers=not config.pilot_deployment,
        timeout_graceful_shutdown=65 if config.pilot_deployment else None,
    )
