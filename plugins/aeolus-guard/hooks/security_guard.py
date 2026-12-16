#!/usr/bin/env python3
"""PreToolUse security guardrail hook for aeolus-guard.

Enforces:
1. Credential-path guard (blocks reading/writing sensitive credential stores).
2. 25 zero-token static code-security rules on code writes/edits and shell commands.
"""

from __future__ import annotations

import fnmatch
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Optional, Tuple

from token_guard_config import (
    guardrail_state_path,
    load_config,
    load_json_dict,
    save_json_dict,
)

# Protected credential path patterns (normalized forward-slash paths)
CREDENTIAL_PATH_PATTERNS: Tuple[Tuple[str, re.Pattern[str]], ...] = (
    ("hermes-env", re.compile(r"(^|/)\.hermes/\.env(\.|$)", re.IGNORECASE)),
    ("auth-json", re.compile(r"(^|/)(\.hermes|\.claude|\.codex|\.gemini|\.config/[^/]+)/.*auth\.json$", re.IGNORECASE)),
    ("credentials-dir", re.compile(r"(^|/)(\.aws/credentials|credentials/[^/]+|google_credentials\.json|application_default_credentials\.json)$", re.IGNORECASE)),
    ("ssh-private-key", re.compile(r"(^|/)\.ssh/id_(rsa|ed25519|ecdsa|dsa)$", re.IGNORECASE)),
    ("netrc", re.compile(r"(^|/)\.netrc$", re.IGNORECASE)),
    ("gnupg-private", re.compile(r"(^|/)\.gnupg/private-keys", re.IGNORECASE)),
    ("etc-shadow", re.compile(r"^/etc/shadow$")),
    ("aeolus-remote-secret", re.compile(r"(^|/)\.gemini/(?:aeolus|agy-tui)/(?:profiles/[^/]+/)?(?:telegram\.token|discord\.token|remote\.json|tool-secrets\.json|webhooks\.json)$", re.IGNORECASE)),
    ("aeolus-pairing-store", re.compile(r"(^|/)\.gemini/(?:aeolus|agy-tui)/(?:profiles/[^/]+/)?pairing/", re.IGNORECASE)),
    ("mcp-secret-config", re.compile(r"(^|/)\.gemini/(?:config|antigravity)/mcp_config\.json$", re.IGNORECASE)),
)

# Invisible / bidirectional Unicode controls (Trojan-Source command spoofing)
BIDI_OR_INVISIBLE_RE = re.compile(r"[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u2060\uFEFF\U000E0000-\U000E007F]")

# Outbound curl/wget uploading secret env vars or credential files in request body
SECRET_EXFIL_BODY_RE = re.compile(
    r"\b(?:curl|wget)\b[^\n]*(?:(?:-d|--data(?:-[a-z]+)?|-F|--form|-T|--upload-file|--post-file)\s*=?\s*[^\s]*?(?:\$\{?[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*\}?|@(?:~/|/[^\s]*)?(?:\.env(?:\.|\s|['\"]|$)|\.ssh/id_|telegram\.token|discord\.token|remote\.json|tool-secrets\.json|webhooks\.json|mcp_config\.json)))",
    re.IGNORECASE,
)

# Non-overridable supervised-daemon self-kill guard (when AEOLUS_SUPERVISED_DAEMON=1)
SUPERVISED_DAEMON_PATTERNS: Tuple[Tuple[str, re.Pattern[str]], ...] = (
    ("daemon-pkill", re.compile(r"\b(?:pkill|killall)\b[^\n]*(?:\baeolus\b|\bbun\b|\bagy-tui\b)", re.IGNORECASE)),
    ("daemon-launchctl", re.compile(r"\blaunchctl\s+(?:bootout|unload|remove|kill|kickstart|bootstrap|submit)\b[^\n]*(?:com\.aeolus|com\.agy-tui)", re.IGNORECASE)),
    ("daemon-systemctl", re.compile(r"\bsystemctl\b[^\n]*\b(?:stop|restart|disable|mask)\b[^\n]*aeolus", re.IGNORECASE)),
)

# 25 zero-token static security rules: (rule_id, name, scope, regex, description)
# scope: "code" (file writes/edits), "shell" (run_command), "both"
SECURITY_RULES: Tuple[Tuple[str, str, str, re.Pattern[str], str], ...] = (
    (
        "SEC-01",
        "dynamic-eval",
        "code",
        re.compile(r"(?<!\w)(?:eval\s*\(|new\s+Function\s*\()"),
        "Dynamic eval()/new Function() execution sink",
    ),
    (
        "SEC-02",
        "python-exec",
        "code",
        re.compile(r"(?<!\w)exec\s*\("),
        "Python exec() dynamic code execution",
    ),
    (
        "SEC-03",
        "pickle-deserialization",
        "code",
        re.compile(r"\b(?:c?pickle|dill|cloudpickle)\.loads?\s*\("),
        "Unsafe pickle deserialization (arbitrary code execution)",
    ),
    (
        "SEC-04",
        "unsafe-yaml-load",
        "code",
        re.compile(r"\byaml\.load\s*\((?![^)]*Loader\s*=\s*(?:yaml\.)?(?:SafeLoader|BaseLoader|CSafeLoader))"),
        "yaml.load() without SafeLoader",
    ),
    (
        "SEC-05",
        "subprocess-shell-true",
        "code",
        re.compile(r"\b(?:subprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True|os\.system\s*\()"),
        "Shell-interpreted subprocess (shell=True / os.system)",
    ),
    (
        "SEC-06",
        "dom-xss-sink",
        "code",
        re.compile(r"\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()"),
        "DOM XSS HTML injection sink",
    ),
    (
        "SEC-07",
        "tls-verify-disabled",
        "both",
        re.compile(r"(?:verify\s*=\s*False|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['\"]?0|InsecureSkipVerify\s*:\s*true)"),
        "TLS certificate verification disabled",
    ),
    (
        "SEC-08",
        "weak-cipher-ecb",
        "code",
        re.compile(r"(?:AES\.MODE_ECB|aes-(?:128|192|256)-ecb|\bDES\.new\s*\(|\bARC4\.new\s*\(|createCipheriv\s*\(\s*['\"]rc4)"),
        "Weak cryptographic cipher or ECB mode",
    ),
    (
        "SEC-09",
        "weak-hash-security",
        "code",
        re.compile(r"(?:hashlib\.(?:md5|sha1)|createHash\s*\(\s*['\"](?:md5|sha1)['\"]\s*\))[^\n]{0,80}(?:pass|pwd|secret|token|auth)", re.IGNORECASE),
        "MD5/SHA-1 used in password/token/auth context",
    ),
    (
        "SEC-10",
        "xxe-xml-parser",
        "code",
        re.compile(r"(?:resolve_entities\s*=\s*True|xml\.etree\.ElementTree\.parse\s*\(|xml\.dom\.minidom\.parse(?:String)?\s*\()"),
        "XML parser vulnerable to XXE (use defusedxml or disable entities)",
    ),
    (
        "SEC-11",
        "github-actions-injection",
        "code",
        re.compile(r"\$\{\{\s*github\.event\.(?:issue|pull_request|comment|discussion|review|head_commit)\.(?:title|body|message|head\.ref)"),
        "Untrusted GitHub Actions event expression in workflow",
    ),
    (
        "SEC-12",
        "sql-string-interpolation",
        "code",
        re.compile(r"(?:f['\"]|`)\s*(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^'\"`]*\{[^}]+\}", re.IGNORECASE),
        "SQL query constructed with string interpolation",
    ),
    (
        "SEC-13",
        "command-injection-exec",
        "code",
        re.compile(r"\bexec(?:Sync)?\s*\(\s*`[^`]*\$\{"),
        "Node child_process exec/execSync with template interpolation",
    ),
    (
        "SEC-14",
        "hardcoded-private-key",
        "both",
        re.compile(r"-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+)?PRIVATE\s+KEY-----"),
        "Hardcoded private key material",
    ),
    (
        "SEC-15",
        "hardcoded-cloud-secret",
        "both",
        re.compile(r"\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk_live_[A-Za-z0-9]{16,}|sk-ant-[A-Za-z0-9\-_]{16,}|sk-proj-[A-Za-z0-9\-_]{16,}|AIza[0-9A-Za-z\-_]{35})\b"),
        "Hardcoded cloud/API secret token",
    ),
    (
        "SEC-16",
        "jwt-none-alg",
        "code",
        re.compile(r"(?:algorithms?\s*[:=]\s*\[?\s*['\"]none['\"]|verify_signature['\"]?\s*[:=]\s*False)", re.IGNORECASE),
        "JWT verification disabled or 'none' algorithm permitted",
    ),
    (
        "SEC-17",
        "cors-wildcard-credentials",
        "code",
        re.compile(r"(?:Access-Control-Allow-Origin['\"]?\s*[:=]\s*['\"]\*['\"][\s\S]{0,160}Access-Control-Allow-Credentials['\"]?\s*[:=]\s*['\"]?true|origin\s*:\s*['\"]\*['\"][\s\S]{0,120}credentials\s*:\s*true)", re.IGNORECASE),
        "CORS wildcard origin combined with credentials",
    ),
    (
        "SEC-18",
        "path-traversal-sink",
        "code",
        re.compile(r"\b(?:sendFile|readFile(?:Sync)?|open)\s*\([^)]*(?:req\.(?:params|query|body)|request\.(?:args|form))"),
        "Unvalidated user request input flowing into file path sink",
    ),
    (
        "SEC-19",
        "insecure-temp-file",
        "code",
        re.compile(r"\btempfile\.mktemp\s*\("),
        "Insecure tempfile.mktemp() race condition",
    ),
    (
        "SEC-20",
        "world-writable-chmod",
        "both",
        re.compile(r"(?:\bchmod\s+(?:-R\s+)?0?777\b|\b0o777\b)"),
        "World-writable 777 permissions",
    ),
    (
        "SEC-21",
        "curl-pipe-shell",
        "both",
        re.compile(r"\b(?:curl|wget)\b[^\n|]{1,200}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b"),
        "Piping remote download directly to shell",
    ),
    (
        "SEC-22",
        "destructive-rm-rf",
        "shell",
        re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:/(?:\s|$|\*)|~(?:/|\s|$)|\$HOME(?:/|\s|$))"),
        "Destructive rm -rf targeting root or home directory",
    ),
    (
        "SEC-23",
        "prototype-pollution",
        "code",
        re.compile(r"(?:\[[^\]]*\]\s*=\s*[^\n]*__proto__|__proto__\s*\]\s*=|constructor\s*\[\s*['\"]prototype['\"]\s*\])"),
        "Potential JavaScript prototype pollution sink",
    ),
    (
        "SEC-24",
        "unsafe-marshal-shelve",
        "code",
        re.compile(r"\b(?:marshal\.loads?\s*\(|shelve\.open\s*\(|jsonpickle\.decode\s*\()"),
        "Unsafe Python marshal/shelve/jsonpickle deserialization",
    ),
    (
        "SEC-25",
        "ssrf-metadata-endpoint",
        "both",
        re.compile(r"(?:169\.254\.169\.254|metadata\.google\.internal)"),
        "Cloud instance metadata endpoint access (SSRF risk)",
    ),
)

assert len(SECURITY_RULES) == 25, f"Expected 25 security rules, got {len(SECURITY_RULES)}"

CODE_ONLY_SKIP_EXTENSIONS = {".md", ".markdown", ".txt", ".rst", ".csv"}
FILE_WRITE_TOOLS = {
    "write_file",
    "edit_file",
    "replace_file_content",
    "multi_replace_file_content",
}
FILE_READ_TOOLS = {"read_file", "view_file"}
SHELL_TOOLS = {"run_command", "bash", "shell"}


def _normalize_path(raw: str) -> str:
    expanded = os.path.expanduser(raw.strip())
    return expanded.replace("\\", "/")


def _extract_paths(args: dict[str, Any]) -> list[str]:
    paths: list[str] = []
    for key in ("Path", "path", "TargetFile", "AbsolutePath", "file_path", "DirectoryPath"):
        val = args.get(key)
        if isinstance(val, str) and val.strip():
            paths.append(val.strip())
    return paths


def _extract_written_content(args: dict[str, Any]) -> str:
    parts: list[str] = []
    for key in ("Content", "CodeContent", "Replacement", "ReplacementContent", "content"):
        val = args.get(key)
        if isinstance(val, str) and val:
            parts.append(val)
    for list_key in ("Edits", "ReplacementChunks"):
        items = args.get(list_key)
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict):
                    for sub_key in ("Replacement", "ReplacementContent"):
                        sub_val = item.get(sub_key)
                        if isinstance(sub_val, str) and sub_val:
                            parts.append(sub_val)
    return "\n".join(parts)


def check_credential_path(path_or_cmd: str) -> Optional[str]:
    norm = _normalize_path(path_or_cmd)
    for label, pat in CREDENTIAL_PATH_PATTERNS:
        if pat.search(norm):
            return label
    return None


def _normalize_shell_cmd(cmd: str) -> str:
    s = re.sub(r'""|\'\'', "", cmd)
    s = re.sub(r'(^|\s)(["\'])([A-Za-z0-9._/@:+-]+)\2(?=\s|$)', r"\1\3", s)
    return re.sub(r"\s+", " ", s).strip()


def match_deny_rules(cmd: str, deny_rules: list[str]) -> Optional[str]:
    if not cmd or not deny_rules:
        return None
    raw_collapsed = re.sub(r"\s+", " ", cmd).strip()
    normalized = _normalize_shell_cmd(cmd)
    variants: set[str] = set()
    for base in (raw_collapsed, normalized):
        if base:
            variants.add(base.lower())
        for seg in re.split(r"\s*(?:&&|\|\||;|\|)\s*", base):
            cleaned = re.sub(r"^(?:sudo|env|nohup|command|exec|time)\s+", "", seg.strip(), flags=re.IGNORECASE).strip()
            if cleaned:
                variants.add(cleaned.lower())
    for rule in deny_rules:
        pat = str(rule or "").strip().lower()
        if not pat:
            continue
        for cand in variants:
            if fnmatch.fnmatchcase(cand, pat):
                return str(rule).strip()
    return None


def scan_credential_command(cmd: str) -> Optional[str]:
    # Check path-like tokens inside shell command (including quote-normalized form)
    for variant in (cmd, _normalize_shell_cmd(cmd)):
        tokens = re.findall(r"[^\s'\"`|;&<>]+", variant)
        for tok in tokens:
            hit = check_credential_path(tok)
            if hit:
                return f"{hit} ({tok})"
    return None


def scan_security_rules(
    text: str,
    *,
    is_shell: bool = False,
    file_ext: str = "",
) -> list[Tuple[str, str, str]]:
    if not text:
        return []
    skip_code_only = (not is_shell) and (file_ext.lower() in CODE_ONLY_SKIP_EXTENSIONS)
    hits: list[Tuple[str, str, str]] = []
    for rule_id, name, scope, pat, desc in SECURITY_RULES:
        if is_shell and scope == "code":
            continue
        if (not is_shell) and scope == "shell":
            continue
        if skip_code_only and rule_id not in ("SEC-14", "SEC-15", "SEC-25"):
            continue
        if pat.search(text):
            hits.append((rule_id, name, desc))
    return hits


def _queue_advisory(payload: dict[str, Any], message: str) -> None:
    s_path = guardrail_state_path(payload)
    state = load_json_dict(s_path)
    conv_id = str(payload.get("conversationId") or "default")
    conv = state.get(conv_id)
    if not isinstance(conv, dict):
        conv = {}
    advisories = conv.get("pendingAdvisories")
    if not isinstance(advisories, list):
        advisories = []
    advisories.append(message)
    conv["pendingAdvisories"] = advisories[-12:]
    state[conv_id] = conv
    save_json_dict(s_path, state)


def evaluate_security(payload: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    if not cfg.get("enabled", True):
        return {}

    tool_call = payload.get("toolCall")
    if not isinstance(tool_call, dict):
        return {}
    name = str(tool_call.get("name") or "")
    args = tool_call.get("args")
    if not isinstance(args, dict):
        return {}

    # 1. Credential-path guard (always denies when matched & enabled)
    if cfg.get("credentialPathGuardEnabled", True):
        for p in _extract_paths(args):
            hit = check_credential_path(p)
            if hit:
                return {
                    "decision": "deny",
                    "reason": f"[aeolus-security-guard] Blocked access to protected credential path ({hit}): {p}",
                }
        if name in SHELL_TOOLS:
            cmd = str(args.get("CommandLine") or args.get("command") or "")
            cmd_hit = scan_credential_command(cmd)
            if cmd_hit:
                return {
                    "decision": "deny",
                    "reason": f"[aeolus-security-guard] Blocked shell command referencing protected credential path: {cmd_hit}",
                }

    # 1b. Always-on shell hard-deny checks (Trojan-Source bidi Unicode, secret exfil uploads,
    #     supervised daemon self-kill guard, and user-defined denyRules globs).
    if name in SHELL_TOOLS:
        cmd = str(args.get("CommandLine") or args.get("command") or "")
        if BIDI_OR_INVISIBLE_RE.search(cmd):
            return {
                "decision": "deny",
                "reason": "[aeolus-security-guard] Blocked shell command containing invisible or bidirectional Unicode control characters",
            }
        if SECRET_EXFIL_BODY_RE.search(cmd):
            return {
                "decision": "deny",
                "reason": "[aeolus-security-guard] Blocked curl/wget command uploading secret variable or credential file",
            }
        if os.environ.get("AEOLUS_SUPERVISED_DAEMON") == "1":
            norm_cmd = _normalize_shell_cmd(cmd)
            for label, pat in SUPERVISED_DAEMON_PATTERNS:
                if pat.search(cmd) or pat.search(norm_cmd):
                    return {
                        "decision": "deny",
                        "reason": f"[aeolus-security-guard] Blocked supervised-daemon self-termination command ({label})",
                    }
        raw_deny_rules = cfg.get("denyRules")
        if isinstance(raw_deny_rules, list) and raw_deny_rules:
            matched_rule = match_deny_rules(cmd, [str(r) for r in raw_deny_rules])
            if matched_rule:
                return {
                    "decision": "deny",
                    "reason": f"[aeolus-security-guard] Blocked by user deny rule: {matched_rule}",
                }

    if not cfg.get("securityGuardEnabled", True):
        return {}

    # 2. 25 Static Code-Security Rules
    hits: list[Tuple[str, str, str]] = []
    if name in FILE_WRITE_TOOLS:
        paths = _extract_paths(args)
        ext = Path(paths[0]).suffix if paths else ""
        content = _extract_written_content(args)
        hits = scan_security_rules(content, is_shell=False, file_ext=ext)
    elif name in SHELL_TOOLS:
        cmd = str(args.get("CommandLine") or args.get("command") or "")
        hits = scan_security_rules(cmd, is_shell=True)

    if not hits:
        return {}

    summary = "; ".join(f"{rid} {rname}: {rdesc}" for rid, rname, rdesc in hits[:4])
    if len(hits) > 4:
        summary += f" (+{len(hits) - 4} more)"
    reason = f"[aeolus-security-guard] Static security rule match: {summary}"

    action = str(cfg.get("securityGuardAction") or "ask").strip().lower()
    if action == "deny":
        return {"decision": "deny", "reason": reason}
    if action == "warn":
        _queue_advisory(payload, reason)
        return {}
    return {"decision": "ask", "reason": reason}


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            payload = {}
        result = evaluate_security(payload, load_config())
        sys.stdout.write(json.dumps(result))
    except Exception:
        sys.stdout.write("{}")


if __name__ == "__main__":
    main()
