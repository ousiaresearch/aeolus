---
name: aeolus-skillcraft
description: Authors, lints, audits, validates, packages, installs, and evolves Aeolus and agy skills and plugins using lintSkill, auditSkill, and strict plugin gates. Use when creating, auditing, refactoring, or shipping skills or plugins.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Skillcraft

Operational craft guide for designing, authoring, linting, security-auditing, validating, packaging, installing, and evolving skills and plugins for **Aeolus** and **Antigravity CLI (`agy`)**.

Treat a skill as executable operational memory: every sentence consumes prompt budget, shapes tool choice, and introduces either precision or drift. Write concrete workflows, explicit failure modes, and verifiable gates rather than vague advice.

## 1. Skill Architecture & Progressive Disclosure

Organize every skill directory for bounded startup cost and clean drill-down:

```text
<skill-name>/
├── SKILL.md                  # Frontmatter + core workflow (<= 3,000 est. tokens)
├── references/
│   └── playbook.md           # Extended checklists, matrices, worked scenarios
├── examples/                 # Optional concrete I/O fixtures or templates
└── scripts/                  # Optional deterministic helper scripts (audited)
```

### Progressive Disclosure Budget
- **Tier 0 (Discovery Index):** `name` + `description` in YAML frontmatter are loaded into skill discovery catalogs. Keep `description` third-person, 80–240 characters, stating **what** the skill does and **when** to trigger it. Never exceed 420 characters (`LINT-08`).
- **Tier 1 (`SKILL.md`):** Loaded on skill activation. Keep total size under 11,800 characters (~2,950 estimated tokens using `Math.ceil(chars / 4)`) so `LINT-10` stays clean at 0 warnings. Put decision trees, command sequences, invariants, failure tables, and verification gates here.
- **Tier 2 (`references/`, `examples/`):** Loaded on demand via relative links like `[Extended Playbook & Checklists](./references/playbook.md)`. Store long templates, worked examples, and deep matrices here so common runs stay lean.

### Frontmatter Contract
Every `SKILL.md` must begin with strict YAML frontmatter:

```yaml
---
name: my-skill-name
description: Third-person summary of capability and explicit trigger conditions.
version: 1.0.0
author: Ousia Research
license: MIT
---
```

Rules enforced by `parseSkillFrontmatter` and `lintSkill`:
- `name` must be lowercase kebab-case (`^[a-z0-9][a-z0-9_-]*$`, `LINT-04`) and match the parent directory name (`LINT-05`).
- `description` must be present (`LINT-06`), at least 20 chars (`LINT-07`), and at most 420 chars (`LINT-08`).
- Keep single-line or clean folded scalars; avoid complex nested YAML constructs that simple frontmatter parsers flatten.

## 2. Discovery Precedence & Placement Decision Tree

Aeolus and `agy` discover skills across layered scopes. Higher-precedence scopes win when skill names collide:

1. **Workspace project scope (highest precedence):**
   - `<cwd>/.agents/skills/<name>/SKILL.md`
   - `<cwd>/.gemini/skills/<name>/SKILL.md`
2. **Aeolus user global scope:**
   - `~/.gemini/aeolus/skills/<name>/SKILL.md`
3. **Antigravity user config scope:**
   - `~/.gemini/config/skills/<name>/SKILL.md`
   - `~/.agents/skills/<name>/SKILL.md`
4. **Bundled plugin scope:**
   - `<repo>/plugins/<plugin-name>/skills/<name>/SKILL.md` (installed via `aeolus plugin install` into `~/.gemini/config/plugins/<plugin-name>/skills/`)

### Placement Decision Tree
- **Repo-specific workflow or build convention?** Place in `<cwd>/.agents/skills/<name>/` (or `<cwd>/.gemini/skills/<name>/`).
- **Personal cross-repo workflow?** Install via `aeolus skill install` or place under `~/.gemini/aeolus/skills/<name>/`.
- **Core harness or shippable team capability?** Author inside `<repo>/plugins/<plugin-name>/skills/<name>/`, validate the plugin, and reinstall cleanly.
- **Duplicate name detected across scopes?** Inspect with `/skills` or `aeolus skill list`, confirm which copy is active, and archive superseded copies rather than editing a shadowed directory.

## 3. End-to-End Authoring & Packaging Workflow

Follow this exact sequence whenever creating or modifying a skill:

### Step 1 — Ground in Real Surface Area
Before drafting a single line of instructions:
1. Verify real CLI flags via `aeolus --help`, `agy --help`, or targeted `read_file` slices on `src/index.tsx`.
2. Verify real MCP tool schemas (only reference existing `aeolus_*` tools and real subagents such as `aeolus-engineer`, `aeolus-researcher`, `aeolus-ops`, `aeolus-writer`, `aeolus-gamedev`, `research`, `image-generator`, `self`).
3. Confirm whether the change belongs in an existing skill's `references/` doc or warrants a distinct skill with non-overlapping trigger phrasing.

### Step 2 — Author `SKILL.md` and Auxiliary References
- Structure `SKILL.md` around executable sections: **Scope/Triggers -> Decision Tree -> Concrete Procedure -> Failure Modes & Anti-Patterns -> Verification Gates -> Handoff Format**.
- Link every auxiliary file using exact relative paths (`./references/playbook.md`) so `LINT-11` verifies target existence.
- Never embed real or synthetic credential strings, private key headers, bearer strings, or `UPPER_KEY=value` patterns of 8+ characters—`redactSecretsWithCount` flags them under `LINT-12` and `SG-SEC`.
- Describe security anti-patterns conceptually rather than pasting raw attack signatures that trigger `SG-01`..`SG-12`.

### Step 3 — Run Static Hygiene Gates (`lintSkill` & `auditSkill`)
Run Bun directly against `src/store/skillsHygiene.ts` in the Aeolus checkout to verify both structural lint and security audit across every modified skill directory:

```bash
bun -e '
import { lintSkill, auditSkill } from "./src/store/skillsHygiene.ts";
for (const dir of process.argv.slice(1)) {
  const lint = lintSkill(dir);
  const audit = auditSkill(dir);
  console.log(JSON.stringify({ dir, ok: lint.ok, tokens: lint.estimatedTokens, issues: lint.issues, grade: audit.grade, findings: audit.findings }));
  if (!lint.ok || lint.issues.length > 0 || audit.grade !== "A" || audit.findings.length > 0) process.exitCode = 1;
}
' plugins/aeolus-guard/skills/<skill-name>
```

Target gate: `ok: true`, `issues: []`, `estimatedTokens <= 3000`, `grade: "A"`, `findings: []`.

### Step 4 — Validate Bundled Plugin & Installer State
When authoring inside a plugin (such as `plugins/aeolus-guard`):
1. Check plugin path: `aeolus plugin path`
2. Validate strict plugin manifest & layout: `aeolus plugin validate` (which invokes `agy plugin validate --strict <pluginDir>`)
3. Reinstall if deploying locally: `aeolus plugin install`
4. Inspect installer inventory separately: `aeolus skill list` and `aeolus skill recipes`
5. In the TUI, verify discovery and hygiene via `/skills`, `/skills lint`, and `/skills audit`.

### Step 5 — Staged Distillation & Replay Before Adoption
Never push speculative edits straight into live user skills without replay evidence:
- `/refine` stages candidate skill drafts into `~/.gemini/aeolus/pending-writes/` rather than overwriting live skills directly; review and approve via `/pending`.
- Replay at least 3 realistic tasks plus 1 negative non-trigger case comparing baseline vs candidate: verify trigger recall, lower tool churn, zero fabricated commands, and bounded token cost.
- Before retiring or replacing an active skill, archive it with `archiveSkill` (timestamped `.tar.gz` under `~/.gemini/aeolus/skills-curator/.archive/backups/`) for instant rollback.

## 4. Lint (`LINT-01`..`LINT-12`) & Audit (`SG-01`..`SG-12`, `SG-SEC`) Reference

| Gate | Rule Range | Enforcement Target | Failure Remediation |
|---|---|---|---|
| Structure & Frontmatter | `LINT-01`..`LINT-06` | `SKILL.md` exists, valid `---` block, lowercase kebab `name` matching dir, non-empty `description` | Fix directory/frontmatter parity; remove trailing spaces or invalid chars |
| Conciseness & Links | `LINT-07`..`LINT-11` | `description` 20–420 chars, body >= 40 chars, `<= 3000` est. tokens, zero broken relative links | Move tables/examples into `./references/playbook.md`; verify relative paths |
| Secret Hygiene | `LINT-12`, `SG-SEC` | Zero unredacted API keys, private keys, bearer strings, URL creds, or env secret assignments | Replace concrete secret syntax with conceptual prose descriptions |
| Unicode & Prompt Safety | `SG-01`..`SG-03`, `SG-12` | No hidden Unicode tags, bidi overrides, instruction-override directives, or secret-leak wording | Strip non-printable/bidi characters; phrase safety rules affirmatively |
| Execution & FS Safety | `SG-04`..`SG-11` | No remote piped shell execution, sensitive host key paths, dynamic `eval`/`exec`, `shell=True`, `pickle`, `child_process`, or destructive root wipes | Use pinned checksummed downloads, `spawnSync` with argv arrays, JSON parsing, and scoped temp paths |

Audit grades are fail-closed in `aeolus skill install`: any `critical` finding yields Grade `F`; 2+ `high` yields `D`; 1 `high` yields `C`; any `medium` yields `B`; only zero findings earns Grade `A`.

## 5. Common Failure Modes & Anti-Patterns

- **Monolithic `SKILL.md` (>3,000 tokens):** Bloats context and triggers `LINT-10`; move tables and templates into `./references/playbook.md`.
- **Vague Trigger Descriptions:** Weak phrasing causes missed or false triggers; state exact capability and trigger conditions.
- **Invented Commands or Tools:** Unverified flags or MCP tools fail at runtime; always confirm against `src/index.tsx` or `--help`.
- **Self-Triggering Audit Examples:** Literal attack strings or key assignments in docs fail `auditSkill` (`SG-03`, `SG-04`, `SG-SEC`); describe forbidden patterns conceptually.
- **Silent Shadowing Across Scopes:** A copy in `~/.gemini/aeolus/skills/<name>` shadows bundled plugin edits; verify active roots via `discoverSkillDirectories` or `aeolus skill list`.

## 6. Verification Checklist & Handoff Format

Before declaring a skill or plugin change complete, verify:
- [ ] `lintSkill(dir)` returns `ok: true`, `issues: []`, `estimatedTokens <= 3000`.
- [ ] `auditSkill(dir)` returns `grade: "A"`, `findings: []` across all `.md` and script files.
- [ ] All relative markdown links resolve on disk.
- [ ] If bundled in a plugin, `aeolus plugin validate` exits `0`.
- [ ] Every referenced CLI command, MCP tool, and subagent exists in the current runtime.

Report completion with: skill paths, `estimatedTokens`, `lintSkill` issues, `auditSkill` grade/findings, `aeolus plugin validate` status, and any follow-ups.

See [Extended Playbook & Checklists](./references/playbook.md) for full `LINT`/`SG` rule tables, plugin manifest templates, script-hardening patterns, and worked distillation scenarios.
