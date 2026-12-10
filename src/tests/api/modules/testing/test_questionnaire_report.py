from copy import deepcopy

import pytest

from app.api.modules.testing.interactive.report import build_report


@pytest.mark.parametrize(
    ("l_t", "f_t", "expected"),
    [
        (70, 80, ["not_exceeded", "not_exceeded"]),
        (71, 80, ["exceeded", "not_exceeded"]),
        (70, 81, ["not_exceeded", "exceeded"]),
        (71, 81, ["exceeded", "exceeded"]),
        (None, None, ["unavailable", "unavailable"]),
    ],
)
def test_source_thresholds_and_incomplete_profile(l_t, f_t, expected):
    calculation = {
        "engine": "mbdo_source_v1",
        "validity": "indeterminate",
        "scales": [
            {"id": code, "label": code, "t": t}
            for code, t in [
                ("L", l_t),
                ("F", f_t),
                ("K", 100),
                ("1", 70),
                ("2", 71),
                ("5", None),
                ("0", 95),
            ]
        ],
    }
    original = deepcopy(calculation)
    report = build_report(calculation)
    assert [s["status"] for s in report["validity_checks"][:2]] == expected
    # No invented numeric K cutoff, even at 100 T; 70 exactly is not a peak.
    assert report["validity_checks"][2] == {
        "id": "K",
        "label": "K · Корекція",
        "t": 100,
        "threshold": None,
        "status": "unspecified",
    }
    assert [s["id"] for s in report["peaks"]] == ["2"]
    assert report["graph_scale_ids"] == ["L", "F", "K", *map(str, range(1, 10))]
    assert report["scales"][-1]["id"] == "0"
    assert "5" in report["missing_t"]
    assert report["scales"][3]["correction_rule"] == "+0,5K за таблицею поправок"
    assert calculation == original


def test_generic_methodic_does_not_inherit_mbdo_rules():
    report = build_report(
        {
            "engine": "weighted_sum_v1",
            "scales": [{"id": "L", "label": "Інша шкала", "raw": 150, "t": None}],
        }
    )
    assert report == {
        "kind": "raw_scores",
        "scales": [
            {
                "id": "L",
                "label": "Інша шкала",
                "raw": 150,
                "t": None,
                "correction_rule": None,
            }
        ],
    }
    assert build_report(None) is None
