---
name: aeolus-audit
description: Audits security, privacy, supply-chain, and operational safety across repos, configs, skills, and Aeolus deployments covering trust boundaries, secrets, perms, sandboxing, and backups. Use when auditing code, configs, or skills.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Audit

Structured security, privacy, supply-chain, and operational safety audit protocol for repositories, configs, skills, and Aeolus/Antigravity deployments. **Audit against real trust boundaries, never print raw credentials during inspection, and verify every remediation with fresh evidence.**

## 1. Audit Scope & Entry Decision Tree

Identify the exact audit target before running probes so findings map to real attacker capabilities:

| Audit Target | Primary Automated Probes | Key Boundaries to Inspect |
|---|---|---|
| Aeolus installation / deployment | `aeolus doctor`, `aeolus sandbox --dry-run`, `aeolus pairing list`, `aeolus daemon status` | Profile isolation, `0o600`/`0o700` file modes, remote allowlists, tunnel exposure, sandbox policy |
| Git repository / application code | `git ls-files`, dependency lockfile audit, secret scan (`redactSecretsWithCount`), static boundary grep | Tracked env/key files, command/SQL/path injection, authz checks, dependency install scripts |
| Skills & plugins | `auditSkill(dir)`, `lintSkill(dir)`, `aeolus plugin validate`, `/skills audit` | `SG-01`..`SG-12`, `SG-SEC`, hidden Unicode controls, bundled scripts, untrusted external fetches |
| Backup, export, or telemetry bundle | Inspect manifest/file list before export; `aeolus backup verify` | Encryption at rest (AES-256-GCM), exclusion of raw private transcripts/history, redaction of tokens |

## 2. Pillar 1 — Trust Boundaries & Actor Isolation

Map every actor (local operator, remote Telegram/Discord user, inbound webhook caller, untrusted repository file, third-party MCP server) and verify least privilege:

1. **Profile & owner isolation:**
   - Default state lives under `~/.gemini/aeolus/`; named profiles isolate under `~/.gemini/aeolus/profiles/<name>/`.
   - Confirm multi-profile fleets (`aeolus fleet status`) do not share mutable credential stores, pairing allowlists, or writable state across distinct owners or trust levels.
2. **Remote & inbound gating:**
   - Inspect approved Telegram users via `aeolus pairing list`; revoke stale or unknown IDs (`aeolus pairing revoke`).
   - Verify inbound webhooks (`aeolus webhook list`) require HMAC-SHA256 verification using constant-time digest comparison and reject missing/stale signatures.
   - Verify gateway/remote tunnels (`aeolus remote status`, `aeolus gateway status`) do not expose unauthenticated local ports publicly.
3. **Least-privilege execution:**
   - Avoid launching untrusted repositories with `--yolo`; prefer `--sandbox` and explicit `.aeolus/policy.json` rules synchronized via `aeolus sandbox --dry-run` before applying.

## 3. Pillar 2 — Secret, Credential & Permission Hygiene

Prevent credential exposure in repositories, logs, relays, and local filesystems:

1. **Filesystem permissions (`0o600` / `0o700`):**
   - Run `aeolus doctor` to audit harness file permissions and health without mutating state (use `--fix` only after operator approval).
   - Verify private state directories are `0o700` (`drwx------`) and credential vaults, pairing configs, session stores, and env files are `0o600` (`-rw-------`).
2. **Repository & log cleanliness:**
   - Check `git ls-files` and `.gitignore` to ensure local env files, private keys, SQLite databases, and vault snapshots are never tracked.
   - Confirm structured outputs, error handlers, WebSocket/Telegram relays, and pending approvals route through redaction (`redactSecrets` / `redactUnknownSecrets` in `src/store/redact.ts`).
   - Inspect secret availability by **key name presence only** (`aeolus tools list`)—never echo, log, or copy raw secret values into terminal output or chat.

## 4. Pillar 3 — Supply-Chain & Install-Script Hygiene

Third-party packages, recipes, and install hooks are primary execution-boundary risks:

1. **Version pinning & lockfiles:**
   - Require committed lockfiles (`bun.lock`, `package-lock.json`, `pnpm-lock.yaml`, `uv.lock`, `Cargo.lock`) and pinned versions for production tooling and GitHub Actions (pin actions to full commit SHAs where policy requires).
2. **Lifecycle scripts & remote installers:**
   - Inspect `postinstall`, `preinstall`, and `prepare` scripts in added dependencies before running package installs.
   - Never endorse piping unverified remote downloads directly into a shell interpreter. Require downloading artifacts to disk, checking published SHA-256 checksums or signatures, inspecting the script, and then running with minimal privileges.
3. **External skills & specialist packs:**
   - Install curated skills through `aeolus skill install` (enforces fail-closed `SG-01`..`SG-12` auditing) and inspect packs with `aeolus pack inspect <pack>` before `apply`.

## 5. Pillar 4 — Command, Sandbox & Input Boundaries

Inspect code and configuration at every boundary where untrusted input crosses into execution or storage:

- **Process execution:** Require argv-array process invocation (`spawnSync(cmd, args)` / `Bun.spawnSync([...])`) instead of shell string interpolation. Reject dynamic code evaluation and unsafe binary deserialization in helper scripts.
- **Filesystem access:** Canonicalize target paths with `resolve()` and verify containment inside the allowed root directory before read/write/delete; check symlink escapes.
- **SQL & query safety:** Require bound parameters for all SQLite queries; verify WAL and safe transaction handling.
- **OS sandbox alignment:** Run `aeolus sandbox --dry-run` to inspect how `.aeolus/policy.json` translates to native `agy` OS sandbox constraints before enforcing.

## 6. Pillar 5 — Prompt/Skill Safety & Backup Privacy

1. **Skill & prompt hygiene (`auditSkill`):**
   - Run `auditSkill` across all discovered skill directories (project `.agents/skills`, `.gemini/skills`, global `~/.gemini/aeolus/skills`, `~/.gemini/config/skills`, and bundled `plugins/*/skills`).
   - Verify Grade `A` with zero findings across `SG-01`..`SG-12` and `SG-SEC`: zero hidden Unicode tag smuggling (`U+E0000`–`U+E007F`), zero bidi override chars, zero prompt-override directives, zero risky shell/script patterns, and zero embedded secret shapes.
2. **Backup, export & memory privacy:**
   - Use `aeolus backup export` (AES-256-GCM encrypted portable archive) and verify archive integrity with `aeolus backup verify`.
   - Before sharing diagnostic bundles, bug reports, or benchmark fixtures, strip raw personal transcripts, private journals, contact graphs, and memory files (`aeolus memory audit` to inspect what was recorded).
   - Never train, fine-tune, or distill public skills from unredacted private user conversations.

## 7. Severity Triage & Remediation Verification

Classify every confirmed issue consistently and verify the fix after remediation:

| Severity | Criteria | Required SLA / Gate |
|---|---|---|
| **Critical** | Active secret exposure, arbitrary command execution from untrusted input, cross-owner auth failure, Grade `F` skill finding, unauthenticated public remote control | Stop rollout / block merge immediately; rotate exposed credentials and re-verify |
| **High** | Missing path traversal guard, world-readable credential file, weak webhook/auth verification, unpinned untrusted install hook, Grade `C`/`D` skill | Fix before release or deployment |
| **Medium** | Incomplete redaction on secondary log path, missing sandbox policy sync, overly broad allowlist, Grade `B` skill | Schedule fix with explicit tracking and owner |
| **Low** | Defense-in-depth hardening, stricter permission tightening, minor audit documentation gap | Address opportunistically |

### Audit Report Format

```text
## Audit Summary
- Scope & target identity (repo SHA / host profile / skill dirs scanned)
- Overall posture: PASS (Grade A) | CONDITIONAL | BLOCKED
- Counts: Critical: N | High: N | Medium: N | Low: N

## Findings (Ordered by Severity)
1. [CRITICAL|HIGH|MEDIUM|LOW] <Rule/Class> — `path/or/resource:line`
   - **Trust boundary & impact:** <Who can trigger it and what breaks>
   - **Evidence:** <Exact redacted check output or code anchor>
   - **Remediation:** <Concrete minimal fix>
   - **Verification check:** <Exact command to prove fixed>

## Verified Clean Controls
- <Controls actually checked and confirmed passing>
```

See [Extended Playbook & Checklists](./references/playbook.md) for runnable non-destructive audit scripts, permission tables, backup privacy checklists, and worked audit reports.
