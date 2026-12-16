#!/usr/bin/env python3
"""
Aeolus Guard — SessionStart Hook (Pillar 4).

Fires once when a new Antigravity session starts, before the first model
invocation. Emits a compact one-line operational cue (active project, active
autonomous missions, due reminders) into `additionalContext` without bloating
every subsequent turn. Always exits 0.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from token_guard_config import aeolus_home


def _aeolus_dir() -> Path:
    return aeolus_home()


def _read_json(path: Path):
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def build_session_start_cue(aeolus_dir: Path) -> str:
    parts: list[str] = []

    raw_missions = _read_json(aeolus_dir / "missions.json")
    missions = (
        raw_missions.get("missions")
        if isinstance(raw_missions, dict)
        else raw_missions
    )
    if isinstance(missions, list):
        active = [m for m in missions if isinstance(m, dict) and m.get("status") == "active"]
        waiting = [m for m in missions if isinstance(m, dict) and m.get("status") == "waiting_input"]
        if active or waiting:
            parts.append(f"missions={len(active)} active/{len(waiting)} waiting")

    raw_reminders = _read_json(aeolus_dir / "reminders.json")
    reminders = (
        raw_reminders.get("reminders")
        if isinstance(raw_reminders, dict)
        else raw_reminders
    )
    if isinstance(reminders, list):
        pending = [r for r in reminders if isinstance(r, dict) and r.get("status") == "pending"]
        if pending:
            parts.append(f"reminders={len(pending)} pending")

    projects = _read_json(aeolus_dir / "projects.json")
    if isinstance(projects, dict):
        if isinstance(projects.get("active"), str) and projects["active"]:
            parts.append(f"project={projects['active']}")
        elif isinstance(projects.get("projects"), list) and projects["projects"]:
            valid_projects = [p for p in projects["projects"] if isinstance(p, dict) and isinstance(p.get("name"), str)]
            if valid_projects:
                valid_projects.sort(key=lambda p: str(p.get("lastUsedAt") or ""), reverse=True)
                parts.append(f"project={valid_projects[0]['name']}")

    if not parts:
        return ""
    return f"[aeolus-session] {' · '.join(parts)}"[:360]


def main() -> None:
    try:
        raw = sys.stdin.read()
        _payload = json.loads(raw) if raw.strip() else {}
        cue = build_session_start_cue(_aeolus_dir())
        if cue:
            sys.stdout.write(json.dumps({"additionalContext": cue}))
        else:
            sys.stdout.write("{}")
    except Exception:
        sys.stdout.write("{}")


if __name__ == "__main__":
    main()
