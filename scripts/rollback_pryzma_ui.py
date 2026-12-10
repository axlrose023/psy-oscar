"""Restore the pre-redesign UI without changing clinical data or compatible APIs.

Preview: python3 scripts/rollback_pryzma_ui.py
Restore: python3 scripts/rollback_pryzma_ui.py --apply
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import subprocess
import tarfile
import uuid
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Restore the saved UI")
    parser.add_argument(
        "--skip-install", action="store_true", help="Restore source only, skip npm ci"
    )
    parser.add_argument("--project", type=Path, default=root)
    parser.add_argument(
        "--snapshot",
        type=Path,
        default=root.parent / ".psy-oscar-backups" / "2026-11-16-pryzma-ui",
    )
    args = parser.parse_args()
    project = args.project.resolve()
    snapshot = args.snapshot.resolve()
    archive = snapshot / "before.tar.gz"
    manifest = json.loads((snapshot / "changes-ui.json").read_text(encoding="utf-8"))
    paths = manifest["paths"]
    if not (project / "web/package.json").exists():
        raise SystemExit("Project web/package.json was not found")
    for rel in paths:
        if not rel.startswith("web/") or ".." in Path(rel).parts:
            raise SystemExit(f"Invalid snapshot path: {rel}")
        if not (project / rel).resolve().is_relative_to(project):
            raise SystemExit(f"Path points outside the project: {rel}")
    print(f"UI snapshot: {snapshot}")
    print(f"Files to restore/remove: {len(paths)}")
    print("Database, answers, results and compatible server extensions remain intact.")
    if not args.apply:
        for rel in paths:
            print(rel)
        print("Add --apply to restore. The current UI will be archived first.")
        return
    stamp = (
        datetime.datetime.now().strftime("%Y%m%dT%H%M%S") + "-" + uuid.uuid4().hex[:8]
    )
    safety = snapshot / f"before-rollback-{stamp}.tar.gz"
    with tarfile.open(safety, "w:gz") as tf:
        for rel in paths:
            path = project / rel
            if path.is_file():
                tf.add(path, arcname=rel, recursive=False)
    os.chmod(safety, 0o600)
    with tarfile.open(archive, "r:gz") as tf:
        members = {item.name: item for item in tf.getmembers() if item.isfile()}
        for rel in paths:
            destination = project / rel
            if rel in members:
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(tf.extractfile(members[rel]).read())
                destination.chmod(members[rel].mode & 0o777)
            else:
                destination.unlink(missing_ok=True)
    print(f"Current UI backup: {safety}")
    if not args.skip_install:
        subprocess.run(["npm", "ci"], cwd=project / "web", check=True)
        subprocess.run(
            ["npm", "run", "build"], cwd=project / "web", check=True
        )
    print("Previous UI restored. Restart the frontend if it was running during npm ci.")


if __name__ == "__main__":
    main()
