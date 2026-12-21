from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.settings import get_config

config = get_config()
engine = create_async_engine(
    config.database_url,
    hide_parameters=True,
    pool_pre_ping=config.pilot_deployment,
    **({"pool_size": 5, "max_overflow": 5, "pool_timeout": 5} if config.pilot_deployment else {}),
)

SessionFactory = async_sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)
