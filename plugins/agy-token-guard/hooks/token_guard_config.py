from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

DEFAULT_CONFIG: dict[str, Any] = {
    "enabled": True,
    "maxUnboundedReadLines": 220,
    "maxExplicitReadSpan": 400,
    "smallFileLineThreshold": 260,
    "smallFileByteThreshold": 16384,
    "softContextPinTokens": 160000,
    "hardContextPinTokens": 240000,
    "coldCacheIdleSeconds": 270,
    "coldCacheCompactMinTokens": 100000,
    "injectModelNudgeOnHardPin": True,
    "skipExtensions": [
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".bmp",
        ".ico",
        ".pdf",
        ".mp4",
        ".mov",
        ".webm",
        ".mp3",
        ".wav",
        ".m4a",
        ".ogg",
    ],
}


def config_path() -> Path:
    override = os.environ.get("AGY_TOKEN_GUARD_CONFIG", "").strip()
    if override:
        return Path(override).expanduser()
    return Path.home() / ".gemini" / "agy-tui" / "token-guard.json"


def load_config() -> dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    path = config_path()
    try:
        if path.is_file():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                cfg.update(raw)
    except Exception:
        pass
    return cfg
