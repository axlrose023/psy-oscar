"""Enable/disable each of the four UI improvements without touching server or data.

Examples: python3 scripts/ui_improvements.py disable 3
          python3 scripts/ui_improvements.py enable all
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

POINTS = {"1": "components", "2": "tables", "3": "calendar", "4": "charts"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", nargs="?", choices=["status", "enable", "disable"], default="status")
    parser.add_argument("point", nargs="?", choices=[*POINTS, *POINTS.values(), "all"], default="all")
    parser.add_argument("--project", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    path = args.project / "web/src/config/ui-improvements.json"
    if not path.exists():
        raise SystemExit("UI improvements config is absent; this may be the previous UI after a full restore.")
    values = json.loads(path.read_text(encoding="utf-8"))
    if args.action != "status":
        selected = list(POINTS.values()) if args.point == "all" else [POINTS.get(args.point, args.point)]
        for point in selected:
            values[point] = args.action == "enable"
        path.write_text(json.dumps(values, indent=2) + "\n", encoding="utf-8")
    for number, name in POINTS.items():
        print(f"{number}. {name}: {'enabled' if values[name] else 'previous UI'}")
    if args.action != "status":
        print("Vite applies the config automatically. For a production bundle, rebuild the frontend.")


if __name__ == "__main__":
    main()
