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
import os
import sys
from pathlib import Path


def _aeolus_dir() -> Path:
    env_home = os.environ.get("AEOLUS_HOME", "").strip()
    if env_home:
        return Path(env_home).expanduser()
    profile = os.environ.get("AEOLUS_PROFILE", "").strip()
    base = Path.home() / ".gemini" / "aeolus"
    if profile:
        return base / "profiles" / profile
    return base


def _read_json(path: Path):
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def build_session_start_cue(aeolus_dir: Path) -> str:
    parts: list[str] = []

    missions = _read_json(aeolus_dir / "missions.json")
    if isinstance(missions, list):
        active = [m for m in missions if isinstance(m, dict) and m.get("status") == "active"]
        waiting = [m for m in missions if isinstance(m, dict) and m.get("status") == "waiting_input"]
        if active or waiting:
            parts.append(f"missions={len(active)} active/{len(waiting)} waiting")

    reminders = _read_json(aeolus_dir / "reminders.json")
    if isinstance(reminders, list):
        pending = [r for r in reminders if isinstance(r, dict) and r.get("status") == "pending"]
        if pending:
            parts.append(f"reminders={len(pending)} pending")

    projects = _read_json(aeolus_dir / "projects.json")
    if isinstance(projects, dict) and isinstance(projects.get("active"), str) and projects["active"]:
        parts.append(f"project={projects['active']}")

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
