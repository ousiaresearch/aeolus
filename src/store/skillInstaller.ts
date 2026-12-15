import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { validatePublicRecallUrl } from "./deepRecall.js";
import {
  auditSkill,
  lintSkill,
  type SkillAuditResult,
  type SkillLintResult,
} from "./skillsHygiene.js";

export interface BuiltinSkillRecipe {
  id: string;
  name: string;
  tagline: string;
  markdown: string;
}

export const BUILTIN_SKILL_RECIPES: readonly BuiltinSkillRecipe[] = [
  {
    id: "godot-debugger",
    name: "godot-debugger",
    tagline: "Systematic GDScript, scene-tree, physics & shader feel debugging for Godot 4",
    markdown: `---
name: godot-debugger
description: Debug Godot 4 GDScript errors, scene-tree signal leaks, physics jitter, and frame pacing systematically.
---

# Godot 4 Debugger

1. Reproduce the symptom first and inspect \`project.godot\`, affected \`.tscn\` scene hierarchy, and attached \`.gd\` scripts.
2. Check physics vs process frame mismatches (\`_physics_process\` vs \`_process\`), delta scaling, and signal connections.
3. Verify resource paths, collision layers/masks, and state machine transitions before editing.
4. Keep edits minimal, idiomatic GDScript 4 (typed variables/returns), and summarize what changed and how to test playfeel.
`,
  },
  {
    id: "pr-reviewer",
    name: "pr-reviewer",
    tagline: "High-signal pull request review focusing on correctness, regressions, and security",
    markdown: `---
name: pr-reviewer
description: Perform thorough, concise code reviews highlighting correctness bugs, security risks, and missing tests.
---

# Pull Request Reviewer

1. Inspect the full diff and categorize findings into: **Blockers** (bugs/security/data loss), **Design Risks**, and **Quick Polish**.
2. Cite exact file paths and line numbers for every finding.
3. Verify edge cases: error paths, auth/permission boundaries, resource cleanup, and concurrency races.
4. Never nitpick style when real behavioral or security issues exist; conclude with a clear Ship / Request Changes verdict.
`,
  },
  {
    id: "release-captain",
    name: "release-captain",
    tagline: "Checklist-driven binary releases, checksum verification, and zero-hype changelogs",
    markdown: `---
name: release-captain
description: Guide clean, reproducible software releases with tests, checksums, Homebrew sync, and accurate release notes.
---

# Release Captain

1. Confirm clean git status, passing typecheck, full test suite, and plugin/build validation before bumping versions.
2. Verify version alignment across manifests, embedded bundles, and package formulas.
3. Check SHA-256 checksums against built artifacts before publishing package manager updates.
4. Write crisp, honest release notes grounded strictly in verified commits and shipped capabilities.
`,
  },
  {
    id: "research-synth",
    name: "research-synth",
    tagline: "Structured multi-source synthesis with trade-off matrices and cited recommendations",
    markdown: `---
name: research-synth
description: Synthesize technical docs, codebases, and options into crisp trade-off comparisons and concrete recommendations.
---

# Research Synthesizer

1. Separate verified facts from assumptions and explicitly note gaps or conflicting sources.
2. Compare viable options along effort, reliability, maintenance burden, and user impact.
3. Lead with a clear recommendation and 2-3 concrete next steps rather than hedging indefinitely.
`,
  },
  {
    id: "daily-journal",
    name: "daily-journal",
    tagline: "Warm, grounded daily reflection and voice-note distillation into Companion Journal",
    markdown: `---
name: daily-journal
description: Distill spoken reflections, wins, and open thoughts into concise dated Companion Journal entries without nagging.
---

# Daily Journal Companion

1. When the user shares a reflective update or voice note, respond warmly and naturally in conversation.
2. When appropriate, emit a clean \`<aeolus-journal mood="..." tags="...">...</aeolus-journal>\` block capturing the core reflection in 1-3 clear sentences.
3. Respect privacy: never store credentials or sensitive personal identifiers, and celebrate habit progress lightly without being pushy.
`,
  },
];

export type SkillInstallScope = "profile" | "workspace";

export interface SkillInstallResult {
  ok: boolean;
  skillName?: string;
  installedPath?: string;
  audit?: SkillAuditResult;
  lint?: SkillLintResult;
  error?: string;
}

export interface SkillCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
}

function hasSymlinkInside(rootDir: string): boolean {
  const walk = (dir: string): boolean => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) return true;
      if (st.isDirectory() && walk(full)) return true;
    }
    return false;
  };
  return walk(rootDir);
}

function resolveInstallRoot(scope: SkillInstallScope, opts?: { dir?: string; cwd?: string }): string {
  if (scope === "workspace") {
    return join(resolve(opts?.cwd ?? process.cwd()), ".agents", "skills");
  }
  return join(opts?.dir ?? AEOLUS_DIR, "skills");
}

function resolveTargetToUrl(target: string): { ok: true; url: string; suggestedName: string } | { ok: false; error: string } {
  const trimmed = target.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const check = validatePublicRecallUrl(trimmed);
    if (!check.ok) return { ok: false, error: check.reason };
    const parts = check.url.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1] ?? "custom-skill";
    const suggested =
      last.toLowerCase() === "skill.md" && parts.length >= 2
        ? parts[parts.length - 2]!
        : last.replace(/\.md$/i, "");
    return {
      ok: true,
      url: check.url.toString(),
      suggestedName: suggested.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "") || "custom-skill",
    };
  }

  // github:owner/repo[/path/to/skill] shorthand -> raw.githubusercontent.com
  const ghMatch = trimmed.match(/^(?:github:)?([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/(.+))?$/);
  if (ghMatch) {
    const owner = ghMatch[1]!;
    const repo = ghMatch[2]!;
    const subpath = (ghMatch[3] ?? "").replace(/^\/+|\/+$/g, "");
    const rawPath = subpath
      ? subpath.toLowerCase().endsWith(".md")
        ? subpath
        : `${subpath}/SKILL.md`
      : "SKILL.md";
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/main/${rawPath}`;
    const suggestedName = (subpath ? basename(subpath.replace(/\/SKILL\.md$/i, "")) : repo)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || "github-skill";
    return { ok: true, url, suggestedName };
  }

  return {
    ok: false,
    error: `Unknown skill recipe or source "${target}". Run \`aeolus skill recipes\` or pass an https:// URL or github:owner/repo/path.`,
  };
}

/**
 * Installs a built-in recipe, local directory, or remote SKILL.md into a temp staging sandbox,
 * runs Aeolus's full 12-rule `auditSkill` + `lintSkill`, fails closed on grade D/F or critical/high findings,
 * and atomically installs into the profile or workspace skills directory.
 */
export async function installAuditedSkill(
  target: string,
  opts?: {
    scope?: SkillInstallScope;
    dir?: string;
    cwd?: string;
    allowWarnings?: boolean;
    fetchFn?: typeof fetch;
  },
): Promise<SkillInstallResult> {
  const trimmed = target.trim();
  if (!trimmed) return { ok: false, error: "Specify a skill recipe ID, URL, local directory, or github:owner/repo." };

  const scope: SkillInstallScope = opts?.scope ?? "profile";
  const stageRoot = mkdtempSync(join(tmpdir(), "aeolus-skill-stage-"));

  try {
    let skillName = "";
    const recipe = BUILTIN_SKILL_RECIPES.find((r) => r.id === trimmed.toLowerCase());

    if (recipe) {
      skillName = recipe.id;
      const stageDir = join(stageRoot, skillName);
      mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(stageDir, "SKILL.md"), recipe.markdown, { encoding: "utf8", mode: 0o600 });
    } else if (!/^https?:\/\//i.test(trimmed) && existsSync(resolve(opts?.cwd ?? process.cwd(), trimmed))) {
      const srcAbs = resolve(opts?.cwd ?? process.cwd(), trimmed);
      const st = lstatSync(srcAbs);
      if (st.isSymbolicLink()) {
        return { ok: false, error: "Blocked symlink skill source." };
      }
      skillName = basename(srcAbs)
        .toLowerCase()
        .replace(/\.md$/i, "")
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/^-+|-+$/g, "") || "local-skill";
      const stageDir = join(stageRoot, skillName);
      mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      if (st.isDirectory()) {
        cpSync(srcAbs, stageDir, { recursive: true, dereference: false });
      } else {
        cpSync(srcAbs, join(stageDir, "SKILL.md"), { dereference: false });
      }
    } else {
      const resolved = resolveTargetToUrl(trimmed);
      if (!resolved.ok) return { ok: false, error: resolved.error };
      skillName = resolved.suggestedName;
      const fetchFn = opts?.fetchFn ?? fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      let rawMd = "";
      try {
        const res = await fetchFn(resolved.url, {
          method: "GET",
          signal: controller.signal,
          headers: { "User-Agent": "Aeolus-SkillInstaller/0.2" },
        });
        if (!res.ok) {
          return { ok: false, error: `Failed to fetch skill (HTTP ${res.status}).` };
        }
        rawMd = (await res.text()).slice(0, 128 * 1024);
      } catch (err) {
        return {
          ok: false,
          error: `Fetch error: ${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        clearTimeout(timer);
      }
      const stageDir = join(stageRoot, skillName);
      mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(stageDir, "SKILL.md"), rawMd, { encoding: "utf8", mode: 0o600 });
    }

    const stageSkillDir = join(stageRoot, skillName);
    if (hasSymlinkInside(stageSkillDir)) {
      return { ok: false, error: "Blocked skill containing symbolic links." };
    }

    const lint = lintSkill(stageSkillDir);
    const audit = auditSkill(stageSkillDir);

    const hasHighOrCritical = audit.findings.some(
      (f) => f.severity === "critical" || f.severity === "high",
    );
    if (audit.grade === "F" || audit.grade === "D" || hasHighOrCritical) {
      return {
        ok: false,
        skillName,
        audit,
        lint,
        error: `Security audit blocked install (Grade ${audit.grade}): ${audit.findings
          .slice(0, 3)
          .map((f) => `${f.ruleId} ${f.summary}`)
          .join("; ")}`,
      };
    }

    if (!lint.passed && !opts?.allowWarnings) {
      const errs = lint.issues.filter((i) => i.severity === "error");
      if (errs.length > 0) {
        return {
          ok: false,
          skillName,
          audit,
          lint,
          error: `Skill lint failed: ${errs.map((e) => e.message).join("; ")}`,
        };
      }
    }

    const finalName = (lint.frontmatter?.name || skillName)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || skillName;

    const installRoot = resolveInstallRoot(scope, opts);
    mkdirSync(installRoot, { recursive: true, mode: 0o700 });
    const destDir = join(installRoot, finalName);
    if (existsSync(destDir)) {
      rmSync(destDir, { recursive: true, force: true });
    }
    cpSync(stageSkillDir, destDir, { recursive: true });
    try {
      chmodSync(destDir, 0o700);
    } catch {
      // ignore chmod restrictions
    }

    return {
      ok: true,
      skillName: finalName,
      installedPath: destDir,
      audit,
      lint,
    };
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

export function listInstalledProfileSkills(opts?: { dir?: string; cwd?: string }): Array<{
  name: string;
  scope: SkillInstallScope;
  path: string;
  grade: string;
}> {
  const out: Array<{ name: string; scope: SkillInstallScope; path: string; grade: string }> = [];
  for (const scope of ["profile", "workspace"] as const) {
    const root = resolveInstallRoot(scope, opts);
    if (!existsSync(root)) continue;
    try {
      for (const entry of readdirSync(root)) {
        const full = join(root, entry);
        if (!existsSync(join(full, "SKILL.md"))) continue;
        const a = auditSkill(full);
        out.push({ name: entry, scope, path: full, grade: a.grade });
      }
    } catch {
      // skip unreadable dir
    }
  }
  return out;
}

export function removeInstalledSkill(
  name: string,
  opts?: { scope?: SkillInstallScope; dir?: string; cwd?: string },
): boolean {
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!clean) return false;
  const scopes: SkillInstallScope[] = opts?.scope ? [opts.scope] : ["profile", "workspace"];
  for (const s of scopes) {
    const target = join(resolveInstallRoot(s, opts), clean);
    if (existsSync(target)) {
      rmSync(target, { recursive: true, force: true });
      return true;
    }
  }
  return false;
}

export async function applySkillCommand(
  rawArg: string,
  opts?: { dir?: string; cwd?: string; fetchFn?: typeof fetch },
): Promise<SkillCommandOutcome> {
  const trimmed = rawArg.trim();
  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (!trimmed || sub === "list" || sub === "ls") {
    const installed = listInstalledProfileSkills(opts);
    const lines = [
      `🧩 **Audited Skills (${installed.length} installed · ${BUILTIN_SKILL_RECIPES.length} built-in recipes)**`,
    ];
    if (installed.length === 0) {
      lines.push("No custom skills installed yet.");
    } else {
      for (const s of installed) {
        lines.push(`• **${s.name}** (${s.scope} · Grade ${s.grade}) — \`${s.path}\``);
      }
    }
    lines.push(
      "",
      "Commands: `aeolus skill recipes` · `aeolus skill install <recipe|url|github:owner/repo> [--scope workspace]` · `aeolus skill rm <name>`",
    );
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "recipes" || sub === "catalog") {
    const lines = [
      "📦 **Pre-Audited Starter Skill Recipes (Grade A)**",
      ...BUILTIN_SKILL_RECIPES.map((r) => `• \`${r.id}\` — ${r.tagline}`),
      "",
      "Install any recipe with: `aeolus skill install <id>`",
    ];
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "install" || sub === "add") {
    const workspaceScope = /\s--scope(?:=|\s+)workspace\b/i.test(rest);
    const allowWarnings = /\s--allow-warnings\b/i.test(rest);
    const target = rest
      .replace(/\s--scope(?:=|\s+)(?:profile|workspace)\b/gi, "")
      .replace(/\s--allow-warnings\b/gi, "")
      .trim();
    if (!target) {
      return {
        ok: false,
        message: "Usage: `aeolus skill install <recipe|https-url|github:owner/repo> [--scope profile|workspace]`",
      };
    }
    const res = await installAuditedSkill(target, {
      scope: workspaceScope ? "workspace" : "profile",
      dir: opts?.dir,
      cwd: opts?.cwd,
      allowWarnings,
      fetchFn: opts?.fetchFn,
    });
    if (!res.ok) return { ok: false, message: `🛡 ${res.error}` };
    return {
      ok: true,
      mutated: true,
      message: `✅ Installed audited skill **${res.skillName}** (Security Grade **${res.audit?.grade ?? "A"}**) → \`${res.installedPath}\``,
    };
  }

  if (sub === "rm" || sub === "remove" || sub === "delete") {
    if (!rest) return { ok: false, message: "Usage: `aeolus skill rm <name>`" };
    const removed = removeInstalledSkill(rest, opts);
    return removed
      ? { ok: true, mutated: true, message: `🗑 Removed skill "${rest}".` }
      : { ok: false, message: `No installed skill matching "${rest}".` };
  }

  return {
    ok: false,
    message: "Unknown `skill` subcommand. Try `list`, `recipes`, `install <target>`, or `rm <name>`.",
  };
}
