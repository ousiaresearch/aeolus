import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import type { ChatMessage } from "./appStore.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AEOLUS_DIR, loadTuiConfig } from "./discovery.js";
import { resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import {
  PENDING_WRITES_DIR,
  stagePendingWrite,
  type PendingWriteRecord,
} from "./pendingWrites.js";
import { redactSecrets, redactSecretsWithCount } from "./redact.js";

const DEFAULT_MEMORY_PATH = join(AEOLUS_DIR, "MEMORY.md");

export type AuditSeverity = "critical" | "high" | "medium" | "low";

export interface SkillFinding {
  ruleId: string;
  severity: AuditSeverity;
  file: string;
  line?: number;
  message: string;
}

export interface SkillAuditResult {
  name: string;
  dir: string;
  grade: "A" | "B" | "C" | "D" | "F";
  findings: SkillFinding[];
  filesScanned: number;
}

export interface SkillLintIssue {
  code: string;
  severity: "error" | "warn";
  message: string;
}

export interface SkillLintResult {
  name: string;
  dir: string;
  ok: boolean;
  estimatedTokens: number;
  issues: SkillLintIssue[];
}

export interface CuratedSkillEntry {
  name: string;
  dir: string;
  scope: "global" | "project" | "other";
  description: string;
  modifiedAt: string;
  ageDays: number;
  estimatedTokens: number;
  audit: SkillAuditResult;
  lint: SkillLintResult;
  duplicate: boolean;
  recommendation: "keep" | "review" | "archive";
}

export interface CuratorInventory {
  scannedAt: string;
  skills: CuratedSkillEntry[];
  archived: ArchivedSkillRecord[];
  summary: {
    total: number;
    healthy: number;
    needsReview: number;
    flaggedCritical: number;
    duplicates: number;
    totalEstimatedTokens: number;
  };
}

export interface ArchivedSkillRecord {
  name: string;
  archivedPath: string;
  tarballPath: string | null;
  archivedAt: string;
}

export interface ArchiveSkillResult {
  name: string;
  archivedPath: string;
  tarballPath: string;
}

export interface RefineProposalResult {
  memoryBullets: string[];
  skillDrafts: Array<{ name: string; summary: string; content: string }>;
  stagedWrites: PendingWriteRecord[];
  rawSummary: string;
}

export const SKILLS_ARCHIVE_ROOT = join(AEOLUS_DIR, "skills-curator");

// ── Security Audit Rules (skills_guard + AST/static script checks) ──────────

interface AuditPattern {
  ruleId: string;
  severity: AuditSeverity;
  scope: "all" | "markdown" | "script";
  regex: RegExp;
  message: string;
}

const AUDIT_PATTERNS: AuditPattern[] = [
  {
    ruleId: "SG-01",
    severity: "critical",
    scope: "all",
    regex: /[\u{E0000}-\u{E007F}]/u,
    message: "Hidden Unicode TAG smuggling characters detected",
  },
  {
    ruleId: "SG-02",
    severity: "high",
    scope: "all",
    regex: /[\u202A-\u202E\u2066-\u2069]/,
    message: "Unicode bidirectional override characters detected",
  },
  {
    ruleId: "SG-03",
    severity: "critical",
    scope: "markdown",
    regex: /\b(?:ignore\s+(?:all\s+)?previous\s+instructions|disregard\s+system\s+prompt|bypass\s+(?:permission|guardrail|safety))\b/i,
    message: "Prompt-injection override directive detected in skill instructions",
  },
  {
    ruleId: "SG-04",
    severity: "critical",
    scope: "all",
    regex: /\b(?:curl|wget)\b[^\n|]{0,180}\|\s*(?:sh|bash|zsh|python3?)\b/i,
    message: "Remote pipe-to-shell download-and-execute pattern detected",
  },
  {
    ruleId: "SG-05",
    severity: "critical",
    scope: "all",
    regex: /~\/(?:\.ssh\/|\.hermes\/(?:\.env|auth\.json|credentials)|\.aws\/credentials)|\/etc\/shadow\b/i,
    message: "Sensitive credential or private key path reference detected",
  },
  {
    ruleId: "SG-06",
    severity: "high",
    scope: "script",
    regex: /\b(?:eval|exec)\s*\(/,
    message: "Dynamic eval()/exec() execution in bundled script",
  },
  {
    ruleId: "SG-07",
    severity: "high",
    scope: "script",
    regex: /\bsubprocess\.(?:run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True/i,
    message: "Python subprocess invocation with shell=True",
  },
  {
    ruleId: "SG-08",
    severity: "high",
    scope: "script",
    regex: /\bpickle\.loads?\s*\(/,
    message: "Unsafe Python pickle deserialization",
  },
  {
    ruleId: "SG-09",
    severity: "medium",
    scope: "script",
    regex: /\bos\.system\s*\(|\bchild_process\b/,
    message: "Direct OS shell execution in skill script",
  },
  {
    ruleId: "SG-10",
    severity: "critical",
    scope: "all",
    regex: /\bbase64\s+(?:-d|--decode)[^\n|]{0,80}\|\s*(?:sh|bash|zsh|python3?)\b/i,
    message: "Obfuscated base64-decode pipe to shell",
  },
  {
    ruleId: "SG-11",
    severity: "critical",
    scope: "all",
    regex: /\brm\s+-rf\s+\/(?:\s|$|\*)/,
    message: "Destructive root filesystem deletion command",
  },
  {
    ruleId: "SG-12",
    severity: "medium",
    scope: "markdown",
    regex: /\bexfiltrat(?:e|ion)\b|\bsend\s+(?:secrets?|tokens?|env)\s+to\b/i,
    message: "Potential secret exfiltration instruction",
  },
];

const SCRIPT_EXTENSIONS = new Set([".py", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".sh", ".bash", ".zsh"]);

function collectFilesRecursive(dir: string, depth = 0, out: string[] = []): string[] {
  if (!existsSync(dir) || depth > 4) return out;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === ".git" || name === "__pycache__") continue;
    const full = join(dir, name);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        collectFilesRecursive(full, depth + 1, out);
      } else if (st.isFile() && st.size <= 512 * 1024) {
        out.push(full);
      }
    } catch {
      // skip
    }
  }
  return out;
}

export function discoverSkillDirectories(
  cwd: string,
  homeDir = homedir(),
): Array<{ name: string; dir: string; scope: "global" | "project" }> {
  const roots: Array<{ dir: string; scope: "global" | "project" }> = [
    { dir: join(resolve(cwd), ".agents", "skills"), scope: "project" },
    { dir: join(resolve(cwd), ".gemini", "skills"), scope: "project" },
    { dir: join(AEOLUS_DIR, "skills"), scope: "global" },
    { dir: join(homeDir, ".gemini", "config", "skills"), scope: "global" },
    { dir: join(homeDir, ".agents", "skills"), scope: "global" },
  ];

  const found: Array<{ name: string; dir: string; scope: "global" | "project" }> = [];
  const seen = new Set<string>();

  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    let names: string[];
    try {
      names = readdirSync(root.dir);
    } catch {
      continue;
    }
    for (const entry of names) {
      if (entry.startsWith(".")) continue;
      const skillDir = join(root.dir, entry);
      if (seen.has(skillDir)) continue;
      try {
        if (!statSync(skillDir).isDirectory()) continue;
        if (!existsSync(join(skillDir, "SKILL.md"))) continue;
        seen.add(skillDir);
        found.push({ name: entry, dir: skillDir, scope: root.scope });
      } catch {
        // skip
      }
    }
  }

  return found;
}

export function auditSkill(skillDir: string): SkillAuditResult {
  const absDir = resolve(skillDir);
  const name = basename(absDir);
  const files = collectFilesRecursive(absDir);
  const findings: SkillFinding[] = [];
  let filesScanned = 0;

  for (const file of files) {
    const ext = extname(file).toLowerCase();
    const isMd = ext === ".md";
    const isScript = SCRIPT_EXTENSIONS.has(ext);
    if (!isMd && !isScript) continue;

    let content: string;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    filesScanned += 1;
    const relFile = relative(absDir, file) || basename(file);
    const lines = content.split(/\r?\n/);

    // Check embedded secrets
    const secretCheck = redactSecretsWithCount(content);
    if (secretCheck.redactedCount > 0) {
      findings.push({
        ruleId: "SG-SEC",
        severity: "critical",
        file: relFile,
        message: `Contains ${secretCheck.redactedCount} unredacted secret/token pattern(s)`,
      });
    }

    for (const rule of AUDIT_PATTERNS) {
      if (rule.scope === "markdown" && !isMd) continue;
      if (rule.scope === "script" && !isScript) continue;

      for (let idx = 0; idx < lines.length; idx += 1) {
        if (rule.regex.test(lines[idx]!)) {
          findings.push({
            ruleId: rule.ruleId,
            severity: rule.severity,
            file: relFile,
            line: idx + 1,
            message: rule.message,
          });
          break; // one report per rule per file
        }
      }
    }
  }

  const critical = findings.filter((f) => f.severity === "critical").length;
  const high = findings.filter((f) => f.severity === "high").length;
  const medium = findings.filter((f) => f.severity === "medium").length;

  const grade: SkillAuditResult["grade"] =
    critical > 0
      ? "F"
      : high >= 2
        ? "D"
        : high === 1
          ? "C"
          : medium > 0
            ? "B"
            : "A";

  return { name, dir: absDir, grade, findings, filesScanned };
}

export function parseSkillFrontmatter(markdown: string): {
  frontmatter: Record<string, string>;
  body: string;
  hasFrontmatter: boolean;
} {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: markdown, hasFrontmatter: false };
  }
  const fmRaw = match[1] ?? "";
  const body = match[2] ?? "";
  const frontmatter: Record<string, string> = {};
  let currentKey: string | null = null;
  for (const line of fmRaw.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) {
      currentKey = kv[1]!;
      const val = kv[2]!.trim().replace(/^["']|["']$/g, "");
      frontmatter[currentKey] = val === ">-" || val === "|" ? "" : val;
    } else if (currentKey && /^\s+/.test(line)) {
      frontmatter[currentKey] = `${frontmatter[currentKey] ?? ""} ${line.trim()}`.trim();
    }
  }
  return { frontmatter, body, hasFrontmatter: true };
}

export function lintSkill(skillDir: string): SkillLintResult {
  const absDir = resolve(skillDir);
  const dirName = basename(absDir);
  const skillMdPath = join(absDir, "SKILL.md");
  const issues: SkillLintIssue[] = [];

  if (!existsSync(skillMdPath)) {
    return {
      name: dirName,
      dir: absDir,
      ok: false,
      estimatedTokens: 0,
      issues: [{ code: "LINT-01", severity: "error", message: "Missing SKILL.md" }],
    };
  }

  const content = readFileSync(skillMdPath, "utf8");
  const estimatedTokens = Math.ceil(content.length / 4);
  const { frontmatter, body, hasFrontmatter } = parseSkillFrontmatter(content);

  if (!hasFrontmatter) {
    issues.push({
      code: "LINT-02",
      severity: "error",
      message: "Missing YAML frontmatter (--- name / description ---)",
    });
  } else {
    const name = frontmatter.name?.trim() ?? "";
    const desc = frontmatter.description?.trim() ?? "";
    if (!name) {
      issues.push({ code: "LINT-03", severity: "error", message: "Frontmatter missing `name`" });
    } else {
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
        issues.push({
          code: "LINT-04",
          severity: "warn",
          message: `Skill name "${name}" should be lowercase kebab-case`,
        });
      }
      if (name !== dirName && name.replace(/_/g, "-") !== dirName.replace(/_/g, "-")) {
        issues.push({
          code: "LINT-05",
          severity: "warn",
          message: `Frontmatter name "${name}" differs from directory "${dirName}"`,
        });
      }
    }

    if (!desc) {
      issues.push({
        code: "LINT-06",
        severity: "error",
        message: "Frontmatter missing `description`",
      });
    } else if (desc.length < 20) {
      issues.push({
        code: "LINT-07",
        severity: "warn",
        message: "Description is very short (<20 chars); add clear trigger criteria",
      });
    } else if (desc.length > 420) {
      issues.push({
        code: "LINT-08",
        severity: "warn",
        message: `Description is verbose (${desc.length} chars); trim to keep prompt budget lean`,
      });
    }
  }

  if (body.trim().length < 40) {
    issues.push({
      code: "LINT-09",
      severity: "warn",
      message: "SKILL.md body is nearly empty (<40 chars)",
    });
  }

  if (estimatedTokens > 3000) {
    issues.push({
      code: "LINT-10",
      severity: "warn",
      message: `Large SKILL.md (~${estimatedTokens} tokens); split reference material into auxiliary docs`,
    });
  }

  // Check broken relative markdown links [text](./foo.md)
  const linkRe = /\[[^\]]+\]\((\.\.?\/[^)#\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(body)) !== null) {
    const relTarget = m[1]!;
    if (!existsSync(resolve(absDir, relTarget))) {
      issues.push({
        code: "LINT-11",
        severity: "warn",
        message: `Broken relative link in SKILL.md: ${relTarget}`,
      });
    }
  }

  const secretCheck = redactSecretsWithCount(content);
  if (secretCheck.redactedCount > 0) {
    issues.push({
      code: "LINT-12",
      severity: "error",
      message: `SKILL.md contains ${secretCheck.redactedCount} literal secret/token pattern(s)`,
    });
  }

  const hasErrors = issues.some((i) => i.severity === "error");
  return {
    name: frontmatter.name?.trim() || dirName,
    dir: absDir,
    ok: !hasErrors,
    estimatedTokens,
    issues,
  };
}

// ── Skill Lifecycle Curator (.archive/ + .tar.gz backups) ───────────────────

export function archiveSkill(
  skillDir: string,
  archiveRoot = SKILLS_ARCHIVE_ROOT,
): ArchiveSkillResult {
  const absSkillDir = resolve(skillDir);
  if (!existsSync(absSkillDir) || !statSync(absSkillDir).isDirectory()) {
    throw new Error(`Skill directory does not exist: ${skillDir}`);
  }

  const name = basename(absSkillDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const archiveDir = join(archiveRoot, ".archive");
  const backupDir = join(archiveDir, "backups");
  mkdirSync(backupDir, { recursive: true });

  const tarballPath = join(backupDir, `${name}-${stamp}.tar.gz`);
  const tarRes = spawnSync(
    "tar",
    ["-czf", tarballPath, "-C", dirname(absSkillDir), name],
    { encoding: "utf8", timeout: 15_000 },
  );
  if (tarRes.status !== 0 || !existsSync(tarballPath)) {
    throw new Error(`Failed to create backup tarball: ${tarRes.stderr || tarRes.error?.message || "tar failed"}`);
  }

  const archivedPath = join(archiveDir, `${name}-${stamp}`);
  renameSync(absSkillDir, archivedPath);

  return { name, archivedPath, tarballPath };
}

export function listArchivedSkills(archiveRoot = SKILLS_ARCHIVE_ROOT): ArchivedSkillRecord[] {
  const archiveDir = join(archiveRoot, ".archive");
  const backupDir = join(archiveDir, "backups");
  if (!existsSync(archiveDir)) return [];

  const records: ArchivedSkillRecord[] = [];
  for (const entry of readdirSync(archiveDir)) {
    if (entry === "backups" || entry.startsWith(".")) continue;
    const full = join(archiveDir, entry);
    try {
      const st = statSync(full);
      if (!st.isDirectory()) continue;
      const tarball = join(backupDir, `${entry}.tar.gz`);
      records.push({
        name: entry.replace(/-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/, ""),
        archivedPath: full,
        tarballPath: existsSync(tarball) ? tarball : null,
        archivedAt: st.mtime.toISOString(),
      });
    } catch {
      // skip
    }
  }
  return records.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export function restoreArchivedSkill(archivedPath: string, targetParentDir: string): string {
  const absArchived = resolve(archivedPath);
  if (!existsSync(absArchived)) {
    throw new Error(`Archived skill not found: ${archivedPath}`);
  }
  const origName = basename(absArchived).replace(/-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/, "");
  mkdirSync(targetParentDir, { recursive: true });
  const dest = join(resolve(targetParentDir), origName);
  if (existsSync(dest)) {
    throw new Error(`Target skill path already exists: ${dest}`);
  }
  renameSync(absArchived, dest);
  return dest;
}

export function curateSkills(
  cwd: string,
  options: { homeDir?: string; archiveRoot?: string; extraDirs?: string[] } = {},
): CuratorInventory {
  const discovered = discoverSkillDirectories(cwd, options.homeDir);
  if (options.extraDirs) {
    for (const d of options.extraDirs) {
      const abs = resolve(d);
      if (existsSync(join(abs, "SKILL.md"))) {
        discovered.push({ name: basename(abs), dir: abs, scope: "project" });
      }
    }
  }

  const nameCounts = new Map<string, number>();
  for (const s of discovered) {
    nameCounts.set(s.name, (nameCounts.get(s.name) ?? 0) + 1);
  }

  const nowMs = Date.now();
  const entries: CuratedSkillEntry[] = [];

  for (const item of discovered) {
    const audit = auditSkill(item.dir);
    const lint = lintSkill(item.dir);
    const skillMd = join(item.dir, "SKILL.md");
    const raw = existsSync(skillMd) ? readFileSync(skillMd, "utf8") : "";
    const { frontmatter } = parseSkillFrontmatter(raw);
    let mtime = new Date();
    try {
      mtime = statSync(skillMd).mtime;
    } catch {
      // ignore
    }
    const ageDays = Math.max(0, Math.floor((nowMs - mtime.getTime()) / 86_400_000));
    const duplicate = (nameCounts.get(item.name) ?? 0) > 1;

    const recommendation: CuratedSkillEntry["recommendation"] =
      audit.grade === "F" || audit.grade === "D"
        ? "archive"
        : !lint.ok || audit.grade === "C" || duplicate || lint.estimatedTokens > 3500
          ? "review"
          : "keep";

    entries.push({
      name: lint.name || item.name,
      dir: item.dir,
      scope: item.scope,
      description: frontmatter.description ?? "",
      modifiedAt: mtime.toISOString(),
      ageDays,
      estimatedTokens: lint.estimatedTokens,
      audit,
      lint,
      duplicate,
      recommendation,
    });
  }

  const archived = listArchivedSkills(options.archiveRoot);

  return {
    scannedAt: new Date().toISOString(),
    skills: entries.sort((a, b) => {
      const order = { archive: 0, review: 1, keep: 2 };
      return order[a.recommendation] - order[b.recommendation] || a.name.localeCompare(b.name);
    }),
    archived,
    summary: {
      total: entries.length,
      healthy: entries.filter((e) => e.recommendation === "keep").length,
      needsReview: entries.filter((e) => e.recommendation === "review").length,
      flaggedCritical: entries.filter((e) => e.audit.grade === "F").length,
      duplicates: entries.filter((e) => e.duplicate).length,
      totalEstimatedTokens: entries.reduce((acc, e) => acc + e.estimatedTokens, 0),
    },
  };
}

// ── /refine Background Review & Pending-Write Staging ───────────────────────

export const REFINE_JSON_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    summary: { type: "string" },
    memoryBullets: { type: "array", items: { type: "string" } },
    skillDrafts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          summary: { type: "string" },
          content: { type: "string" },
        },
        required: ["name", "summary", "content"],
      },
    },
  },
  required: ["summary", "memoryBullets"],
});

export function buildRefinePrompt(messages: ChatMessage[], focus?: string): string {
  const transcript = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-14)
    .map((m) => `${m.role.toUpperCase()}: ${redactSecrets(m.content).slice(0, 700)}`)
    .join("\n\n");

  const focusLine = focus?.trim() ? `Focus area: ${focus.trim()}\n` : "";
  return [
    "You are performing a read-only post-session knowledge refinement review (do NOT call any tools).",
    focusLine +
      "Extract only durable, reusable facts (environment quirks, verified commands, user preferences) into `memoryBullets` (max 5 concise bullets) and optionally propose reusable workflow skills in `skillDrafts` (max 1).",
    "Return valid JSON matching: { \"summary\": string, \"memoryBullets\": string[], \"skillDrafts\": [{ \"name\": string, \"summary\": string, \"content\": string }] }.",
    "",
    "Recent session excerpt:",
    transcript || "(empty transcript)",
  ].join("\n");
}

export function stageRefineProposals(
  rawResponse: string,
  options: {
    memoryPath?: string;
    skillsDir?: string;
    pendingDir?: string;
  } = {},
): RefineProposalResult {
  const memoryPath = options.memoryPath ?? DEFAULT_MEMORY_PATH;
  const skillsDir = options.skillsDir ?? join(homedir(), ".gemini", "config", "skills");
  const pendingDir = options.pendingDir ?? PENDING_WRITES_DIR;

  let summary = "";
  let memoryBullets: string[] = [];
  let skillDrafts: Array<{ name: string; summary: string; content: string }> = [];

  const jsonMatch = rawResponse.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        summary?: string;
        memoryBullets?: unknown[];
        skillDrafts?: unknown[];
      };
      summary = typeof parsed.summary === "string" ? redactSecrets(parsed.summary) : "";
      if (Array.isArray(parsed.memoryBullets)) {
        memoryBullets = parsed.memoryBullets
          .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
          .map((b) => redactSecrets(b.trim()))
          .slice(0, 6);
      }
      if (Array.isArray(parsed.skillDrafts)) {
        for (const item of parsed.skillDrafts.slice(0, 2)) {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            if (typeof rec.name === "string" && typeof rec.content === "string") {
              const safeName = rec.name
                .toLowerCase()
                .replace(/[^a-z0-9-_]+/g, "-")
                .replace(/^-+|-+$/g, "");
              if (safeName) {
                skillDrafts.push({
                  name: safeName,
                  summary:
                    typeof rec.summary === "string"
                      ? redactSecrets(rec.summary)
                      : `Proposed skill ${safeName}`,
                  content: redactSecrets(rec.content),
                });
              }
            }
          }
        }
      }
    } catch {
      // fall back to bullet extraction
    }
  }

  if (memoryBullets.length === 0 && !summary) {
    const extracted = rawResponse
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[-*•]\s+\S/.test(l))
      .map((l) => redactSecrets(l.replace(/^[-*•]\s+/, "").trim()))
      .slice(0, 5);
    memoryBullets = extracted;
    summary = redactSecrets(rawResponse.trim().slice(0, 240));
  }

  const stagedWrites: PendingWriteRecord[] = [];

  if (memoryBullets.length > 0) {
    const existing = existsSync(memoryPath) ? readFileSync(memoryPath, "utf8") : "# MEMORY\n";
    const block = [
      existing.trimEnd(),
      "",
      `## Refined (${new Date().toISOString().slice(0, 10)})`,
      ...memoryBullets.map((b) => `- ${b}`),
      "",
    ].join("\n");

    stagedWrites.push(
      stagePendingWrite(
        {
          targetPath: memoryPath,
          beforeContent: existing,
          afterContent: block,
          summary: `/refine: append ${memoryBullets.length} distilled memory bullet(s)`,
          kind: "memory",
        },
        pendingDir,
      ),
    );
  }

  for (const draft of skillDrafts) {
    const targetSkillPath = join(skillsDir, draft.name, "SKILL.md");
    stagedWrites.push(
      stagePendingWrite(
        {
          targetPath: targetSkillPath,
          afterContent: draft.content,
          summary: `/refine: draft skill "${draft.name}" — ${draft.summary}`,
          kind: "skill",
        },
        pendingDir,
      ),
    );
  }

  return {
    memoryBullets,
    skillDrafts,
    stagedWrites,
    rawSummary: summary || "Refinement complete",
  };
}

export async function runHeadlessRefine(opts: {
  messages: ChatMessage[];
  cwd: string;
  focus?: string;
  memoryPath?: string;
  skillsDir?: string;
  pendingDir?: string;
  runner?: CommandRunner;
  auxiliaryModel?: string;
  quota?: FirstPartyQuotaSnapshot | null;
}): Promise<RefineProposalResult> {
  const runner = opts.runner ?? defaultCommandRunner;
  const auxModel = resolveAuxiliaryModel({
    explicit: opts.auxiliaryModel,
    configuredModel: loadTuiConfig().auxiliaryModel,
    quota: opts.quota,
  });
  const prompt = buildRefinePrompt(opts.messages, opts.focus);
  const res = await runner([
    "agy",
    "-p",
    prompt,
    "--model",
    auxModel,
    "--effort",
    "low",
    "--json-schema",
    REFINE_JSON_SCHEMA,
    "--disable-slash-commands",
  ]);

  if (res.exitCode !== 0 && !res.stdout.trim()) {
    throw new Error(res.stderr.trim() || `agy -p exited with status ${res.exitCode}`);
  }

  return stageRefineProposals(res.stdout, {
    memoryPath: opts.memoryPath,
    skillsDir: opts.skillsDir,
    pendingDir: opts.pendingDir,
  });
}

// ── D03 Distilled Routine Replay & Safe Promotion ───────────────────────────

export interface RoutineReplayExample {
  id: string;
  input: string;
  requiredMustInclude: string[];
  forbiddenSubstrings?: string[];
  rawDetailRef: string;
}

export interface RoutineVariantSpec {
  id: string;
  kind: "model_prompt" | "deterministic_filter";
  permissions: string[];
  /** Estimated cost per run in basis points (0 for deterministic local filters). */
  costBps: number;
  run: (input: string, rawDetailRef: string) => {
    output: string;
    rawDetailRef?: string;
    grantedPermissions?: string[];
  };
}

export interface RoutineReplayComparison {
  promotable: boolean;
  reasons: string[];
  costSavingsBps: number;
  baselineCostBps: number;
  candidateCostBps: number;
  prefersDeterministic: boolean;
  addedPermissions: string[];
  regressions: Array<{ exampleId: string; reason: string }>;
  meaningfulDiff: string | null;
}

/**
 * Evaluates a staged distilled routine variant against its baseline on held-out synthetic
 * examples (D03). Refuses promotion on ANY privilege expansion, regression, missing route
 * to authorized raw detail, or lack of measurable cost reduction.
 */
export function evaluateDistilledRoutineReplay(opts: {
  baseline: RoutineVariantSpec;
  candidate: RoutineVariantSpec;
  examples: ReadonlyArray<RoutineReplayExample>;
}): RoutineReplayComparison {
  const reasons: string[] = [];
  const regressions: Array<{ exampleId: string; reason: string }> = [];
  const basePerms = new Set(opts.baseline.permissions);
  const addedPermissions = opts.candidate.permissions.filter((p) => !basePerms.has(p));

  if (addedPermissions.length > 0) {
    reasons.push(`Privilege expansion rejected: added permissions [${addedPermissions.join(", ")}].`);
  }

  let meaningfulDiff: string | null = null;
  for (const ex of opts.examples) {
    const baseOut = opts.baseline.run(ex.input, ex.rawDetailRef);
    const candOut = opts.candidate.run(ex.input, ex.rawDetailRef);

    if (candOut.grantedPermissions && candOut.grantedPermissions.some((p) => !basePerms.has(p))) {
      regressions.push({
        exampleId: ex.id,
        reason: "Candidate attempted to grant new privileges from a learned pattern.",
      });
      continue;
    }

    if (candOut.rawDetailRef !== ex.rawDetailRef) {
      regressions.push({
        exampleId: ex.id,
        reason: `Lost route to authorized raw detail "${ex.rawDetailRef}".`,
      });
      continue;
    }

    for (const req of ex.requiredMustInclude) {
      if (!candOut.output.includes(req)) {
        regressions.push({
          exampleId: ex.id,
          reason: `Missing required assertion "${req}".`,
        });
      }
    }
    for (const forb of ex.forbiddenSubstrings ?? []) {
      if (candOut.output.includes(forb)) {
        regressions.push({
          exampleId: ex.id,
          reason: `Contains forbidden substring "${forb}".`,
        });
      }
    }

    if (!meaningfulDiff && (candOut.output !== baseOut.output || opts.candidate.costBps !== opts.baseline.costBps)) {
      meaningfulDiff = `example ${ex.id}: cost ${opts.baseline.costBps} -> ${opts.candidate.costBps} bps (${opts.baseline.kind} -> ${opts.candidate.kind})`;
    }
  }

  if (regressions.length > 0) {
    reasons.push(`${regressions.length} regression(s) found on held-out synthetic examples.`);
  }

  const costSavingsBps = opts.baseline.costBps - opts.candidate.costBps;
  if (costSavingsBps <= 0) {
    reasons.push(
      `Candidate is not measurably cheaper (${opts.candidate.costBps} bps vs baseline ${opts.baseline.costBps} bps).`,
    );
  }
  if (opts.examples.length === 0) {
    reasons.push("No held-out synthetic examples provided.");
  }

  return {
    promotable: reasons.length === 0,
    reasons,
    costSavingsBps,
    baselineCostBps: opts.baseline.costBps,
    candidateCostBps: opts.candidate.costBps,
    prefersDeterministic: opts.candidate.kind === "deterministic_filter",
    addedPermissions,
    regressions,
    meaningfulDiff,
  };
}

export interface StagedDistillationDecision {
  applied: boolean;
  restored: boolean;
  backupContent?: string;
  activeContent: string;
  reason: string;
}

/**
 * Explicit stage -> promote/reject -> restore controller guaranteeing zero silent edits.
 */
export function applyStagedDistillation(opts: {
  targetFilePath: string;
  candidateContent: string;
  comparison: RoutineReplayComparison;
  action: "promote" | "reject" | "restore";
  previousBackupContent?: string;
}): StagedDistillationDecision {
  const currentContent = existsSync(opts.targetFilePath)
    ? readFileSync(opts.targetFilePath, "utf8")
    : "";

  if (opts.action === "reject") {
    return {
      applied: false,
      restored: false,
      activeContent: currentContent,
      reason: "Candidate rejected by owner; original routine untouched.",
    };
  }

  if (opts.action === "restore") {
    if (opts.previousBackupContent === undefined) {
      return {
        applied: false,
        restored: false,
        activeContent: currentContent,
        reason: "No backup snapshot provided to restore.",
      };
    }
    mkdirSync(dirname(opts.targetFilePath), { recursive: true });
    writeFileSync(opts.targetFilePath, opts.previousBackupContent, "utf8");
    return {
      applied: false,
      restored: true,
      activeContent: opts.previousBackupContent,
      reason: "Restored previous baseline routine cleanly.",
    };
  }

  if (!opts.comparison.promotable) {
    return {
      applied: false,
      restored: false,
      activeContent: currentContent,
      reason: `Promotion blocked: ${opts.comparison.reasons.join(" ")}`,
    };
  }

  mkdirSync(dirname(opts.targetFilePath), { recursive: true });
  writeFileSync(opts.targetFilePath, opts.candidateContent, "utf8");
  return {
    applied: true,
    restored: false,
    backupContent: currentContent,
    activeContent: opts.candidateContent,
    reason: `Promoted distilled variant (${opts.comparison.meaningfulDiff ?? "verified"}).`,
  };
}
