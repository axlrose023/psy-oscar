import datetime
import math
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.api.modules.events.enums import ActivityType


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Option(StrictModel):
    value: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=300)


class Question(StrictModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,80}$")
    text: str = Field(min_length=1, max_length=10000)
    block: str | None = Field(
        None, min_length=1, max_length=100, exclude_if=lambda v: v is None
    )
    options: list[Option] = Field(max_length=20)
    kind: Literal["text", "points"] | None = Field(None, exclude_if=lambda v: v is None)
    image: str | None = Field(
        None,
        max_length=2_000_000,
        pattern=r"^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+=*$",
        exclude_if=lambda v: v is None,
    )

    @model_validator(mode="after")
    def response_format(self):
        if self.kind and self.options or not self.kind and len(self.options) < 2:
            raise ValueError("Набір варіантів не відповідає типу завдання")
        return self


class Content(StrictModel):
    instructions: str = Field(min_length=1, max_length=30000)
    questions: list[Question] = Field(min_length=1, max_length=1000)
    norm_groups: dict[str, str] = Field(default_factory=dict, max_length=10)
    time_limit_seconds: int | None = Field(
        None, ge=1, le=14400, exclude_if=lambda v: v is None
    )
    requires_consent: bool = False
    record_response_time: bool = False
    allow_answer_edit: bool = False
    answer_edit_source: str | None = Field(None, max_length=3000)

    @model_validator(mode="after")
    def unique_ids(self):
        if self.allow_answer_edit and not (self.answer_edit_source or "").strip():
            raise ValueError(
                "Для зміни підтверджених відповідей вкажіть дозвіл із джерела методики"
            )
        ids = [q.id for q in self.questions]
        if len(ids) != len(set(ids)):
            raise ValueError("Номери запитань повинні бути унікальними")
        for q in self.questions:
            opts = [o.value for o in q.options]
            if len(opts) != len(set(opts)):
                raise ValueError("Варіанти відповіді повинні бути унікальними")
        return self


class ScoreCondition(StrictModel):
    scale_id: str = Field(min_length=1, max_length=80)
    min: float | None = Field(None, strict=True, allow_inf_nan=False, ge=-1e12, le=1e12)
    max: float | None = Field(None, strict=True, allow_inf_nan=False, ge=-1e12, le=1e12)

    @model_validator(mode="after")
    def bounds(self):
        if self.min is None and self.max is None:
            raise ValueError("Вкажіть хоча б одну межу діапазону")
        if self.min is not None and self.max is not None and self.min > self.max:
            raise ValueError("Нижня межа повинна бути не більшою за верхню")
        return self


class ScoreConclusion(StrictModel):
    id: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=300)
    text: str = Field(min_length=1, max_length=10000)
    mode: Literal["all", "any"] = "all"
    conditions: list[ScoreCondition] = Field(min_length=1, max_length=50)


class ImportVersion(StrictModel):
    methodic_id: UUID
    code: str = Field(pattern=r"^[a-z0-9_-]{1,80}$")
    version: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=300)
    source: str = Field(min_length=1, max_length=3000)
    content: Content
    scoring: dict
    warnings: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_scoring(self):
        if self.content.time_limit_seconds or any(
            q.kind or q.image for q in self.content.questions
        ):
            raise ValueError(
                "Спеціальні завдання постачаються з перевіреним алгоритмом методики"
            )
        # MBDO is a packaged adapter; imports use the common weighted-sum engine.
        if self.scoring.get("engine") not in ("weighted_sum_v1", "weighted_sum_v2"):
            raise ValueError("Підтримуються weighted_sum_v1 та weighted_sum_v2")
        if set(self.scoring) - {"engine", "scales", "conclusions"}:
            raise ValueError(
                "Непідтримувані налаштування алгоритму. Доступні зважені суми та умови висновків."
            )
        scales = self.scoring.get("scales", [])
        if not isinstance(scales, list) or not 1 <= len(scales) <= 100:
            raise ValueError("Вкажіть від 1 до 100 шкал")
        questions = {q.id: {o.value for o in q.options} for q in self.content.questions}
        ids = []
        for scale in scales:
            if (
                not isinstance(scale, dict)
                or not isinstance(scale.get("id"), str)
                or not scale["id"]
            ):
                raise ValueError("Шкала повинна мати id")
            if (
                len(scale["id"]) > 80
                or not isinstance(scale.get("label", scale["id"]), str)
                or len(scale.get("label", scale["id"])) > 300
            ):
                raise ValueError("Некоректна назва шкали")
            if set(scale) - {"id", "label", "weights"}:
                raise ValueError("Непідтримувані налаштування шкали")
            ids.append(scale["id"])
            weights = scale.get("weights")
            if not isinstance(weights, dict) or not weights:
                raise ValueError("Шкала повинна містити weights")
            for qid, mapping in weights.items():
                if qid not in questions or not isinstance(mapping, dict) or not mapping:
                    raise ValueError("Невідоме запитання у ключі шкали")
                for option, value in mapping.items():
                    if (
                        option not in questions[qid]
                        or type(value) not in (int, float)
                        or not math.isfinite(value)
                        or abs(value) > 1e9
                    ):
                        raise ValueError("Неприпустимий варіант або вага у ключі")
        if len(ids) != len(set(ids)):
            raise ValueError("Коди шкал повинні бути унікальними")
        rules = self.scoring.get("conclusions", [])
        if not isinstance(rules, list) or len(rules) > 100:
            raise ValueError("Доступно до 100 автоматизованих висновків")
        if rules and self.scoring["engine"] != "weighted_sum_v2":
            raise ValueError("Для автоматизованих висновків потрібен weighted_sum_v2")
        parsed = [ScoreConclusion.model_validate(rule) for rule in rules]
        if len({rule.id for rule in parsed}) != len(parsed):
            raise ValueError("Коди висновків повинні бути унікальними")
        for rule in parsed:
            if any(condition.scale_id not in ids for condition in rule.conditions):
                raise ValueError("У висновку вказано невідому шкалу")
        if "conclusions" in self.scoring:
            self.scoring["conclusions"] = [
                rule.model_dump(exclude_none=True) for rule in parsed
            ]
        return self


class AssignAttempt(StrictModel):
    version_id: UUID
    respondent_id: UUID
    request_id: UUID
    event_id: UUID | None = None
    activity_type: ActivityType = ActivityType.PPV
    norm_group: str | None = Field(None, max_length=80)


class PaperAnswers(AssignAttempt):
    test_date: datetime.date
    answers: dict[str, str] = Field(min_length=1, max_length=1000)


class UpdateDraft(ImportVersion):
    expected_checksum: str = Field(pattern=r"^[a-f0-9]{64}$")


class AttemptContext(StrictModel):
    attempt_id: UUID | None = None


class StartAttempt(AttemptContext):
    understood: bool = Field(strict=True)
    consent: bool = Field(strict=True)


class SaveAnswer(AttemptContext):
    view_id: UUID | None = None
    interrupted: bool = False
    answer: str = Field(min_length=1, max_length=80)
    revision: int = Field(ge=0)


class Revision(AttemptContext):
    revision: int = Field(ge=0)


class Presentation(Revision):
    view_id: UUID


class CancelAttempt(Revision):
    reason: str = Field(min_length=3, max_length=1000)


class ReviewAttempt(Revision):
    conclusion: str = Field(min_length=1, max_length=5000)
    observations: str | None = Field(None, max_length=1500)

    @field_validator("conclusion")
    @classmethod
    def nonempty_conclusion(cls, value):
        if not value.strip():
            raise ValueError("Внесіть висновок психолога")
        return value.strip()

    @field_validator("observations")
    @classmethod
    def trim_observations(cls, value):
        return value.strip() or None if value is not None else None


class VersionStatus(StrictModel):
    status: Literal["published", "retired"]
    expected_checksum: str | None = Field(None, pattern=r"^[a-f0-9]{64}$")
