import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isMain: boolean;
}

export const WORKTREES_ROOT = join(AEOLUS_DIR, "worktrees");

function gitSync(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    ok: proc.exitCode === 0,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
  };
}

export function slugifyWorktreeName(raw?: string): string {
  const clean = (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  if (clean) return clean;
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 12);
  return `wt-${ts}`;
}

export function listWorktrees(cwd: string): WorktreeInfo[] {
  const res = gitSync(["worktree", "list", "--porcelain"], resolve(cwd));
  if (!res.ok || !res.stdout.trim()) return [];
  const blocks = res.stdout.trim().split(/\n\n+/);
  const items: WorktreeInfo[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split("\n");
    let path = "";
    let head = "";
    let branch = "(detached)";
    for (const line of lines) {
      if (line.startsWith("worktree ")) path = line.slice("worktree ".length).trim();
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 8);
      else if (line.startsWith("branch ")) {
        branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
      }
    }
    if (path) {
      items.push({ path, head, branch, isMain: i === 0 });
    }
  }
  return items;
}

export function createWorktree(
  cwd: string,
  requestedName?: string,
  worktreesRoot = WORKTREES_ROOT,
): { ok: boolean; path?: string; branch?: string; error?: string } {
  const abs = resolve(cwd);
  const top = gitSync(["rev-parse", "--show-toplevel"], abs);
  if (!top.ok || !top.stdout.trim()) {
    return { ok: false, error: "Not inside a git repository — cannot create worktree." };
  }
  const repoRoot = top.stdout.trim();
  const repoName = basename(repoRoot).replace(/[^a-zA-Z0-9_-]/g, "-") || "repo";
  const slug = slugifyWorktreeName(requestedName);
  const branchName = `agy/${slug}`;
  const targetDir = join(worktreesRoot, `${repoName}-${slug}`);

  if (existsSync(targetDir)) {
    return { ok: true, path: targetDir, branch: branchName };
  }

  mkdirSync(worktreesRoot, { recursive: true });

  // Try creating a new branch first; if branch already exists, attach it
  let res = gitSync(["worktree", "add", "-b", branchName, targetDir], repoRoot);
  if (!res.ok && res.stderr.includes("already exists")) {
    res = gitSync(["worktree", "add", targetDir, branchName], repoRoot);
  }
  if (!res.ok) {
    return { ok: false, error: res.stderr.trim() || "git worktree add failed" };
  }
  return { ok: true, path: targetDir, branch: branchName };
}

export function removeWorktree(
  cwd: string,
  targetPathOrSlug: string,
  force = false,
): { ok: boolean; removedPath?: string; error?: string } {
  const abs = resolve(cwd);
  const existing = listWorktrees(abs);
  const needle = targetPathOrSlug.trim();
  const needleReal = (() => {
    try {
      return existsSync(needle) ? realpathSync(needle) : needle;
    } catch {
      return needle;
    }
  })();
  const match = existing.find((w) => {
    if (w.isMain) return false;
    let wReal = w.path;
    try {
      if (existsSync(w.path)) wReal = realpathSync(w.path);
    } catch {
      // keep raw path
    }
    return (
      w.path === needle ||
      w.path === needleReal ||
      wReal === needle ||
      wReal === needleReal ||
      basename(w.path) === needle ||
      w.branch === needle ||
      w.branch === `agy/${needle}` ||
      w.path.endsWith(`-${needle}`)
    );
  });
  if (!match) {
    return { ok: false, error: `Worktree not found: ${targetPathOrSlug}` };
  }
  const args = ["worktree", "remove", ...(force ? ["--force"] : []), match.path];
  const res = gitSync(args, abs);
  if (!res.ok) {
    return { ok: false, error: res.stderr.trim() || "git worktree remove failed" };
  }
  return { ok: true, removedPath: match.path };
}
