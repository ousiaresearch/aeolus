import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AGY_TUI_DIR } from "./discovery.js";

export interface CheckpointEntry {
  id: string;
  sha: string;
  shortSha: string;
  label: string;
  turnIndex: number;
  createdAt: string;
  changedFiles: number;
}

export interface DiffFileSummary {
  path: string;
  added: number;
  removed: number;
  diff: string;
}

export interface SessionDiffSnapshot {
  baseLabel: string;
  files: DiffFileSummary[];
  unifiedDiff: string;
  totalAdded: number;
  totalRemoved: number;
}

export const CHECKPOINTS_STORE_DIR = join(AGY_TUI_DIR, "checkpoints", "store");

const SHADOW_EXCLUDES = [
  ".git/",
  "node_modules/",
  "dist/",
  "build/",
  ".next/",
  "target/",
  ".venv/",
  "__pycache__/",
  "*.log",
  ".DS_Store",
];

function shadowRepoPath(cwd: string, storeRoot = CHECKPOINTS_STORE_DIR): string {
  const hash = createHash("sha256").update(resolve(cwd)).digest("hex").slice(0, 16);
  return join(storeRoot, `${hash}.git`);
}

function runGit(
  args: string[],
  opts: { cwd: string; gitDir?: string; workTree?: string },
): { ok: boolean; stdout: string; stderr: string; code: number } {
  const env: Record<string, string | undefined> = {
    ...process.env,
    GIT_AUTHOR_NAME: "agy-tui checkpoint",
    GIT_AUTHOR_EMAIL: "checkpoint@agy-tui.local",
    GIT_COMMITTER_NAME: "agy-tui checkpoint",
    GIT_COMMITTER_EMAIL: "checkpoint@agy-tui.local",
  };
  if (opts.gitDir) env.GIT_DIR = opts.gitDir;
  if (opts.workTree) env.GIT_WORK_TREE = opts.workTree;

  const proc = Bun.spawnSync(["git", ...args], {
    cwd: opts.cwd,
    env: env as Record<string, string>,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    ok: proc.exitCode === 0,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
    code: proc.exitCode,
  };
}

function ensureShadowRepo(cwd: string, storeRoot = CHECKPOINTS_STORE_DIR): string | null {
  const repoDir = shadowRepoPath(cwd, storeRoot);
  if (!existsSync(repoDir)) {
    mkdirSync(repoDir, { recursive: true });
    const init = runGit(["init", "--bare", repoDir], { cwd });
    if (!init.ok) return null;
    const excludeFile = join(repoDir, "info", "exclude");
    try {
      mkdirSync(join(repoDir, "info"), { recursive: true });
      writeFileSync(excludeFile, SHADOW_EXCLUDES.join("\n") + "\n", "utf8");
    } catch {
      // non-fatal
    }
  }
  return repoDir;
}

/**
 * Captures a shadow-git checkpoint of `cwd` without touching the repo's real `.git/`.
 */
export function captureCheckpoint(
  cwd: string,
  label: string,
  turnIndex: number,
  storeRoot = CHECKPOINTS_STORE_DIR,
): CheckpointEntry | null {
  const absCwd = resolve(cwd);
  const gitDir = ensureShadowRepo(absCwd, storeRoot);
  if (!gitDir) return null;

  const add = runGit(["add", "-A", "--", "."], { cwd: absCwd, gitDir, workTree: absCwd });
  if (!add.ok) return null;

  const status = runGit(["status", "--porcelain"], { cwd: absCwd, gitDir, workTree: absCwd });
  const changedFiles = status.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean).length;

  const cleanLabel = label.replace(/\s+/g, " ").trim().slice(0, 72) || `Turn ${turnIndex}`;
  const commitMsg = `[turn:${turnIndex}] ${cleanLabel}`;
  const commit = runGit(["commit", "--allow-empty", "-m", commitMsg], {
    cwd: absCwd,
    gitDir,
    workTree: absCwd,
  });
  if (!commit.ok) return null;

  const rev = runGit(["rev-parse", "HEAD"], { cwd: absCwd, gitDir, workTree: absCwd });
  const sha = rev.stdout.trim();
  if (!sha) return null;

  return {
    id: `cp_${sha.slice(0, 8)}`,
    sha,
    shortSha: sha.slice(0, 8),
    label: cleanLabel,
    turnIndex,
    createdAt: new Date().toISOString(),
    changedFiles,
  };
}

export function listCheckpoints(
  cwd: string,
  limit = 20,
  storeRoot = CHECKPOINTS_STORE_DIR,
): CheckpointEntry[] {
  const absCwd = resolve(cwd);
  const gitDir = shadowRepoPath(absCwd, storeRoot);
  if (!existsSync(gitDir)) return [];

  const log = runGit(
    ["log", `-n`, String(limit), "--pretty=format:%H%x1f%aI%x1f%s"],
    { cwd: absCwd, gitDir, workTree: absCwd },
  );
  if (!log.ok || !log.stdout.trim()) return [];

  const entries: CheckpointEntry[] = [];
  for (const line of log.stdout.trim().split("\n")) {
    const [sha, createdAt, subject] = line.split("\x1f");
    if (!sha) continue;
    const m = subject?.match(/^\[turn:(\d+)\]\s*(.*)$/);
    const turnIndex = m ? Number.parseInt(m[1], 10) : 0;
    const label = m ? m[2] : (subject ?? "checkpoint");
    entries.push({
      id: `cp_${sha.slice(0, 8)}`,
      sha,
      shortSha: sha.slice(0, 8),
      label,
      turnIndex,
      createdAt: createdAt ?? "",
      changedFiles: 0,
    });
  }
  return entries;
}

/**
 * Restores workspace files to a prior shadow-git checkpoint (by sha, shortSha, or 1-based index).
 */
export function rollbackToCheckpoint(
  cwd: string,
  targetRef: string,
  storeRoot = CHECKPOINTS_STORE_DIR,
): { ok: boolean; restoredSha?: string; label?: string; error?: string } {
  const absCwd = resolve(cwd);
  const gitDir = shadowRepoPath(absCwd, storeRoot);
  if (!existsSync(gitDir)) {
    return { ok: false, error: "No shadow-git checkpoints recorded for this workspace yet." };
  }

  const all = listCheckpoints(absCwd, 50, storeRoot);
  if (all.length === 0) {
    return { ok: false, error: "No shadow-git checkpoints found." };
  }

  let match: CheckpointEntry | undefined;
  const trimmed = targetRef.trim();
  if (!trimmed || trimmed === "last" || trimmed === "prev") {
    match = all[0];
  } else if (/^\d+$/.test(trimmed)) {
    const idx = Number.parseInt(trimmed, 10) - 1;
    match = all[idx];
  } else {
    match = all.find(
      (c) =>
        c.sha === trimmed ||
        c.shortSha === trimmed ||
        c.id === trimmed ||
        c.sha.startsWith(trimmed),
    );
  }

  if (!match) {
    return { ok: false, error: `Checkpoint not found: ${targetRef}` };
  }

  // Restore tracked tree at target checkpoint
  const checkout = runGit(["checkout", match.sha, "--", "."], {
    cwd: absCwd,
    gitDir,
    workTree: absCwd,
  });
  if (!checkout.ok) {
    return { ok: false, error: checkout.stderr.trim() || "Shadow-git checkout failed" };
  }

  // Remove files created after the target checkpoint (never touches .git or excluded dirs)
  runGit(["clean", "-fd"], { cwd: absCwd, gitDir, workTree: absCwd });

  return {
    ok: true,
    restoredSha: match.shortSha,
    label: match.label,
  };
}

function parseUnifiedDiffByFile(unified: string): DiffFileSummary[] {
  if (!unified.trim()) return [];
  const chunks = unified.split(/(?=^diff --git )/m).filter((c) => c.trim().length > 0);
  const files: DiffFileSummary[] = [];
  for (const chunk of chunks) {
    const headerMatch = chunk.match(/^diff --git a\/(.+?) b\/(.+?)$/m);
    const path = headerMatch ? headerMatch[2] : "unknown";
    let added = 0;
    let removed = 0;
    for (const line of chunk.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) added += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) removed += 1;
    }
    files.push({ path, added, removed, diff: chunk.trimEnd() });
  }
  return files;
}

/**
 * Computes a live session diff (prefers shadow-git against baseSha if available, falls back to real git diff HEAD).
 */
export function getSessionDiff(
  cwd: string,
  baseSha?: string,
  storeRoot = CHECKPOINTS_STORE_DIR,
): SessionDiffSnapshot {
  const absCwd = resolve(cwd);
  const gitDir = shadowRepoPath(absCwd, storeRoot);

  // Prefer real git diff if workspace is a git repo and no shadow baseSha requested
  if (!baseSha && existsSync(join(absCwd, ".git"))) {
    const res = runGit(["diff", "HEAD"], { cwd: absCwd });
    if (res.ok && res.stdout.trim()) {
      const files = parseUnifiedDiffByFile(res.stdout);
      return {
        baseLabel: "git HEAD",
        files,
        unifiedDiff: res.stdout,
        totalAdded: files.reduce((s, f) => s + f.added, 0),
        totalRemoved: files.reduce((s, f) => s + f.removed, 0),
      };
    }
  }

  if (existsSync(gitDir)) {
    const target = baseSha || "HEAD";
    const res = runGit(["diff", target], { cwd: absCwd, gitDir, workTree: absCwd });
    if (res.ok) {
      const files = parseUnifiedDiffByFile(res.stdout);
      return {
        baseLabel: baseSha ? `checkpoint ${baseSha.slice(0, 8)}` : "last checkpoint",
        files,
        unifiedDiff: res.stdout,
        totalAdded: files.reduce((s, f) => s + f.added, 0),
        totalRemoved: files.reduce((s, f) => s + f.removed, 0),
      };
    }
  }

  return {
    baseLabel: "working tree",
    files: [],
    unifiedDiff: "",
    totalAdded: 0,
    totalRemoved: 0,
  };
}
