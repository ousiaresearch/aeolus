#!/usr/bin/env python3
"""
Aeolus Guard — PostInvocation Hook (Pillar 4).

Fires immediately after each model invocation completes. Appends a compact,
secret-free telemetry line (timestamp, conversationId, modelName) to
`invocation-telemetry.jsonl` (0o600, auto-trimmed to 500 entries) so Aeolus
can track live invocation cadence without prompt overhead. Always exits 0.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

MAX_LINES = 500


def _aeolus_dir() -> Path:
    env_home = os.environ.get("AEOLUS_HOME", "").strip()
    if env_home:
        return Path(env_home).expanduser()
    profile = os.environ.get("AEOLUS_PROFILE", "").strip()
    base = Path.home() / ".gemini" / "aeolus"
    if profile:
        return base / "profiles" / profile
    return base


def record_invocation(payload: dict, aeolus_dir: Path) -> None:
    aeolus_dir.mkdir(parents=True, exist_ok=True)
    log_path = aeolus_dir / "invocation-telemetry.jsonl"
    entry = {
        "ts": int(time.time() * 1000),
        "event": str(payload.get("hookEventName") or "PostInvocation"),
        "conversationId": str(payload.get("conversationId") or "")[:64],
        "modelName": str(payload.get("modelName") or "")[:80],
    }
    line = json.dumps(entry, separators=(",", ":"))
    lines: list[str] = []
    if log_path.is_file():
        try:
            lines = [ln for ln in log_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        except Exception:
            lines = []
    lines.append(line)
    if len(lines) > MAX_LINES:
        lines = lines[-MAX_LINES:]
    log_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    try:
        os.chmod(log_path, 0o600)
    except OSError:
        pass


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if isinstance(payload, dict):
            record_invocation(payload, _aeolus_dir())
    except Exception:
        pass
    sys.stdout.write("{}")


if __name__ == "__main__":
    main()
