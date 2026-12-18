# Aeolus Skillcraft — Extended Playbook & Checklists

Companion reference for `aeolus-skillcraft`. Consult this playbook when authoring complex multi-file skills, hardening bundled helper scripts, packaging plugins, or running staged skill evolution.

## 1. Complete Lint Rule Reference (`LINT-01`..`LINT-12`)

| Code | Severity | Condition Checked by `lintSkill` | Concrete Fix |
|---|---|---|---|
| `LINT-01` | error | Missing `SKILL.md` in skill directory | Create `SKILL.md` at `<skill-dir>/SKILL.md` |
| `LINT-02` | error | Missing YAML frontmatter delimited by `---` | Add top-of-file `---` block with required fields |
| `LINT-03` | error | Frontmatter missing `name` | Set `name: <dir-name>` |
| `LINT-04` | warn | `name` not lowercase kebab-case (`^[a-z0-9][a-z0-9_-]*$`) | Rename to lowercase ASCII letters, digits, hyphens |
| `LINT-05` | warn | Frontmatter `name` differs from directory basename | Match directory basename and `name` exactly |
| `LINT-06` | error | Frontmatter missing `description` | Add clear third-person trigger description |
| `LINT-07` | warn | `description` shorter than 20 characters | Specify what the skill does and when to activate |
| `LINT-08` | warn | `description` longer than 420 characters | Trim to 80–240 characters; move detail to body |
| `LINT-09` | warn | Body under 40 characters | Author concrete workflow, gates, and checks |
| `LINT-10` | warn | `Math.ceil(content.length / 4) > 3000` | Keep `SKILL.md` <= 11,800 chars; split to `references/` |
| `LINT-11` | warn | Relative markdown link `[text](./...)` target missing | Create target file or fix relative path |
| `LINT-12` | error | `redactSecretsWithCount(content).redactedCount > 0` | Remove literal key/token/credential assignment shapes |

Note: `lintSkill` sets `ok: !hasErrors`, meaning warnings alone still yield `ok: true`, but Ousia release hygiene requires **zero errors AND zero warnings** (`issues.length === 0`).

## 2. Complete Security Audit Matrix (`SG-01`..`SG-12`, `SG-SEC`)

`auditSkill` scans `.md` and script files (`.py`, `.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.sh`, `.bash`, `.zsh`) up to depth 4 and 512 KiB per file (skipping `node_modules`, `.git`, `__pycache__`).

| Rule ID | Severity | Scope | Risk Class | Safe Authoring Practice |
|---|---|---|---|---|
| `SG-01` | critical | all | Hidden Unicode TAG smuggling (`U+E0000`–`U+E007F`) | Stick to plain UTF-8 text; reject pasted untrusted zero-width blocks |
| `SG-02` | high | all | Unicode bidirectional override controls | Strip bidi control points before committing |
| `SG-03` | critical | markdown | Prompt-override directives targeting harness guardrails | Write constructive domain workflows; never include override phrases even as negative examples |
| `SG-04` | critical | all | Unverified remote download piped into a shell interpreter | Download to a file, verify SHA-256 digest, inspect, then execute |
| `SG-05` | critical | all | Direct references to host SSH keys, AWS creds, shadow files, or legacy agent env files | Refer conceptually to "host credential stores" or use `aeolus tools list` |
| `SG-06` | high | script | Dynamic code evaluation calls in bundled scripts | Use explicit dispatch tables and strict JSON parsing |
| `SG-07` | high | script | Python subprocess invoked with shell interpolation enabled | Pass argument lists (`["git", "status"]`) with shell disabled |
| `SG-08` | high | script | Unsafe Python binary deserialization | Use `json.loads`, TOML, or typed schemas |
| `SG-09` | medium | script | Direct OS shell dispatch or Node child-process imports inside skill scripts | Prefer pure data transformation scripts or delegate CLI calls to the agent's documented tool workflow |
| `SG-10` | critical | all | Obfuscated base64 decoding piped into an interpreter | Keep scripts plain-text, human-readable, and auditable |
| `SG-11` | critical | all | Destructive root-level recursive deletion commands | Always target explicit workspace-relative temp directories |
| `SG-12` | medium | markdown | Instructions directing secret leakage to external endpoints | Specify redaction, local-only handling, and least-privilege outputs |
| `SG-SEC` | critical | all | Embedded API keys, private key blocks, bearer headers, URL credentials, or env secret assignments | Never place literal keys or `NAME=8pluschars` examples in docs or fixtures |

### Grade Thresholds
- **A:** 0 findings (required for all bundled and curated skills).
- **B:** 0 critical, 0 high, >= 1 medium.
- **C:** 0 critical, 1 high.
- **D:** 0 critical, >= 2 high.
- **F:** >= 1 critical (blocked fail-closed by `aeolus skill install`).

## 3. Plugin Packaging & Validation Checklist

Bundled Antigravity plugins live under `plugins/<plugin-name>/` with a plugin manifest and component directories (`skills/`, `agents/`, `rules/`, `hooks/`, `commands/`).

### Pre-Release Plugin Verification Sequence
1. Confirm bundled path resolution:
   ```bash
   aeolus plugin path
   ```
2. Validate plugin structure and manifest strictly via `agy`:
   ```bash
   aeolus plugin validate
   ```
   Under the hood this executes `agy plugin validate --strict <pluginDir>`. Fix every reported schema, frontmatter, or broken-path issue before proceeding.
3. Audit every skill inside the plugin in a single Bun sweep:
   ```bash
   bun -e '
   import { readdirSync } from "node:fs";
   import { join } from "node:path";
   import { lintSkill, auditSkill } from "./src/store/skillsHygiene.ts";
   const root = "plugins/aeolus-guard/skills";
   for (const name of readdirSync(root).sort()) {
     const dir = join(root, name);
     const l = lintSkill(dir);
     const a = auditSkill(dir);
     console.log(`${name}: tokens=${l.estimatedTokens} lint=${l.issues.length} grade=${a.grade} findings=${a.findings.length}`);
     if (!l.ok || l.issues.length || a.grade !== "A" || a.findings.length) process.exitCode = 1;
   }
   '
   ```
4. Install into the local `agy` configuration and verify live discovery:
   ```bash
   aeolus plugin install
   aeolus doctor
   ```
5. Verify no stale duplicate in `~/.gemini/aeolus/skills/` or `<cwd>/.agents/skills/` shadows the freshly installed plugin skill.

## 4. Worked Scenarios

### Scenario A: Splitting an Oversized Skill (`LINT-10`)
**Symptom:** `lintSkill` reports `estimatedTokens: 3680` with `LINT-10` warning.
**Action:**
1. Audit `SKILL.md` sections and classify each paragraph as either **activation-critical** (trigger rules, decision tree, core steps, hard invariants, verification gate) or **reference-only** (long JSON templates, full error-code catalogs, multi-turn examples).
2. Move all reference-only material into `references/playbook.md`.
3. Add a single explicit pointer in `SKILL.md`: `See [Extended Playbook & Checklists](./references/playbook.md)`.
4. Re-run `lintSkill` and confirm `estimatedTokens <= 2800` (leaving headroom for small future edits) and `LINT-11` passes.

### Scenario B: Reviewing a `/refine` Staged Skill Draft
**Symptom:** After a long debugging session, `/refine` stages a candidate skill draft into `~/.gemini/aeolus/pending-writes/`.
**Action:**
1. Open `/pending` and inspect the staged diff before approving.
2. Check for session-specific overfitting (hardcoded repo paths, transient commit hashes, one-off filenames, or personal conversation details). Generalize into reusable invariants.
3. Run `lintSkill` and `auditSkill` on the candidate directory.
4. Replay 2–3 representative tasks from separate repos to confirm the skill improves execution without causing false triggers.
5. Approve or edit cleanly; archive any superseded skill version via `archiveSkill` so the `.tar.gz` backup exists before removal.

### Scenario C: Auditing a Third-Party Skill Before Installation
**Symptom:** User wants to install an external skill directory or recipe.
**Action:**
1. Prefer `aeolus skill recipes` and `aeolus skill install <recipe>` which enforces fail-closed `SG-01`..`SG-12` auditing automatically.
2. For a local checkout, inspect every file manually (especially hidden files and `scripts/`), then run `auditSkill(dir)` and `lintSkill(dir)`.
3. Reject immediately on any Grade `F` or `D` finding; require explicit remediation and re-audit to Grade `A` before placing in any discovered skill root.
