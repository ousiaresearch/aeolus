#!/usr/bin/env python3
"""PreInvocation hook for agy-token-guard: tracks context ceiling & cold-cache compact windows."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from token_guard_config import (
    guardrail_state_path,
    load_config,
    load_json_dict,
    save_json_dict,
)

TAIL_READ_BYTES = 262_144  # 256 KB tail window is plenty for recent PLANNER_RESPONSE steps


def parse_iso_timestamp(ts: str) -> Optional[float]:
    if not ts or not isinstance(ts, str):
        return None
    normalized = ts.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        return None


def read_latest_usage(transcript_path: Path) -> Optional[dict[str, Any]]:
    """Scan backwards from the tail of transcript.jsonl for the latest PLANNER_RESPONSE."""
    if not transcript_path.is_file():
        return None
    try:
        size = transcript_path.stat().st_size
        with transcript_path.open("rb") as fh:
            if size > TAIL_READ_BYTES:
                fh.seek(size - TAIL_READ_BYTES)
                # Drop potentially partial first line
                fh.readline()
            raw_lines = fh.readlines()
    except OSError:
        return None

    for raw in reversed(raw_lines):
        if b"PLANNER_RESPONSE" not in raw:
            continue
        try:
            obj = json.loads(raw.decode("utf-8", errors="ignore"))
        except Exception:
            continue
        if obj.get("type") != "PLANNER_RESPONSE":
            continue
        inp = int(obj.get("input_tokens") or 0)
        cache_read = int(obj.get("cache_read_tokens") or 0)
        total = inp + cache_read
        if total <= 0:
            continue
        return {
            "step_index": int(obj.get("step_index") or 0),
            "input_tokens": inp,
            "cache_read_tokens": cache_read,
            "context_tokens": total,
            "created_at": parse_iso_timestamp(str(obj.get("created_at") or "")),
            "model": str(obj.get("model") or ""),
        }
    return None


def state_file_path(payload: dict[str, Any]) -> Path:
    art_dir = payload.get("artifactDirectoryPath")
    if isinstance(art_dir, str) and art_dir.strip():
        return Path(art_dir).expanduser() / "scratch" / ".token_guard_state.json"
    return Path.home() / ".gemini" / "agy-tui" / ".token_guard_state.json"


def load_state(path: Path) -> dict[str, Any]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def save_state(path: Path, state: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state), encoding="utf-8")
    except Exception:
        pass


def fmt_k(tokens: int) -> str:
    if tokens >= 1_000_000:
        return f"{tokens / 1_000_000:.2f}M"
    return f"{round(tokens / 1000)}k"


def fmt_idle(seconds: float) -> str:
    mins = int(seconds // 60)
    secs = int(seconds % 60)
    if mins >= 60:
        return f"{mins // 60}h {mins % 60}m"
    if mins > 0:
        return f"{mins}m {secs:02d}s"
    return f"{secs}s"


def drain_guardrail_advisories(payload: dict[str, Any]) -> list[str]:
    g_path = guardrail_state_path(payload)
    state = load_json_dict(g_path)
    conv_id = str(payload.get("conversationId") or "default")
    conv = state.get(conv_id)
    if not isinstance(conv, dict):
        return []
    advisories = conv.get("pendingAdvisories")
    if not isinstance(advisories, list) or not advisories:
        return []
    conv["pendingAdvisories"] = []
    state[conv_id] = conv
    save_json_dict(g_path, state)
    return [str(a) for a in advisories if isinstance(a, str) and a.strip()]


def evaluate_invocation(
    payload: dict[str, Any],
    cfg: dict[str, Any],
    *,
    now_ts: Optional[float] = None,
) -> dict[str, Any]:
    if not cfg.get("enabled", True):
        return {}

    inject_steps: list[dict[str, Any]] = []

    # Drain any pending advisories queued by security_guard / post_tool_guard on ANY invocation
    advisories = drain_guardrail_advisories(payload)
    if advisories:
        combined = "\n".join(advisories)
        inject_steps.append(
            {
                "systemMessage": {
                    "systemMessage": combined,
                    "metadata": {
                        "user_markdown": "\n".join(f"> {a}" for a in advisories),
                    },
                }
            }
        )

    # Critical path: only check context ceiling once per user turn (invocationNum == 0)
    if int(payload.get("invocationNum") or 0) != 0:
        if inject_steps:
            return {"injectSteps": inject_steps, "terminationBehavior": ""}
        return {}

    raw_transcript = payload.get("transcriptPath")
    if not isinstance(raw_transcript, str) or not raw_transcript.strip():
        if inject_steps:
            return {"injectSteps": inject_steps, "terminationBehavior": ""}
        return {}

    usage = read_latest_usage(Path(raw_transcript).expanduser())
    if not usage:
        if inject_steps:
            return {"injectSteps": inject_steps, "terminationBehavior": ""}
        return {}

    conv_id = str(payload.get("conversationId") or "default")
    ctx = usage["context_tokens"]
    step_idx = usage["step_index"]
    now = now_ts if now_ts is not None else time.time()
    idle_secs = (now - usage["created_at"]) if usage["created_at"] else 0.0

    soft_pin = int(cfg.get("softContextPinTokens", 160000))
    hard_pin = int(cfg.get("hardContextPinTokens", 240000))
    cold_idle = float(cfg.get("coldCacheIdleSeconds", 270))
    cold_min = int(cfg.get("coldCacheCompactMinTokens", 100000))
    nudge_hard = bool(cfg.get("injectModelNudgeOnHardPin", True))

    s_path = state_file_path(payload)
    state = load_state(s_path)
    conv_state = state.get(conv_id)
    if not isinstance(conv_state, dict):
        conv_state = {}

    # Reset alert state automatically after a /compact drops context below threshold
    floor = min(soft_pin, cold_min)
    if ctx < floor:
        if conv_state:
            state.pop(conv_id, None)
            save_state(s_path, state)
        if inject_steps:
            return {"injectSteps": inject_steps, "terminationBehavior": ""}
        return {}

    is_cold = idle_secs >= cold_idle and ctx >= cold_min
    user_md = ""
    model_msg = ""
    changed = False

    if ctx >= hard_pin and conv_state.get("level") != "hard":
        conv_state["level"] = "hard"
        conv_state["last_cold_step"] = step_idx
        changed = True
        cold_note = f" · cache cold ({fmt_idle(idle_secs)} idle)" if is_cold else ""
        user_md = (
            f"> **Token Guard** · Context at **{fmt_k(ctx)}** (hard pin: {fmt_k(hard_pin)}){cold_note}. "
            f"Run `/compact` now to drop stale tool outputs and avoid heavy re-prefills."
        )
        if nudge_hard:
            model_msg = (
                f"[agy-token-guard] Active context is {fmt_k(ctx)} tokens. "
                f"Keep tool outputs concise, delegate multi-file searches to the research subagent, "
                f"and suggest /compact at the end of this step."
            )
    elif is_cold and conv_state.get("last_cold_step") != step_idx:
        conv_state["last_cold_step"] = step_idx
        changed = True
        user_md = (
            f"> **Token Guard** · Prompt cache is **cold** ({fmt_idle(idle_secs)} idle) at **{fmt_k(ctx)}** ctx. "
            f"Zero-waste window to run `/compact` before paying a full cold re-prefill."
        )
    elif ctx >= soft_pin and conv_state.get("level") not in ("soft", "hard"):
        conv_state["level"] = "soft"
        changed = True
        user_md = (
            f"> **Token Guard** · Context reached **{fmt_k(ctx)}** (soft pin: {fmt_k(soft_pin)}). "
            f"Consider `/compact` at your next milestone."
        )

    if changed and user_md:
        state[conv_id] = conv_state
        save_state(s_path, state)
        inject_steps.append(
            {
                "systemMessage": {
                    "systemMessage": model_msg,
                    "metadata": {
                        "user_markdown": user_md,
                    },
                }
            }
        )

    if not inject_steps:
        return {}

    return {
        "injectSteps": inject_steps,
        "terminationBehavior": "",
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            payload = {}
        result = evaluate_invocation(payload, load_config())
        sys.stdout.write(json.dumps(result))
    except Exception:
        # Fail open so invocation is never blocked
        sys.stdout.write("{}")


if __name__ == "__main__":
    main()
