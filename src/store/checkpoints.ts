import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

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

export const CHECKPOINTS_STORE_DIR = join(AEOLUS_DIR, "checkpoints", "store");

export const SHADOW_EXCLUDES = [
  ".git/",
  ".worktrees/",
  "node_modules/",
  "dist/",
  "build/",
  ".next/",
  "target/",
  ".venv/",
  "venv/",
  "__pycache__/",
  "*.log",
  ".DS_Store",
  // Secret & credential hygiene — never snapshot into shadow-git or touch during rollback cleanup
  ".env",
  ".env.*",
  "!.env.example",
  "!.env.sample",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.jks",
  "id_rsa",
  "id_rsa.*",
  "id_ed25519",
  "id_ed25519.*",
  "id_ecdsa",
  "id_ecdsa.*",
  "credentials.json",
  "auth.json",
  "telegram.token",
  "remote.json",
  "*.sqlite",
  "*.sqlite-wal",
  "*.sqlite-shm",
];

/**
 * Refuses overly broad directories (root, home dir, OS roots) so shadow-git never snapshots
 * an entire home directory or system partition.
 */
export function isTooBroadWorkspace(cwd: string): boolean {
  const abs = resolve(cwd);
  const home = resolve(homedir());
  const blocked = new Set([
    "/",
    home,
    "/tmp",
    "/private/tmp",
    "/var",
    "/private/var",
    "/etc",
    "/private/etc",
    "/Users",
    "/home",
  ]);
  return blocked.has(abs);
}

function agentWriteLedgerPath(repoDir: string): string {
  return join(repoDir, "agent-writes.json");
}

export function loadAgentWriteLedger(
  cwd: string,
  storeRoot = CHECKPOINTS_STORE_DIR,
): string[] {
  const repoDir = shadowRepoPath(cwd, storeRoot);
  const p = agentWriteLedgerPath(repoDir);
  if (!existsSync(p)) return [];
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Records a workspace-relative path written or created by the agent so `/rollback`
 * removes only agent-created files and preserves untouched human untracked files.
 */
export function recordAgentWrittenFile(
  cwd: string,
  filePath: string,
  storeRoot = CHECKPOINTS_STORE_DIR,
): void {
  const absCwd = resolve(cwd);
  if (isTooBroadWorkspace(absCwd)) return;
  const repoDir = ensureShadowRepo(absCwd, storeRoot);
  if (!repoDir) return;
  const absFile = isAbsolute(filePath) ? resolve(filePath) : resolve(absCwd, filePath);
  const rel = relative(absCwd, absFile);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return;

  const existing = new Set(loadAgentWriteLedger(absCwd, storeRoot));
  existing.add(rel.replace(/\\/g, "/"));
  const trimmed = [...existing].slice(-2000);
  try {
    writeFileSync(agentWriteLedgerPath(repoDir), JSON.stringify(trimmed, null, 2) + "\n", "utf8");
  } catch {
    // non-fatal
  }
}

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
    GIT_AUTHOR_NAME: "aeolus checkpoint",
    GIT_AUTHOR_EMAIL: "checkpoint@aeolus.local",
    GIT_COMMITTER_NAME: "aeolus checkpoint",
    GIT_COMMITTER_EMAIL: "checkpoint@aeolus.local",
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
  }
  // Always sync info/exclude so existing shadow repos immediately inherit secret exclusions
  const excludeFile = join(repoDir, "info", "exclude");
  try {
    mkdirSync(join(repoDir, "info"), { recursive: true });
    writeFileSync(excludeFile, SHADOW_EXCLUDES.join("\n") + "\n", "utf8");
  } catch {
    // non-fatal
  }
  return repoDir;
}

/**
 * Captures a shadow-git checkpoint of `cwd` without touching the repo's real `.git/`.
 * Excludes `.env` / secret files and refuses overly broad directories (`/`, `$HOME`, etc.).
 */
export function captureCheckpoint(
  cwd: string,
  label: string,
  turnIndex: number,
  storeRoot = CHECKPOINTS_STORE_DIR,
): CheckpointEntry | null {
  const absCwd = resolve(cwd);
  if (isTooBroadWorkspace(absCwd)) return null;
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
 * Protects `.env`/secret files (excluded in info/exclude; never uses `git clean -x`) and, when an
 * agent-write ledger exists (or `cleanUntracked: "ledger"`), removes only agent-created post-checkpoint
 * files so human untracked files are never wiped.
 */
export function rollbackToCheckpoint(
  cwd: string,
  targetRef: string,
  storeRoot = CHECKPOINTS_STORE_DIR,
  opts?: { cleanUntracked?: "auto" | "ledger" | "all" | "none" },
): { ok: boolean; restoredSha?: string; label?: string; error?: string } {
  const absCwd = resolve(cwd);
  if (isTooBroadWorkspace(absCwd)) {
    return { ok: false, error: "Refusing rollback on overly broad directory." };
  }
  const gitDir = shadowRepoPath(absCwd, storeRoot);
  if (!existsSync(gitDir)) {
    return { ok: false, error: "No shadow-git checkpoints recorded for this workspace yet." };
  }
  // Ensure secret exclusions are always up-to-date prior to any checkout/clean
  ensureShadowRepo(absCwd, storeRoot);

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

  if (!match || !/^[0-9a-f]{40}$/i.test(match.sha)) {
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

  const cleanMode = opts?.cleanUntracked ?? "auto";
  if (cleanMode !== "none") {
    const ledger = loadAgentWriteLedger(absCwd, storeRoot);
    const useLedger = cleanMode === "ledger" || (cleanMode === "auto" && ledger.length > 0);
    if (useLedger) {
      // Determine files tracked at `match.sha` so we never delete files that existed at the target checkpoint
      const trackedRes = runGit(["ls-tree", "-r", "--name-only", match.sha], {
        cwd: absCwd,
        gitDir,
        workTree: absCwd,
      });
      const existedAtTarget = new Set(
        trackedRes.stdout
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      );
      // Also gather files added in later shadow commits between `match.sha` and HEAD
      const laterAddedRes = runGit(
        ["diff", "--name-only", "--diff-filter=A", match.sha, "HEAD"],
        { cwd: absCwd, gitDir, workTree: absCwd },
      );
      const candidates = new Set<string>(ledger);
      for (const rel of laterAddedRes.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
        candidates.add(rel);
      }
      for (const rel of candidates) {
        if (existedAtTarget.has(rel)) continue;
        const absTarget = resolve(absCwd, rel);
        if (!absTarget.startsWith(absCwd + "/") && absTarget !== absCwd) continue;
        // Skip ignored/secret paths
        const ign = runGit(["check-ignore", "-q", rel], {
          cwd: absCwd,
          gitDir,
          workTree: absCwd,
        });
        if (ign.ok) continue;
        try {
          if (existsSync(absTarget)) rmSync(absTarget, { force: true });
        } catch {
          // non-fatal
        }
      }
    } else {
      // No agent ledger present: clean non-excluded untracked files (never uses -x, so .env/keys stay untouched)
      runGit(["clean", "-fd"], { cwd: absCwd, gitDir, workTree: absCwd });
    }
  }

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
