"""Administrative drafts, source checks and publication for hand-entered forms."""

import datetime
import hashlib
import json
import math
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.modules.testing.interactive.models import QuestionnaireEditionAudit
from app.api.modules.testing.interactive.models import QuestionnaireVersion as Version
from app.api.modules.testing.interactive.schema import (
    ImportVersion,
    ScoreConclusion,
    StrictModel,
)
from app.api.modules.testing.interactive.scoring import calculate
from app.api.modules.testing.models import Methodic
from app.settings import get_config

Key = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,80}$")]
Code = Annotated[str, Field(min_length=1, max_length=80)]
Checksum = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Weight = Annotated[float, Field(strict=True, allow_inf_nan=False, ge=-1e9, le=1e9)]
ExpectedScore = Annotated[
    float, Field(strict=True, allow_inf_nan=False, ge=-1e12, le=1e12)
]


class DraftOption(StrictModel):
    value: Code
    label: str = Field(max_length=300)


class DraftQuestion(StrictModel):
    id: Key
    text: str = Field(max_length=10000)
    block: str | None = Field(None, max_length=100)
    options: list[DraftOption] = Field(min_length=2, max_length=20)


class DraftContent(StrictModel):
    instructions: str = Field(max_length=30000)
    questions: list[DraftQuestion] = Field(min_length=1, max_length=1000)
    requires_consent: Literal[True] = True
    record_response_time: bool = True
    allow_answer_edit: bool = False
    answer_edit_source: str | None = Field(None, max_length=3000)


class DraftScale(StrictModel):
    id: Key
    label: str = Field(max_length=300)
    # Missing question: undecided. Null: explicitly excluded from this scale.
    weights: dict[
        Key, Annotated[dict[Code, Weight | None], Field(max_length=20)] | None
    ] = Field(default_factory=dict, max_length=1000)


class DraftCondition(StrictModel):
    scale_id: str = Field(max_length=80)
    min: ExpectedScore | None = None
    max: ExpectedScore | None = None


class DraftConclusion(StrictModel):
    id: Code
    title: str = Field(max_length=300)
    text: str = Field(max_length=10000)
    mode: Literal["all", "any"] = "all"
    conditions: list[DraftCondition] = Field(max_length=50)


class DraftScoring(StrictModel):
    scales: list[DraftScale] = Field(min_length=1, max_length=100)
    conclusions: list[DraftConclusion] = Field(default_factory=list, max_length=100)


class ManualDraft(StrictModel):
    methodic_id: UUID
    version: str = Field(max_length=80)
    title: str = Field(max_length=300)
    source: str = Field(max_length=3000)
    content: DraftContent
    scoring: DraftScoring
    warnings: list[Annotated[str, Field(max_length=3000)]] = Field(
        default_factory=list, max_length=50
    )
    expected_checksum: Checksum | None = None

    @model_validator(mode="after")
    def references(self):
        questions = {q.id: {o.value for o in q.options} for q in self.content.questions}
        if len(questions) != len(self.content.questions) or any(
            len(questions[q.id]) != len(q.options) for q in self.content.questions
        ):
            raise ValueError("Коди запитань і варіантів повинні бути унікальними")
        scales = {s.id for s in self.scoring.scales}
        if len(scales) != len(self.scoring.scales):
            raise ValueError("Кожна шкала повинна мати унікальний код")
        if any(
            qid not in questions
            or (mapping is not None and not mapping.keys() <= questions[qid])
            for s in self.scoring.scales
            for qid, mapping in s.weights.items()
        ):
            raise ValueError("У ключі є видалене запитання або варіант")
        return self


class SourceCheck(StrictModel):
    expected_checksum: Checksum
    answers: dict[Key, Code] = Field(min_length=1, max_length=1000)
    expected_scores: dict[Key, ExpectedScore] = Field(min_length=1, max_length=100)
    reference: str = Field(min_length=1, max_length=3000)
    expected_conclusions: list[Code] = Field(default_factory=list, max_length=100)


def manual_writes_enabled() -> bool:
    return get_config().manual_questionnaire_writes_enabled


def require_manual_writes():
    if not manual_writes_enabled():
        raise HTTPException(503, "Створення й активацію ручних редакцій вимкнено")


def validate_manual_methodic(methodic):
    if not methodic or not methodic.is_active:
        raise HTTPException(400, "Оберіть активну методику каталогу")
    if methodic.manual_test_restriction:
        raise HTTPException(409, methodic.manual_test_restriction)


def draft_errors(definition):
    issues = []

    def issue(section, message, question=None, scale=None):
        # Bound the response even for very large incomplete drafts.
        if len(issues) < 40:
            issues.append(
                {
                    "section": section,
                    "message": message,
                    "question": question,
                    "scale": scale,
                }
            )

    content, scoring = definition["content"], definition["scoring"]
    answer_source = (content.get("answer_edit_source") or "").strip()
    if (
        any(not definition[k].strip() for k in ("title", "source", "version"))
        or not content["instructions"].strip()
    ):
        issue("general", "Заповніть назву, редакцію, джерело та інструкцію.")
    if content.get("allow_answer_edit") and not answer_source:
        issue("general", "Вкажіть, де джерело дозволяє змінювати відповідь.")
    for i, question in enumerate(content["questions"]):
        labels = [o["label"].strip() for o in question["options"]]
        if not question["text"].strip() or not all(labels):
            issue(
                "questions",
                f"Доповніть текст і варіанти запитання {i + 1}.",
                question=i,
            )
        elif len({label.casefold() for label in labels}) != len(labels):
            issue("questions", f"Розрізніть варіанти запитання {i + 1}.", question=i)
    scale_ids = {s["id"] for s in scoring["scales"]}
    for index, scale in enumerate(scoring["scales"]):
        label = scale["label"].strip() or str(index + 1)
        if not scale["label"].strip():
            issue("scales", "Вкажіть назву шкали.", scale=index)
        weights = scale["weights"]
        for i, question in enumerate(content["questions"]):
            qid = question["id"]
            group = weights.get(qid)
            if qid not in weights or (
                group is not None
                and any(group.get(o["value"]) is None for o in question["options"])
            ):
                issue(
                    "scales",
                    f"Вкажіть внесок запитання {i + 1} у шкалу «{label}».",
                    question=i,
                    scale=index,
                )
        if all(mapping is None for mapping in weights.values()):
            issue(
                "scales",
                f"Оберіть хоча б одне запитання для шкали «{label}».",
                scale=index,
            )
    seen = set()
    for i, rule in enumerate(scoring.get("conclusions", [])):
        try:
            ScoreConclusion.model_validate(rule)
        except ValidationError:
            issue("conclusions", f"Доповніть правило висновку {i + 1}.")
        if (
            not rule["title"].strip()
            or not rule["text"].strip()
            or rule["id"] in seen
            or any(c["scale_id"] not in scale_ids for c in rule["conditions"])
        ):
            issue("conclusions", f"Перевірте назву, текст і шкали висновку {i + 1}.")
        seen.add(rule["id"])
    return issues


def editor_definition(version):
    return {
        key: getattr(version, key)
        for key in (
            "methodic_id",
            "code",
            "version",
            "title",
            "source",
            "content",
            "scoring",
            "warnings",
        )
    }


def compile_draft(version):
    definition = editor_definition(version)
    issues = draft_errors(definition)
    if issues:
        raise HTTPException(
            422, {"message": "Доповніть чернетку перед перевіркою.", "issues": issues}
        )
    rules = version.scoring.get("conclusions", [])
    definition["scoring"] = {
        "engine": "weighted_sum_v2",
        "scales": [
            {
                **scale,
                "weights": {
                    question: weights
                    for question, weights in scale["weights"].items()
                    if weights is not None
                },
            }
            for scale in version.scoring["scales"]
        ],
        "conclusions": rules,
    }
    try:
        return ImportVersion.model_validate(definition).model_dump(mode="json")
    except ValidationError as error:
        raise HTTPException(
            422,
            {
                "message": "Перевірте параметри редакції.",
                "issues": [
                    {"section": "preview", "message": item["msg"]}
                    for item in error.errors(
                        include_url=False, include_context=False, include_input=False
                    )[:10]
                ],
            },
        ) from None


def authoring_summary(version):
    if not version.authoring:
        return None
    checked = version.authoring.get("check")
    ready = bool(
        checked and checked["matched"] and checked["checksum"] == version.checksum
    )
    return {
        "checked": ready,
        "saved_at": version.authoring["saved_at"],
        "saved_by": version.authoring.get("saved_by_name"),
        "reference": checked["reference"] if ready else None,
    }


class ManualAuthoring:
    def __init__(self, session):
        self.db = session

    def audit(self, version, user, action):
        self.db.add(
            QuestionnaireEditionAudit(
                version_id=version.id,
                actor_id=user.id,
                action=action,
                checksum=version.checksum,
            )
        )

    async def lock(self, identifier):
        return await self.db.scalar(
            select(Version)
            .where(Version.id == identifier)
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    async def save(self, identifier, body, user):
        require_manual_writes()
        data = body.model_dump(
            mode="json", exclude={"expected_checksum", "methodic_id"}
        )
        data["title"] = body.title.strip()
        data["source"] = body.source.strip()
        data["version"] = body.version.strip() or f"r-{identifier.hex[:12]}"
        data["scoring"]["engine"] = "weighted_sum_v2"
        checksum = hashlib.sha256(
            json.dumps(
                [str(body.methodic_id), data], sort_keys=True, ensure_ascii=False
            ).encode()
        ).hexdigest()
        version = await self.lock(identifier)
        methodic = await self.db.get(Methodic, body.methodic_id)
        validate_manual_methodic(methodic)
        if version:
            if (
                not version.authoring
                or version.status != "draft"
                or version.methodic_id != body.methodic_id
            ):
                raise HTTPException(
                    409, "Цю редакцію вже активовано або створено для іншої методики"
                )
            if version.checksum == checksum:
                return self.saved(version)
            if version.checksum != body.expected_checksum:
                raise HTTPException(
                    409, "Чернетку змінено. Відкрийте актуальну редакцію."
                )
        elif body.expected_checksum:
            raise HTTPException(404, "Чернетку не знайдено")
        now = datetime.datetime.now(datetime.UTC).isoformat()
        authorship = {
            "created_by": version.authoring["created_by"] if version else str(user.id),
            "saved_by": str(user.id),
            "saved_by_name": " ".join(filter(None, (user.last_name, user.first_name)))
            or user.username,
            "saved_at": now,
        }
        try:
            if not version:
                version = Version(
                    id=identifier,
                    methodic_id=body.methodic_id,
                    code=f"manual-{body.methodic_id}",
                    status="draft",
                    checksum=checksum,
                    authoring=authorship,
                    **data,
                )
                self.db.add(version)
                await self.db.flush()
                self.audit(version, user, "created")
            else:
                for key, value in data.items():
                    setattr(version, key, value)
                version.checksum = checksum
                version.authoring = authorship
                self.audit(version, user, "saved")
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            current = await self.lock(identifier)
            if (
                current
                and current.authoring
                and current.status == "draft"
                and current.checksum == checksum
            ):
                return self.saved(current)
            raise HTTPException(
                409, "Редакція з таким позначенням уже існує."
            ) from None
        return self.saved(version)

    @staticmethod
    def saved(version):
        return {
            "id": version.id,
            "version": version.version,
            "checksum": version.checksum,
            "authoring": authoring_summary(version),
            "issues": draft_errors(editor_definition(version)),
        }

    async def check(self, identifier, body, user):
        require_manual_writes()
        version = await self.lock(identifier)
        if not version or not version.authoring or version.status != "draft":
            raise HTTPException(404, "Ручну чернетку не знайдено")
        if version.checksum != body.expected_checksum:
            raise HTTPException(409, "Чернетку змінено. Перевірте актуальну редакцію.")
        validate_manual_methodic(await self.db.get(Methodic, version.methodic_id))
        definition = compile_draft(version)
        options = {
            question["id"]: {option["value"] for option in question["options"]}
            for question in definition["content"]["questions"]
        }
        scores = definition["scoring"]["scales"]
        if options.keys() != body.answers.keys() or any(
            selected not in options[qid] for qid, selected in body.answers.items()
        ):
            raise HTTPException(422, "Дайте контрольну відповідь на кожне запитання.")
        if {s["id"] for s in scores} != body.expected_scores.keys():
            raise HTTPException(422, "Внесіть очікуваний бал для кожної шкали.")
        expected_conclusions = set(body.expected_conclusions)
        if expected_conclusions - {
            r["id"] for r in definition["scoring"]["conclusions"]
        }:
            raise HTTPException(422, "Перевірте перелік очікуваних висновків.")
        reference = body.reference.strip()
        if not reference:
            raise HTTPException(422, "Вкажіть джерело контрольного прикладу.")
        calculated = calculate(definition["scoring"], body.answers, None)
        comparisons = [
            {
                "id": scale["id"],
                "label": scale["label"],
                "expected": body.expected_scores[scale["id"]],
                "actual": scale["raw"],
                "matches": math.isclose(
                    scale["raw"],
                    body.expected_scores[scale["id"]],
                    rel_tol=0,
                    abs_tol=1e-8,
                ),
            }
            for scale in calculated["scales"]
        ]
        conclusions = calculated.get("conclusions", [])
        matched = (
            all(row["matches"] for row in comparisons)
            and {rule["id"] for rule in conclusions} == expected_conclusions
        )
        evidence = {
            "checksum": version.checksum,
            "reference": reference,
            "matched": matched,
            "scores": comparisons,
            "expected_conclusions": sorted(expected_conclusions),
            "conclusions": conclusions,
            "user_id": str(user.id),
            "at": datetime.datetime.now(datetime.UTC).isoformat(),
        }
        version.authoring = {**version.authoring, "check": evidence}
        self.audit(version, user, "checked" if matched else "check_failed")
        await self.db.commit()
        return evidence

    async def status(self, identifier, request, user):
        version = await self.lock(identifier)
        if not version or not version.authoring:
            raise HTTPException(404, "Ручну редакцію не знайдено")
        if version.checksum != request.expected_checksum:
            raise HTTPException(409, "Редакцію змінено. Оновіть каталог.")
        if version.status == request.status:
            return {"id": version.id, "status": version.status}
        if request.status == "published":
            require_manual_writes()
            validate_manual_methodic(await self.db.get(Methodic, version.methodic_id))
            if not authoring_summary(version)["checked"]:
                raise HTTPException(
                    409, "Спочатку звірте цю редакцію з контрольним прикладом."
                )
            if version.status == "draft":
                definition = compile_draft(version)
                version.content = definition["content"]
                version.scoring = definition["scoring"]
        elif version.status != "published":
            raise HTTPException(409, "Архівувати можна активну редакцію.")
        version.status = request.status
        self.audit(version, user, version.status)
        await self.db.commit()
        return {"id": version.id, "status": version.status}
