#!/usr/bin/env python3
"""Stop hook for agy-token-guard: optional verify-on-stop ledger guardrail."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from token_guard_config import (
    guardrail_state_path,
    load_config,
    load_json_dict,
    verify_ledger_path,
)


def evaluate_stop(payload: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    if not cfg.get("enabled", True) or not cfg.get("verifyOnStopEnabled", False):
        return {}

    # Never loop when a Stop hook already asked the agent to continue this turn
    if bool(payload.get("continuationActive", False)):
        return {}

    term = str(payload.get("terminationReason") or "")
    if term and term != "NO_TOOL_CALL":
        return {}

    conv_id = str(payload.get("conversationId") or "default")
    cwd = str(payload.get("cwd") or "")

    s_path = guardrail_state_path(payload)
    state = load_json_dict(s_path)
    conv = state.get(conv_id)
    if not isinstance(conv, dict):
        conv = {}

    edited_files = conv.get("editedFiles") or []
    verified = bool(conv.get("verifiedAfterLastEdit", False))
    last_edit_at = float(conv.get("lastEditAt") or 0.0)

    # Also cross-check shared /verify ledger (updated by TUI `/verify` command)
    ledger = load_json_dict(verify_ledger_path())
    cwd_key = str(Path(cwd).expanduser().resolve()) if cwd else "default"
    ledger_entry = ledger.get(cwd_key)
    if isinstance(ledger_entry, dict):
        ledger_pass = float(ledger_entry.get("lastVerifyPassAt") or 0.0)
        if ledger_pass > 0 and ledger_pass >= last_edit_at:
            verified = True
        if not edited_files and not verified:
            l_edited = ledger_entry.get("editedFiles") or []
            l_edit_at = float(ledger_entry.get("lastEditAt") or 0.0)
            if l_edited and l_edit_at > ledger_pass:
                edited_files = l_edited

    if not edited_files or verified:
        return {}

    sample = ", ".join(Path(f).name for f in edited_files[:4])
    extra = f" (+{len(edited_files) - 4} more)" if len(edited_files) > 4 else ""
    return {
        "decision": "continue",
        "reason": (
            f"[agy-token-guard] Verify-on-stop gate: {len(edited_files)} code file(s) edited "
            f"without a subsequent passing verification run ({sample}{extra}). "
            f"Run the project's test/typecheck command before finishing."
        ),
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            payload = {}
        result = evaluate_stop(payload, load_config())
        sys.stdout.write(json.dumps(result))
    except Exception:
        sys.stdout.write("{}")


if __name__ == "__main__":
    main()
