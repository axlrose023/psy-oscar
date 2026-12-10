"""Toggle the clinician workspace or restore its exact starting UI, keeping data.

python3 scripts/clinical_workflow.py disable
python3 scripts/clinical_workflow.py enable
python3 scripts/clinical_workflow.py restore             # preview only
python3 scripts/clinical_workflow.py restore --apply     # source UI rollback
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        nargs="?",
        choices=["status", "enable", "disable", "restore"],
        default="status",
    )
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--project", type=Path, default=root)
    parser.add_argument("--skip-install", action="store_true")
    args = parser.parse_args()
    if args.action == "restore":
        command = [
            sys.executable,
            str(root / "scripts/rollback_pryzma_ui.py"),
            "--project",
            str(args.project),
            "--snapshot",
            str(root.parent / ".psy-oscar-backups/2026-11-16-clinician-workflow"),
        ]
        if args.apply:
            command.append("--apply")
        if args.skip_install:
            command.append("--skip-install")
        subprocess.run(command, check=True)
        return
    path = args.project / "web/src/config/clinical-workflow.json"
    if not path.exists():
        raise SystemExit(
            "Workspace is absent after source restoration. Reapply the saved implementation to enable it."
        )
    values = json.loads(path.read_text())
    if args.action != "status":
        values["enabled"] = args.action == "enable"
        path.write_text(json.dumps(values, indent=2) + "\n")
    print(
        "Clinician workspace: " + ("available" if values["enabled"] else "previous UI")
    )
    print(
        "Database, assessments, answers and attendance are preserved. The profile preference can also disable the workspace in this browser."
    )


if __name__ == "__main__":
    main()
