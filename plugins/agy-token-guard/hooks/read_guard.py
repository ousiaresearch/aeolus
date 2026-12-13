#!/usr/bin/env python3
"""PreToolUse hook for agy-token-guard: prevents unbounded giant read_file dumps."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from token_guard_config import load_config


def count_lines_fast(path: Path) -> int:
    count = 0
    last_byte = b""
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            count += chunk.count(b"\n")
            last_byte = chunk[-1:]
    if last_byte and last_byte != b"\n":
        count += 1
    return count


def format_kb(num_bytes: int) -> str:
    if num_bytes < 1024:
        return f"{num_bytes} B"
    return f"{num_bytes / 1024:.1f} KB"


def evaluate_read(payload: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    if not cfg.get("enabled", True):
        return {}

    tool_call = payload.get("toolCall") or {}
    args = tool_call.get("args") or {}
    if not isinstance(args, dict):
        return {}

    # Do not interfere with explicit byte-offset continuation reads
    if args.get("ByteOffset") is not None:
        return {}

    raw_path = args.get("Path") or args.get("AbsolutePath")
    if not isinstance(raw_path, str) or not raw_path.strip():
        return {}

    path = Path(raw_path).expanduser()
    if not path.is_file():
        return {}

    skip_exts = {str(e).lower() for e in cfg.get("skipExtensions", [])}
    if path.suffix.lower() in skip_exts:
        return {}

    try:
        size_bytes = path.stat().st_size
    except OSError:
        return {}

    small_bytes = int(cfg.get("smallFileByteThreshold", 16384))
    small_lines = int(cfg.get("smallFileLineThreshold", 260))

    try:
        total_lines = count_lines_fast(path)
    except OSError:
        return {}

    # Small files always pass untouched
    if total_lines <= small_lines and size_bytes <= small_bytes:
        return {}

    # Single-line or ultra-low-line minified blobs cannot be meaningfully line-sliced
    max_unbounded = max(20, int(cfg.get("maxUnboundedReadLines", 220)))
    max_explicit = max(max_unbounded, int(cfg.get("maxExplicitReadSpan", 400)))

    if total_lines <= max_unbounded:
        return {}

    start_raw = args.get("StartLine")
    end_raw = args.get("EndLine")
    try:
        start = max(1, int(start_raw)) if start_raw is not None else 1
    except (TypeError, ValueError):
        start = 1

    if end_raw is None:
        remaining = total_lines - start + 1
        if remaining <= max_unbounded:
            return {}
        capped_end = min(total_lines, start + max_unbounded - 1)
        overwrite: dict[str, Any] = {"EndLine": capped_end}
        if start_raw is None:
            overwrite["StartLine"] = 1
        return {
            "decision": "allow",
            "overwrite": overwrite,
            "reason": (
                f"agy-token-guard: capped unbounded read on {path.name} "
                f"({total_lines} lines, {format_kb(size_bytes)}) to lines {start}-{capped_end}. "
                f"Read additional slices or grep for symbols if needed."
            ),
        }

    try:
        end = int(end_raw)
    except (TypeError, ValueError):
        return {}

    span = end - start + 1
    if span <= max_explicit:
        return {}

    capped_end = min(total_lines, start + max_explicit - 1)
    return {
        "decision": "allow",
        "overwrite": {"EndLine": capped_end},
        "reason": (
            f"agy-token-guard: capped oversized read span ({span} lines) on {path.name} "
            f"({total_lines} lines, {format_kb(size_bytes)}) to lines {start}-{capped_end}."
        ),
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            payload = {}
        result = evaluate_read(payload, load_config())
        sys.stdout.write(json.dumps(result))
    except Exception:
        # Always fail open so hooks never break tool calls
        sys.stdout.write("{}")


if __name__ == "__main__":
    main()
