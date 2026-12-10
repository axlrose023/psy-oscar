from copy import deepcopy
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.api.modules.testing.interactive.schema import ImportVersion
from app.api.modules.testing.interactive.scoring import calculate


def definition():
    return {
        "methodic_id": str(uuid4()),
        "code": "synthetic-rules",
        "version": "1",
        "title": "Синтетичні правила",
        "source": "Synthetic control examples",
        "content": {
            "instructions": "Оберіть відповідь",
            "questions": [
                {
                    "id": str(i),
                    "text": f"Пункт {i}",
                    "options": [
                        {"value": "yes", "label": "Так"},
                        {"value": "no", "label": "Ні"},
                    ],
                }
                for i in (1, 2)
            ],
        },
        "scoring": {
            "engine": "weighted_sum_v2",
            "scales": [
                {"id": "a", "label": "A", "weights": {"1": {"yes": 2, "no": 0}}},
                {"id": "b", "label": "B", "weights": {"2": {"yes": -1, "no": 0}}},
            ],
            "conclusions": [
                {
                    "id": "zero",
                    "title": "Нуль",
                    "text": "Synthetic zero",
                    "mode": "all",
                    "conditions": [{"scale_id": "a", "min": 0, "max": 0}],
                },
                {
                    "id": "range",
                    "title": "Межі",
                    "text": "Synthetic inclusive bounds",
                    "mode": "all",
                    "conditions": [{"scale_id": "a", "min": 0, "max": 2}],
                },
                {
                    "id": "any",
                    "title": "АБО",
                    "text": "Synthetic any",
                    "mode": "any",
                    "conditions": [
                        {"scale_id": "a", "min": 2},
                        {"scale_id": "b", "max": -1},
                    ],
                },
                {
                    "id": "all",
                    "title": "І",
                    "text": "Synthetic all",
                    "mode": "all",
                    "conditions": [
                        {"scale_id": "a", "min": 2},
                        {"scale_id": "b", "max": -1},
                    ],
                },
            ],
        },
    }


@pytest.mark.parametrize(
    ("answers", "expected"),
    [
        ({"1": "no", "2": "no"}, ["zero", "range"]),
        ({"1": "yes", "2": "no"}, ["range", "any"]),
        ({"1": "yes", "2": "yes"}, ["range", "any", "all"]),
        ({"1": "no", "2": "yes"}, ["zero", "range", "any"]),
    ],
)
def test_inclusive_zero_any_all_rules(answers, expected):
    version = ImportVersion.model_validate(definition())
    result = calculate(version.scoring, answers, None)
    assert [rule["id"] for rule in result["conclusions"]] == expected
    assert result["validity"] == "not_evaluated"
    assert all(scale["t"] is None for scale in result["scales"])
    assert all(set(rule) == {"id", "title", "text"} for rule in result["conclusions"])


@pytest.mark.parametrize(
    "condition",
    [
        {"scale_id": "unknown", "min": 0},
        {"scale_id": "a"},
        {"scale_id": "a", "min": 3, "max": 2},
        {"scale_id": "a", "min": True},
        {"scale_id": "a", "min": float("nan")},
        {"scale_id": "a", "max": float("inf")},
    ],
)
def test_invalid_rule_definitions_rejected(condition):
    payload = definition()
    payload["scoring"]["conclusions"][0]["conditions"] = [condition]
    with pytest.raises(ValidationError):
        ImportVersion.model_validate(payload)


def test_old_engine_does_not_reinterpret_legacy_metadata():
    payload = definition()
    payload["scoring"]["engine"] = "weighted_sum_v1"
    result = calculate(payload["scoring"], {"1": "no", "2": "no"}, None)
    assert "conclusions" not in result
    with pytest.raises(ValidationError):
        ImportVersion.model_validate(payload)
    payload["scoring"]["conclusions"] = []
    assert ImportVersion.model_validate(payload)
    unrecognized = deepcopy(payload)
    unrecognized["scoring"]["aggregation"] = "mean"
    with pytest.raises(ValidationError):
        ImportVersion.model_validate(unrecognized)
