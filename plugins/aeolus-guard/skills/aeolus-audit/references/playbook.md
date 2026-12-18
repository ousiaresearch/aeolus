# Aeolus Audit — Extended Playbook & Checklists

Companion reference for `aeolus-audit`. Use these non-destructive audit checklists, verification commands, and worked examples when performing security, privacy, and operational-safety assessments.

## 1. Non-Destructive Deployment Audit Sequence

Run read-only checks first so you establish ground truth without mutating host state:

```bash
# 1. Harness health, plugin integrity & permission check (read-only)
aeolus doctor

# 2. Sandbox policy preview (dry-run only)
aeolus sandbox --dry-run

# 3. Remote surface & identity inventory
aeolus daemon status
aeolus pairing list
aeolus webhook list
aeolus fleet status

# 4. Tool key presence check (names only; never inspect raw values)
aeolus tools list
```

If auditing a named profile, always place `--profile <name>` **before** the subcommand (e.g., `aeolus --profile ops doctor`).

## 2. Filesystem Permission Baseline

| Asset Class | Expected Mode | Rationale |
|---|---|---|
| Profile root (`~/.gemini/aeolus`, `~/.gemini/aeolus/profiles/<name>`) | `0o700` | Prevents local multi-user enumeration of workspaces, memory, or state |
| Credential vault / tool key store / pairing secrets | `0o600` | Owner-only read/write; fail audit if group or world bits are set |
| Local SQLite stores (`*.db`, `-wal`, `-shm`) & session history | `0o600` | Protects private prompts, missions, recall vault, and commitments |
| Encrypted backups (`aeolus backup export`) | `0o600` | Defense-in-depth on top of AES-256-GCM encryption |
| Shared git repository source files | `0o644` / `0o755` | Standard tracked files; must never contain live secrets or personal state |

Quick read-only permission check on a target directory:
```bash
find "$TARGET_DIR" -maxdepth 2 -ls | awk '{print $3, $11}'
```

## 3. Repository & Skill Sweep Checklist

### A. Tracked-File Hygiene Check
Verify no sensitive local artifacts slipped into git history or index:
```bash
git ls-files | grep -Ei '(^\.env$|\.env\.|id_rsa|id_ed25519|\.pem$|\.key$|\.p12$|\.sqlite$|\.db$|credentials\.json)' || echo "clean"
```
(If any match appears, inspect whether it is a harmless `.env.example` template with empty values or an actual leaked file requiring rotation and history scrub.)

### B. Full Workspace & Bundled Skill Security Sweep
Run `auditSkill` and `lintSkill` programmatically from the Aeolus checkout across every skill directory under review:

```bash
bun -e '
import { discoverSkillDirectories, auditSkill, lintSkill } from "./src/store/skillsHygiene.ts";
const dirs = discoverSkillDirectories(process.cwd());
for (const entry of dirs) {
  const a = auditSkill(entry.dir);
  const l = lintSkill(entry.dir);
  console.log(`${entry.scope}\t${entry.name}\tgrade=${a.grade}\tfindings=${a.findings.length}\tlint=${l.issues.length}`);
  if (a.findings.length > 0) console.log("  findings:", JSON.stringify(a.findings));
}
'
```

### C. Unicode Smuggling & Hidden Control Check
Check untrusted markdown, configs, or PR diffs for invisible control points (Unicode Tags block `U+E0000`–`U+E007F`, bidirectional overrides `U+202A`–`U+202E` / `U+2066`–`U+2069`, zero-width joiner abuse) using Bun:

```bash
bun -e '
import { readFileSync } from "node:fs";
for (const f of process.argv.slice(1)) {
  const s = readFileSync(f, "utf8");
  const tags = /[\u{E0000}-\u{E007F}]/u.test(s);
  const bidi = /[\u202A-\u202E\u2066-\u2069]/.test(s);
  if (tags || bidi) console.log(`FLAGGED ${f}: tags=${tags} bidi=${bidi}`);
}
' path/to/file.md
```

## 4. Supply-Chain & Dependency Audit Checklist

Before approving a new package, MCP server, or installation workflow:

- [ ] **Lockfile integrity:** Exact versions pinned in lockfile; diff only adds intended transitive packages.
- [ ] **Install hooks reviewed:** Checked `package.json` `scripts` (`preinstall`, `install`, `postinstall`) for unexpected network fetches or shell execution.
- [ ] **Artifact integrity:** Downloaded binaries or archives verified against published SHA-256 digests before execution.
- [ ] **Least-privilege tokens:** Any OAuth connection (`aeolus connect list`) or API integration requests only the minimum required scopes.
- [ ] **Rollback path:** Documented exact command to remove the package, revoke credentials, or uninstall the plugin (`aeolus skill rm`, `aeolus pairing revoke`).

## 5. Backup, Export & Data-Privacy Checklist

Before exporting profiles, sharing logs, or publishing benchmark suites:

- [ ] Profile transfers use `aeolus backup export` (AES-256-GCM) followed by `aeolus backup verify`—never unencrypted tarballs over chat or cloud links.
- [ ] Diagnostic logs and screenshots pass through secret redaction and omit personal identifiers, phone/chat IDs, private repo URLs, and raw conversation transcripts.
- [ ] Memory writes reviewed via `aeolus memory audit` so unintended personal facts do not persist into shared workspaces or public skill drafts.
- [ ] Temporary debug profiles and scratch exports deleted securely after troubleshooting.

## 6. Worked Audit Report Example

```text
## Audit Summary
- Scope: `plugins/custom-ops` + profile `staging` (`aeolus doctor`, `auditSkill`, repo scan)
- Overall posture: BLOCKED (1 High, 1 Medium; 0 Critical)
- Counts: Critical: 0 | High: 1 | Medium: 1 | Low: 0

## Findings
1. [HIGH] Permission Hygiene — `~/.gemini/aeolus/profiles/staging/config.json`
   - **Trust boundary & impact:** File mode is `0o644` (world-readable on shared host), exposing non-public webhook metadata to other local accounts.
   - **Evidence:** `stat -c "%a %n"` returned `644`.
   - **Remediation:** Run `chmod 600` on config file and `chmod 700` on profile root; verify `aeolus doctor` passes.
   - **Verification check:** `stat -c "%a %n" ~/.gemini/aeolus/profiles/staging/config.json` returns `600`.

2. [MEDIUM] Sandbox Alignment — `.aeolus/policy.json`
   - **Trust boundary & impact:** Policy restricts network access, but `aeolus sandbox --dry-run` shows drift from active `agy` OS sandbox settings.
   - **Evidence:** `aeolus sandbox --dry-run` reported 2 unsynced rules.
   - **Remediation:** Review diff and run `aeolus sandbox` to synchronize policy.
   - **Verification check:** `aeolus sandbox --dry-run` reports zero drift.

## Verified Clean Controls
- `auditSkill` on all 4 bundled skills returned Grade `A` (0 findings).
- `git ls-files` confirmed zero tracked env, key, or database files.
- `aeolus pairing list` showed only 1 expected operator ID.
```
