from functools import lru_cache
from pathlib import Path
from typing import Literal, final
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from yarl import URL


class PostgresConfig(BaseModel):
    user: str
    password: str
    host: str
    port: int = 5432
    db: str


class RedisConfig(BaseModel):
    host: str
    port: int = 6379
    db: int = 0
    password: str | None = None


class JwtConfig(BaseModel):
    secret_key: str
    algorithm: str = "HS256"
    access_token_expires_in_minutes: int = 30
    refresh_expires_in_minutes: int = 1440  # 1 day


class APIConfig(BaseModel):
    title: str = "Template API"
    version: str = "1.0.0"
    port: int = 8000
    host: str = "0.0.0.0"
    allowed_hosts: list[str]

    page_max_size: int = 500
    page_default_size: int = 10


class PathsConfig:
    src_path = Path(__file__).parent.parent
    app_path = src_path / "app"
    database_path = app_path / "database"
    models_path = database_path / "models"
    modules_path = app_path / "api" / "modules"


class InactivityConfig(BaseModel):
    days: int = Field(default=0, ge=0, le=365)
    starts_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def validate_start(self) -> "InactivityConfig":
        if self.days and self.starts_at is None:
            raise ValueError("An inactivity policy requires a timezone-aware starts_at")
        return self


class TrainingFeedbackForm(BaseModel):
    reference: str = Field(min_length=1, max_length=200)
    scale_min: Literal[0, 1]
    collection: Literal["named", "unnamed"]


@final
class Config(BaseSettings):
    model_config: SettingsConfigDict = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="APP__",
        env_nested_delimiter="__",
        extra="ignore",
        hide_input_in_errors=True,
    )

    env: Literal["local", "dev", "prod"] = "local"
    pilot_deployment: bool = False
    pilot_origin: str | None = None

    api: APIConfig
    jwt: JwtConfig
    inactivity: InactivityConfig = InactivityConfig()
    training_feedback_form: TrainingFeedbackForm | None = None
    report_converter: str | None = None
    planning_holidays: frozenset[str] = frozenset()
    planning_workdays: frozenset[str] = frozenset()
    recovery_writes_enabled: bool = True
    climate_collection_enabled: bool = True
    manual_questionnaire_writes_enabled: bool = True
    report_writes_enabled: bool = True
    training_extras_enabled: bool = True
    selection_writes_enabled: bool = True
    workspace_processes_enabled: bool = False
    product_feedback_writes_enabled: bool = False
    product_feedback_recipient_id: UUID | None = None
    workspace_process_users: frozenset[UUID] = frozenset()
    workspace_process_units: frozenset[UUID] = frozenset()
    assignment_writes_enabled: bool = True
    extended_categories_enabled: bool = False
    adaptation_writes_enabled: bool = True
    adaptation_calendar_confirmed: bool = True
    care_writes_enabled: bool = True
    # Individually appointed heads of the whole clinical service (Appendix B.1).
    care_leaders: frozenset[UUID] = frozenset()
    # Explicitly appointed psychologist-clerks. Job titles do not confer access.
    care_registrars: frozenset[UUID] = frozenset()

    postgres: PostgresConfig
    redis: RedisConfig

    paths: PathsConfig = PathsConfig()

    @model_validator(mode="after")
    def validate_pilot(self) -> "Config":
        if not self.pilot_deployment:
            return self
        origin = URL(self.pilot_origin or "")
        if (
            self.env != "prod"
            or not origin.host
            or origin.user is not None
            or origin.path != "/"
            or origin.query_string
            or origin.fragment
            or (
                origin.scheme != "https"
                and not (
                    origin.scheme == "http"
                    and origin.host in {"localhost", "127.0.0.1"}
                )
            )
        ):
            raise ValueError(
                "Pilot requires prod and a single HTTPS origin or loopback HTTP"
            )
        key = self.jwt.secret_key
        if len(key.encode()) < 32 or self.jwt.algorithm != "HS256":
            raise ValueError(
                "Pilot requires a dedicated HS256 key of at least 32 bytes"
            )
        if (
            not self.postgres.password
            or not self.redis.password
            or self.api.allowed_hosts
        ):
            raise ValueError(
                "Pilot requires database/cache passwords and same-origin API access"
            )
        return self

    @property
    def database_url(self) -> str:
        host = "localhost" if self.env == "local" else self.postgres.host
        return str(
            URL.build(
                scheme="postgresql+asyncpg",
                user=self.postgres.user,
                password=self.postgres.password,
                host=host,
                port=self.postgres.port,
                path=f"/{self.postgres.db}",
            )
        )

    @property
    def redis_url(self) -> str:
        host = "localhost" if self.env == "local" else self.redis.host
        return str(
            URL.build(
                scheme="redis",
                password=self.redis.password,
                host=host,
                port=self.redis.port,
                path=f"/{self.redis.db}",
            )
        )


@lru_cache
def get_config() -> Config:
    return Config()
