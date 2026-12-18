import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { validatePublicRecallUrl } from "./deepRecall.js";
import {
  evaluateSkillEligibility,
  findOptionalPack,
  findOptionalSkill,
  loadOptionalSkillCatalog,
  type SkillEligibilityEnv,
  type SkillEligibilityResult,
} from "./optionalSkills.js";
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

export type SkillInstallScope = "profile" | "workspace" | "global";

export interface SkillInstallResult {
  ok: boolean;
  skillName?: string;
  installedPath?: string;
  source?: "optional" | "recipe" | "local" | "remote";
  eligibility?: SkillEligibilityResult;
  audit?: SkillAuditResult;
  lint?: SkillLintResult;
  error?: string;
}

export interface PackInstallResult {
  ok: boolean;
  packId: string;
  installed: Array<{ id: string; grade: string; path: string }>;
  skipped: Array<{ id: string; reasons: string[] }>;
  failed: Array<{ id: string; error: string }>;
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

function resolveInstallRoot(
  scope: SkillInstallScope,
  opts?: { dir?: string; cwd?: string; homeDir?: string },
): string {
  if (scope === "workspace") {
    return join(resolve(opts?.cwd ?? process.cwd()), ".agents", "skills");
  }
  if (scope === "global") {
    return join(resolve(opts?.homeDir ?? homedir()), ".gemini", "config", "skills");
  }
  return join(opts?.dir ?? AEOLUS_DIR, "skills");
}

function parseExplicitScope(raw: string): SkillInstallScope | null {
  const m = raw.match(/(?:^|\s)--scope(?:=|\s+)(profile|workspace|global)\b/i);
  if (!m) return null;
  const val = m[1]!.toLowerCase();
  if (val === "workspace" || val === "global" || val === "profile") return val;
  return null;
}

function resolveDefaultScope(opts?: { cwd?: string }): SkillInstallScope {
  // Default to workspace (`.agents/skills/`) whenever a workspace `cwd` is supplied
  // so Antigravity (`agy`) natively discovers newly installed skills on the next turn.
  return opts?.cwd ? "workspace" : "profile";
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

  // github:owner/repo[/path/to/skill][@ref] or git:owner/repo[/path/to/skill][@ref] -> raw.githubusercontent.com
  const ghMatch = trimmed.match(
    /^(?:github:|git:)?([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/([^@\s]+))?(?:@([a-zA-Z0-9_./-]+))?$/,
  );
  if (ghMatch) {
    const owner = ghMatch[1]!;
    const repo = ghMatch[2]!;
    const subpath = (ghMatch[3] ?? "").replace(/^\/+|\/+$/g, "");
    const ref = (ghMatch[4] ?? "main").replace(/^\/+|\/+$/g, "") || "main";
    const rawPath = subpath
      ? subpath.toLowerCase().endsWith(".md")
        ? subpath
        : `${subpath}/SKILL.md`
      : "SKILL.md";
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rawPath}`;
    const suggestedName = (subpath ? basename(subpath.replace(/\/SKILL\.md$/i, "")) : repo)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || "github-skill";
    return { ok: true, url, suggestedName };
  }

  return {
    ok: false,
    error: `Unknown optional skill, recipe, or source "${target}". Run \`aeolus skill catalog\`, \`aeolus skill recipes\`, or pass an https:// URL or git:owner/repo[@ref].`,
  };
}

const MAX_SKILL_BYTES = 128 * 1024;
const MAX_SKILL_REDIRECTS = 3;

async function fetchRemoteSkillText(
  initialUrl: string,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_SKILL_REDIRECTS; hop++) {
    const res = await fetchFn(currentUrl, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "User-Agent": "Aeolus-SkillInstaller/0.2" },
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const location = res.headers.get("location");
      if (!location) {
        return { ok: false, error: `Redirect response (HTTP ${res.status}) missing Location header.` };
      }
      if (hop >= MAX_SKILL_REDIRECTS) {
        return { ok: false, error: `Too many redirects (max ${MAX_SKILL_REDIRECTS}).` };
      }
      let nextRaw: string;
      try {
        nextRaw = new URL(location, currentUrl).toString();
      } catch {
        return { ok: false, error: `Invalid redirect URL "${location}".` };
      }
      const check = validatePublicRecallUrl(nextRaw);
      if (!check.ok) {
        return { ok: false, error: `Blocked unsafe redirect: ${check.reason}` };
      }
      currentUrl = check.url.toString();
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, error: `Failed to fetch skill (HTTP ${res.status}).` };
    }

    const declaredLen = res.headers.get("content-length");
    if (declaredLen !== null) {
      const parsedLen = Number.parseInt(declaredLen, 10);
      if (Number.isFinite(parsedLen) && parsedLen > MAX_SKILL_BYTES) {
        await res.body?.cancel().catch(() => {});
        return { ok: false, error: `Remote skill exceeds ${MAX_SKILL_BYTES / 1024} KB size limit.` };
      }
    }

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_SKILL_BYTES) {
            await reader.cancel().catch(() => {});
            return { ok: false, error: `Remote skill exceeds ${MAX_SKILL_BYTES / 1024} KB size limit.` };
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, text: new TextDecoder("utf-8").decode(merged) };
    }

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_SKILL_BYTES) {
      return { ok: false, error: `Remote skill exceeds ${MAX_SKILL_BYTES / 1024} KB size limit.` };
    }
    return { ok: true, text: new TextDecoder("utf-8").decode(buf) };
  }

  return { ok: false, error: `Too many redirects (max ${MAX_SKILL_REDIRECTS}).` };
}

function replaceSkillDirAtomic(stageSkillDir: string, destDir: string): void {
  const stamp = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpDir = `${destDir}.tmp.${stamp}`;
  const backupDir = `${destDir}.bak.${stamp}`;
  try {
    cpSync(stageSkillDir, tmpDir, { recursive: true });
    try {
      chmodSync(tmpDir, 0o700);
    } catch {
      // ignore chmod restrictions
    }
    if (existsSync(destDir)) {
      renameSync(destDir, backupDir);
      try {
        renameSync(tmpDir, destDir);
      } catch (swapErr) {
        try {
          renameSync(backupDir, destDir);
        } catch {
          // best-effort rollback
        }
        throw swapErr;
      }
      rmSync(backupDir, { recursive: true, force: true });
    } else {
      renameSync(tmpDir, destDir);
    }
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Installs a Tier 2 optional skill, built-in recipe, local directory, or remote SKILL.md into
 * a temp staging sandbox, runs OS/binary gating (for optional skills unless `force: true`) plus
 * Aeolus's full 12-rule `auditSkill` + `lintSkill`, fails closed on grade D/F or critical/high
 * findings, and atomically installs into the profile or workspace skills directory.
 */
export async function installAuditedSkill(
  target: string,
  opts?: {
    scope?: SkillInstallScope;
    dir?: string;
    cwd?: string;
    homeDir?: string;
    optionalDir?: string;
    force?: boolean;
    platform?: NodeJS.Platform;
    hasBin?: (bin: string) => boolean;
    allowWarnings?: boolean;
    fetchFn?: typeof fetch;
  },
): Promise<SkillInstallResult> {
  const trimmed = target.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "Specify an optional skill ID, recipe ID, URL, local directory, or git:owner/repo[@ref].",
    };
  }

  const scope: SkillInstallScope = opts?.scope ?? "profile";
  const stageRoot = mkdtempSync(join(tmpdir(), "aeolus-skill-stage-"));

  try {
    let skillName = "";
    let source: SkillInstallResult["source"] = "remote";
    let eligibility: SkillEligibilityResult | undefined;

    const catalog = loadOptionalSkillCatalog(opts?.optionalDir);
    const optionalMatch = findOptionalSkill(trimmed, catalog);
    const recipe = !optionalMatch
      ? BUILTIN_SKILL_RECIPES.find((r) => r.id === trimmed.toLowerCase())
      : undefined;

    if (optionalMatch) {
      source = "optional";
      eligibility = evaluateSkillEligibility(optionalMatch.entry, {
        platform: opts?.platform,
        hasBin: opts?.hasBin,
      });
      if (!eligibility.eligible && !opts?.force) {
        return {
          ok: false,
          skillName: optionalMatch.entry.id,
          source,
          eligibility,
          error: `Skill "${optionalMatch.entry.id}" is gated on this host (${eligibility.reasons.join("; ")}). Pass --force to install anyway.`,
        };
      }
      skillName = optionalMatch.entry.id;
      const stageDir = join(stageRoot, skillName);
      mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      cpSync(optionalMatch.dir, stageDir, { recursive: true, dereference: false });
    } else if (recipe) {
      source = "recipe";
      skillName = recipe.id;
      const stageDir = join(stageRoot, skillName);
      mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(stageDir, "SKILL.md"), recipe.markdown, { encoding: "utf8", mode: 0o600 });
    } else if (!/^https?:\/\//i.test(trimmed) && existsSync(resolve(opts?.cwd ?? process.cwd(), trimmed))) {
      source = "local";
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
      source = "remote";
      const resolved = resolveTargetToUrl(trimmed);
      if (!resolved.ok) return { ok: false, error: resolved.error };
      skillName = resolved.suggestedName;
      const fetchFn = opts?.fetchFn ?? fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      let rawMd = "";
      try {
        const fetched = await fetchRemoteSkillText(resolved.url, fetchFn, controller.signal);
        if (!fetched.ok) return { ok: false, error: fetched.error };
        rawMd = fetched.text;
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
          .map((f) => `${f.ruleId} ${f.message}`)
          .join("; ")}`,
      };
    }

    if (!lint.ok && !opts?.allowWarnings) {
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

    const finalName = (lint.name || skillName)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || skillName;

    const installRoot = resolveInstallRoot(scope, opts);
    mkdirSync(installRoot, { recursive: true, mode: 0o700 });
    const destDir = join(installRoot, finalName);
    replaceSkillDirAtomic(stageSkillDir, destDir);

    return {
      ok: true,
      skillName: finalName,
      installedPath: destDir,
      source,
      eligibility,
      audit,
      lint,
    };
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

/**
 * Installs every eligible skill in a Tier 2 optional pack (or all skills if `force: true`),
 * running the full security audit + lint gate per skill.
 */
export async function installOptionalPack(
  packId: string,
  opts?: {
    scope?: SkillInstallScope;
    dir?: string;
    cwd?: string;
    homeDir?: string;
    optionalDir?: string;
    force?: boolean;
    platform?: NodeJS.Platform;
    hasBin?: (bin: string) => boolean;
    allowWarnings?: boolean;
  },
): Promise<PackInstallResult> {
  const catalog = loadOptionalSkillCatalog(opts?.optionalDir);
  const found = findOptionalPack(packId, catalog);
  if (!found) {
    const valid = catalog.packs.map((p) => p.id).join(", ") || "none";
    return {
      ok: false,
      packId,
      installed: [],
      skipped: [],
      failed: [],
      error: `Unknown optional pack "${packId}". Available packs: ${valid}.`,
    };
  }

  const installed: PackInstallResult["installed"] = [];
  const skipped: PackInstallResult["skipped"] = [];
  const failed: PackInstallResult["failed"] = [];

  for (const { entry } of found.skills) {
    const elig = evaluateSkillEligibility(entry, {
      platform: opts?.platform,
      hasBin: opts?.hasBin,
    });
    if (!elig.eligible && !opts?.force) {
      skipped.push({ id: entry.id, reasons: elig.reasons });
      continue;
    }
    const res = await installAuditedSkill(entry.id, opts);
    if (res.ok && res.installedPath) {
      installed.push({
        id: res.skillName ?? entry.id,
        grade: res.audit?.grade ?? "A",
        path: res.installedPath,
      });
    } else {
      failed.push({ id: entry.id, error: res.error ?? "Install failed." });
    }
  }

  return {
    ok: failed.length === 0 && (installed.length > 0 || skipped.length > 0),
    packId: found.pack.id,
    installed,
    skipped,
    failed,
  };
}

export function removeOptionalPack(
  packId: string,
  opts?: { scope?: SkillInstallScope; dir?: string; cwd?: string; homeDir?: string; optionalDir?: string },
): { ok: boolean; removed: string[]; error?: string } {
  const catalog = loadOptionalSkillCatalog(opts?.optionalDir);
  const found = findOptionalPack(packId, catalog);
  if (!found) {
    return { ok: false, removed: [], error: `Unknown optional pack "${packId}".` };
  }
  const removed: string[] = [];
  for (const { entry } of found.skills) {
    if (removeInstalledSkill(entry.id, opts)) {
      removed.push(entry.id);
    }
  }
  return { ok: true, removed };
}

export function listInstalledProfileSkills(opts?: {
  dir?: string;
  cwd?: string;
  homeDir?: string;
}): Array<{
  name: string;
  scope: SkillInstallScope;
  path: string;
  grade: string;
}> {
  const out: Array<{ name: string; scope: SkillInstallScope; path: string; grade: string }> = [];
  const scopes: SkillInstallScope[] = opts?.cwd
    ? ["workspace", "global", "profile"]
    : opts?.homeDir
      ? ["global", "profile"]
      : ["profile", "workspace"];
  const seen = new Set<string>();
  for (const scope of scopes) {
    const root = resolveInstallRoot(scope, opts);
    if (!existsSync(root)) continue;
    try {
      for (const entry of readdirSync(root)) {
        const full = join(root, entry);
        if (seen.has(full)) continue;
        if (!existsSync(join(full, "SKILL.md"))) continue;
        seen.add(full);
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
  opts?: { scope?: SkillInstallScope; dir?: string; cwd?: string; homeDir?: string },
): boolean {
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!clean) return false;
  const scopes: SkillInstallScope[] = opts?.scope
    ? [opts.scope]
    : opts?.cwd
      ? ["workspace", "global", "profile"]
      : opts?.homeDir
        ? ["global", "profile"]
        : ["profile", "workspace"];
  for (const s of scopes) {
    const target = join(resolveInstallRoot(s, opts), clean);
    if (existsSync(target)) {
      rmSync(target, { recursive: true, force: true });
      return true;
    }
  }
  return false;
}

function formatCatalogOutput(opts: {
  dir?: string;
  cwd?: string;
  optionalDir?: string;
  platform?: NodeJS.Platform;
  hasBin?: (bin: string) => boolean;
  showAll?: boolean;
  packFilter?: string;
}): string {
  const catalog = loadOptionalSkillCatalog(opts.optionalDir);
  const installed = new Set(listInstalledProfileSkills(opts).map((s) => s.name));
  const env: SkillEligibilityEnv = { platform: opts.platform, hasBin: opts.hasBin };

  const packsToShow = opts.packFilter
    ? catalog.packs.filter((p) => p.id === opts.packFilter!.toLowerCase())
    : catalog.packs;

  if (packsToShow.length === 0) {
    return opts.packFilter
      ? `No optional pack named "${opts.packFilter}". Available packs: ${catalog.packs.map((p) => p.id).join(", ") || "none"}.`
      : "No Tier 2 optional skill catalog found.";
  }

  let hiddenCount = 0;
  const lines: string[] = [
    `📦 **Tier 2 Optional Skill Catalog (${catalog.skills.length} skills · ${catalog.packs.length} packs · Grade A)**`,
  ];

  for (const pack of packsToShow) {
    const packSkills = catalog.skills.filter((s) => s.pack === pack.id);
    const visibleLines: string[] = [];

    for (const s of packSkills) {
      const elig = evaluateSkillEligibility(s, env);
      const isInstalled = installed.has(s.id);
      if (!elig.eligible && !isInstalled && !opts.showAll) {
        hiddenCount += 1;
        continue;
      }
      const badge = isInstalled
        ? "✅ installed"
        : elig.eligible
          ? "● ready"
          : `⊘ ${elig.reasons.join("; ")}`;
      visibleLines.push(`  • \`${s.id}\` [${badge}] — ${s.tagline}`);
    }

    if (visibleLines.length > 0 || opts.showAll) {
      lines.push("", `**${pack.title}** (\`${pack.id}\`)`);
      if (visibleLines.length > 0) {
        lines.push(...visibleLines);
      } else {
        lines.push("  _(no skills matched current host filter)_");
      }
    }
  }

  if (hiddenCount > 0 && !opts.showAll) {
    lines.push(
      "",
      `_${hiddenCount} host-gated skill(s) hidden on this OS/PATH — pass \`--all\` to inspect everything._`,
    );
  }
  lines.push(
    "",
    "Install one: `aeolus skill install <id>` · Install pack: `aeolus skill pack install <pack>` · Remove: `aeolus skill rm <id>`",
  );
  return lines.join("\n");
}

export async function applySkillCommand(
  rawArg: string,
  opts?: {
    dir?: string;
    cwd?: string;
    homeDir?: string;
    optionalDir?: string;
    platform?: NodeJS.Platform;
    hasBin?: (bin: string) => boolean;
    fetchFn?: typeof fetch;
  },
): Promise<SkillCommandOutcome> {
  const trimmed = rawArg.trim();
  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (!trimmed || sub === "list" || sub === "ls") {
    const installed = listInstalledProfileSkills(opts);
    const catalog = loadOptionalSkillCatalog(opts?.optionalDir);
    const lines = [
      `🧩 **Audited Skills (${installed.length} installed · ${catalog.skills.length} Tier 2 optional across ${catalog.packs.length} packs · ${BUILTIN_SKILL_RECIPES.length} recipes)**`,
    ];
    if (installed.length === 0) {
      lines.push("No optional or custom skills installed yet.");
    } else {
      for (const s of installed) {
        lines.push(`• **${s.name}** (${s.scope} · Grade ${s.grade}) — \`${s.path}\``);
      }
    }
    lines.push(
      "",
      "Commands: `aeolus skill catalog [--all]` · `aeolus skill pack install <pack>` · `aeolus skill install <id|url|git:owner/repo[@ref]> [--scope workspace] [--force]` · `aeolus skill rm <name>`",
    );
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "catalog" || sub === "optional" || sub === "packs") {
    const showAll = /(?:^|\s)(?:--all|-a)(?:\s|$)/i.test(rest);
    const packMatch = rest.match(/(?:^|\s)--pack(?:=|\s+)([a-z0-9_-]+)/i);
    const positionalPack = rest
      .replace(/(?:^|\s)(?:--all|-a)\b/gi, "")
      .replace(/(?:^|\s)--pack(?:=|\s+)[a-z0-9_-]+/gi, "")
      .trim();
    const packFilter = packMatch?.[1] ?? (positionalPack || undefined);
    return {
      ok: true,
      message: formatCatalogOutput({
        ...opts,
        showAll,
        packFilter,
      }),
    };
  }

  if (sub === "recipes") {
    const lines = [
      "📦 **Pre-Audited Starter Skill Recipes (Grade A)**",
      ...BUILTIN_SKILL_RECIPES.map((r) => `• \`${r.id}\` — ${r.tagline}`),
      "",
      "Install any recipe with: `aeolus skill install <id>` (or run `aeolus skill catalog` for the 12 Tier 2 optional skills)",
    ];
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "pack") {
    const explicitScope = parseExplicitScope(rest);
    const force = /(?:^|\s)--force\b/i.test(rest);
    const allowWarnings = /(?:^|\s)--allow-warnings\b/i.test(rest);
    const cleaned = rest
      .replace(/(?:^|\s)--scope(?:=|\s+)(?:profile|workspace|global)\b/gi, "")
      .replace(/(?:^|\s)--force\b/gi, "")
      .replace(/(?:^|\s)--allow-warnings\b/gi, "")
      .trim();
    const [packActionRaw, packTarget] = cleaned.split(/\s+/);
    const packAction = (packActionRaw ?? "").toLowerCase();

    if (!packAction || packAction === "list" || packAction === "ls") {
      const catalog = loadOptionalSkillCatalog(opts?.optionalDir);
      const lines = [
        `📦 **Tier 2 Optional Skill Packs (${catalog.packs.length})**`,
        ...catalog.packs.map((p) => {
          const count = catalog.skills.filter((s) => s.pack === p.id).length;
          return `• \`${p.id}\` (${count} skills) — ${p.title}: ${p.description}`;
        }),
        "",
        "Run `aeolus skill catalog <pack>` or `aeolus skill pack install <pack>`.",
      ];
      return { ok: true, message: lines.join("\n") };
    }

    if (packAction === "install" || packAction === "add" || packAction === "enable") {
      if (!packTarget) {
        return {
          ok: false,
          message: "Usage: `aeolus skill pack install <pack> [--scope workspace|global|profile] [--force]`",
        };
      }
      const res = await installOptionalPack(packTarget, {
        ...opts,
        scope: explicitScope ?? resolveDefaultScope(opts),
        force,
        allowWarnings,
      });
      if (res.error) return { ok: false, message: `🛡 ${res.error}` };
      const lines = [`📦 **Pack \`${res.packId}\`**`];
      if (res.installed.length > 0) {
        lines.push(
          `✅ Installed (${res.installed.length}): ${res.installed.map((s) => `\`${s.id}\` (Grade ${s.grade})`).join(", ")}`,
        );
      }
      if (res.skipped.length > 0) {
        lines.push(
          `⊘ Skipped on this host (${res.skipped.length}): ${res.skipped.map((s) => `\`${s.id}\` (${s.reasons.join("; ")})`).join(", ")}`,
        );
      }
      if (res.failed.length > 0) {
        lines.push(
          `✖ Failed (${res.failed.length}): ${res.failed.map((s) => `\`${s.id}\` (${s.error})`).join(", ")}`,
        );
      }
      return {
        ok: res.failed.length === 0,
        mutated: res.installed.length > 0,
        message: lines.join("\n"),
      };
    }

    if (packAction === "rm" || packAction === "remove" || packAction === "disable") {
      if (!packTarget) return { ok: false, message: "Usage: `aeolus skill pack rm <pack>`" };
      const res = removeOptionalPack(packTarget, {
        ...opts,
        scope: explicitScope ?? undefined,
      });
      if (!res.ok) return { ok: false, message: res.error ?? `Failed to remove pack "${packTarget}".` };
      return res.removed.length > 0
        ? {
            ok: true,
            mutated: true,
            message: `🗑 Removed ${res.removed.length} skill(s) from pack \`${packTarget}\`: ${res.removed.map((s) => `\`${s}\``).join(", ")}`,
          }
        : { ok: false, message: `No installed skills from pack "${packTarget}" found.` };
    }

    return {
      ok: false,
      message: "Usage: `aeolus skill pack [list|install|rm] <pack> [--scope workspace|global|profile] [--force]`",
    };
  }

  if (sub === "install" || sub === "add" || sub === "enable") {
    const explicitScope = parseExplicitScope(rest);
    const allowWarnings = /(?:^|\s)--allow-warnings\b/i.test(rest);
    const force = /(?:^|\s)--force\b/i.test(rest);
    const target = rest
      .replace(/(?:^|\s)--scope(?:=|\s+)(?:profile|workspace|global)\b/gi, "")
      .replace(/(?:^|\s)--allow-warnings\b/gi, "")
      .replace(/(?:^|\s)--force\b/gi, "")
      .trim();
    if (!target) {
      return {
        ok: false,
        message:
          "Usage: `aeolus skill install <id|pack:<pack>|https-url|git:owner/repo[@ref]> [--scope workspace|global|profile] [--force]`",
      };
    }

    if (/^pack:/i.test(target)) {
      const packId = target.slice("pack:".length).trim();
      return applySkillCommand(
        `pack install ${packId}${explicitScope ? ` --scope ${explicitScope}` : ""}${force ? " --force" : ""}${allowWarnings ? " --allow-warnings" : ""}`,
        opts,
      );
    }

    const res = await installAuditedSkill(target, {
      ...opts,
      scope: explicitScope ?? resolveDefaultScope(opts),
      force,
      allowWarnings,
    });
    if (!res.ok) return { ok: false, message: `🛡 ${res.error}` };
    return {
      ok: true,
      mutated: true,
      message: `✅ Installed audited skill **${res.skillName}** (Security Grade **${res.audit?.grade ?? "A"}**) → \`${res.installedPath}\``,
    };
  }

  if (sub === "rm" || sub === "remove" || sub === "delete" || sub === "disable") {
    const explicitScope = parseExplicitScope(rest);
    const target = rest
      .replace(/(?:^|\s)--scope(?:=|\s+)(?:profile|workspace|global)\b/gi, "")
      .trim();
    if (!target) {
      return {
        ok: false,
        message: "Usage: `aeolus skill rm <name|pack:<pack>> [--scope workspace|global|profile]`",
      };
    }
    if (/^pack:/i.test(target)) {
      return applySkillCommand(
        `pack rm ${target.slice("pack:".length).trim()}${explicitScope ? ` --scope ${explicitScope}` : ""}`,
        opts,
      );
    }
    const removed = removeInstalledSkill(
      target,
      explicitScope ? { ...opts, scope: explicitScope } : opts,
    );
    return removed
      ? { ok: true, mutated: true, message: `🗑 Removed skill "${target}".` }
      : { ok: false, message: `No installed skill matching "${target}".` };
  }

  return {
    ok: false,
    message:
      "Unknown `skill` subcommand. Try `list`, `catalog [--all]`, `pack [list|install|rm] <pack>`, `recipes`, `install <target>`, or `rm <name>`.",
  };
}
