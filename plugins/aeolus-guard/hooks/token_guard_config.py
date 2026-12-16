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
    "injectModelNudgeOnHardPin": False,
    # Phase 2+ Unified Guardrails
    "securityGuardEnabled": True,
    "securityGuardAction": "ask",  # "ask" | "deny" | "warn"
    "credentialPathGuardEnabled": True,
    "postToolGuardEnabled": True,
    "loopDetectorEnabled": True,
    "loopRepeatThreshold": 3,
    "duplicateStubEnabled": True,
    "duplicateStubMinChars": 512,
    "toolOutputClipEnabled": True,
    "maxToolOutputChars": 16000,
    "toolOutputArchiveMaxDays": 7,
    "tagInjectionScanEnabled": True,
    "subdirAgentsHintsEnabled": True,
    "lspCheckEnabled": False,
    "lspCheckTimeoutMs": 80,
    "autoFormatEnabled": False,
    "verifyOnStopEnabled": False,
    "denyRules": [],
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


def aeolus_home() -> Path:
    override = os.environ.get("AEOLUS_HOME", "").strip()
    if override:
        return Path(override).expanduser()
    profile = os.environ.get("AEOLUS_PROFILE", "").strip()
    if profile and profile.lower() != "default" and "/" not in profile and ".." not in profile:
        return Path.home() / ".gemini" / "aeolus" / "profiles" / profile
    return Path.home() / ".gemini" / "aeolus"


def config_path() -> Path:
    override = os.environ.get("AEOLUS_GUARD_CONFIG", "").strip()
    if override:
        return Path(override).expanduser()
    return aeolus_home() / "token-guard.json"


def verify_ledger_path() -> Path:
    override = os.environ.get("AEOLUS_VERIFY_LEDGER_PATH", "").strip()
    if override:
        return Path(override).expanduser()
    return aeolus_home() / "verify-ledger.json"


def guardrail_state_path(payload: dict[str, Any]) -> Path:
    art_dir = payload.get("artifactDirectoryPath")
    if isinstance(art_dir, str) and art_dir.strip():
        return Path(art_dir).expanduser() / "scratch" / ".guardrail_state.json"
    return aeolus_home() / ".guardrail_state.json"


def load_json_dict(path: Path) -> dict[str, Any]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def save_json_dict(path: Path, data: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}")
        tmp.write_text(json.dumps(data), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def load_config() -> dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    path = config_path()
    raw = load_json_dict(path)
    if raw:
        cfg.update(raw)
    return cfg
