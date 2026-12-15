import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export const PROJECTS_FILENAME = "projects.json";
const VALID_PROJECT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export interface ProjectBookmark {
  name: string;
  path: string;
  description?: string;
  addedAt: string;
  lastUsedAt?: string;
}

interface ProjectsFile {
  version: 1;
  projects: ProjectBookmark[];
  updatedAt: string;
}

export interface ProjectInspection {
  exists: boolean;
  gitBranch?: string;
  dirtyCount?: number;
  hasProjectMemory: boolean;
  hasClaudeMd: boolean;
  stack: string[];
}

export interface ProjectCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
  rawPath?: string;
  switchTo?: {
    name: string;
    path: string;
    inspection: ProjectInspection;
  };
}

export function getProjectsPath(dir = AEOLUS_DIR): string {
  return join(dir, PROJECTS_FILENAME);
}

export function normalizeProjectName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "");
}

export function loadProjects(dir = AEOLUS_DIR): ProjectBookmark[] {
  const filePath = getProjectsPath(dir);
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<ProjectsFile>;
    return Array.isArray(parsed.projects) ? parsed.projects : [];
  } catch {
    return [];
  }
}

export function saveProjects(projects: ProjectBookmark[], dir = AEOLUS_DIR): void {
  const filePath = getProjectsPath(dir);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const payload: ProjectsFile = {
    version: 1,
    projects,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

export function inspectProjectWorkspace(dirPath: string): ProjectInspection {
  const abs = resolve(dirPath);
  if (!existsSync(abs)) {
    return { exists: false, hasProjectMemory: false, hasClaudeMd: false, stack: [] };
  }

  const stack: string[] = [];
  if (existsSync(join(abs, "project.godot"))) stack.push("godot");
  if (existsSync(join(abs, "ProjectSettings", "ProjectVersion.txt"))) stack.push("unity");
  if (existsSync(join(abs, "Cargo.toml"))) stack.push("rust");
  if (existsSync(join(abs, "bun.lock")) || existsSync(join(abs, "bun.lockb"))) stack.push("bun");
  if (existsSync(join(abs, "tsconfig.json"))) stack.push("ts");
  else if (existsSync(join(abs, "package.json"))) stack.push("node");
  if (existsSync(join(abs, "pyproject.toml")) || existsSync(join(abs, "requirements.txt"))) {
    stack.push("python");
  }
  if (existsSync(join(abs, "go.mod"))) stack.push("go");

  const hasProjectMemory = existsSync(join(abs, ".aeolus", "memory", "MEMORY.md"));
  const hasClaudeMd = existsSync(join(abs, "CLAUDE.md"));

  let gitBranch: string | undefined;
  let dirtyCount: number | undefined;
  if (existsSync(join(abs, ".git"))) {
    try {
      const br = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: abs,
        encoding: "utf8",
        timeout: 1500,
      });
      if (br.status === 0 && br.stdout.trim()) gitBranch = br.stdout.trim();
      const st = spawnSync("git", ["status", "--porcelain"], {
        cwd: abs,
        encoding: "utf8",
        timeout: 1500,
      });
      if (st.status === 0) {
        dirtyCount = st.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean).length;
      }
    } catch {
      // non-fatal git inspection error
    }
  }

  return {
    exists: true,
    gitBranch,
    dirtyCount,
    hasProjectMemory,
    hasClaudeMd,
    stack: stack.slice(0, 3),
  };
}

export function addProjectBookmark(opts: {
  name: string;
  path: string;
  description?: string;
  dir?: string;
}): { ok: true; bookmark: ProjectBookmark; updated: boolean } | { ok: false; error: string } {
  const dir = opts.dir ?? AEOLUS_DIR;
  const name = normalizeProjectName(opts.name);
  if (!name || !VALID_PROJECT_NAME_RE.test(name)) {
    return {
      ok: false,
      error: `Invalid project name "${opts.name}". Use lowercase letters, numbers, hyphens, or underscores.`,
    };
  }
  const absPath = resolve(opts.path.replace(/^~(?=\/|$)/, homedir()));
  const home = resolve(homedir());
  if (absPath === "/" || absPath === home) {
    return {
      ok: false,
      error: "Refusing to bookmark filesystem root or $HOME — pick a specific project directory.",
    };
  }
  if (!existsSync(absPath) || !statSync(absPath).isDirectory()) {
    return { ok: false, error: `Directory does not exist: \`${absPath}\`` };
  }

  const all = loadProjects(dir);
  const idx = all.findIndex((p) => p.name === name);
  const nowIso = new Date().toISOString();
  const bookmark: ProjectBookmark = {
    name,
    path: absPath,
    ...(opts.description?.trim() ? { description: opts.description.trim().slice(0, 120) } : {}),
    addedAt: idx >= 0 ? all[idx]!.addedAt : nowIso,
    lastUsedAt: nowIso,
  };
  const updated = idx >= 0;
  if (updated) all[idx] = bookmark;
  else all.push(bookmark);

  saveProjects(all, dir);
  return { ok: true, bookmark, updated };
}

export function removeProjectBookmark(
  nameRaw: string,
  dir = AEOLUS_DIR,
): { ok: boolean; message: string } {
  const name = normalizeProjectName(nameRaw);
  const all = loadProjects(dir);
  const next = all.filter((p) => p.name !== name);
  if (next.length === all.length) {
    return { ok: false, message: `Project bookmark \`${nameRaw}\` not found.` };
  }
  saveProjects(next, dir);
  return { ok: true, message: `🗑 Removed project bookmark \`${name}\`.` };
}

export function getProjectBookmark(nameRaw: string, dir = AEOLUS_DIR): ProjectBookmark | null {
  const name = normalizeProjectName(nameRaw);
  return loadProjects(dir).find((p) => p.name === name) ?? null;
}

export function touchProjectLastUsed(nameRaw: string, dir = AEOLUS_DIR): void {
  const name = normalizeProjectName(nameRaw);
  const all = loadProjects(dir);
  const item = all.find((p) => p.name === name);
  if (!item) return;
  item.lastUsedAt = new Date().toISOString();
  saveProjects(all, dir);
}

export function formatProjectList(dir = AEOLUS_DIR, activeCwd?: string): string {
  const all = loadProjects(dir);
  const resolvedActive = activeCwd ? resolve(activeCwd) : undefined;
  const lines: string[] = [`📁 **Project Workspaces (${all.length})**`];
  if (resolvedActive) {
    lines.push(`- Active workspace: \`${resolvedActive}\``);
  }

  if (all.length === 0) {
    lines.push(
      "",
      "No project bookmarks saved yet.",
      "- Save current folder: `/project add aeolus`",
      "- Save another folder: `/project add my-game ~/games/my-game`",
    );
    return lines.join("\n");
  }

  lines.push("");
  for (const p of all) {
    const isActive = resolvedActive && resolve(p.path) === resolvedActive;
    const info = inspectProjectWorkspace(p.path);
    const dot = isActive ? "●" : "○";
    const badges: string[] = [];
    if (info.stack.length > 0) badges.push(info.stack.join("/"));
    if (info.gitBranch) {
      badges.push(`${info.gitBranch}${info.dirtyCount ? `*${info.dirtyCount}` : ""}`);
    }
    if (info.hasProjectMemory || info.hasClaudeMd) badges.push("🧠 mem");
    if (!info.exists) badges.push("⚠ missing");
    const badgeStr = badges.length > 0 ? ` · \`${badges.join(" · ")}\`` : "";
    const desc = p.description ? ` — ${p.description}` : "";
    lines.push(`- ${dot} **${p.name}**${badgeStr}${desc}\n  \`${p.path}\``);
  }
  lines.push("", "_Switch anytime with `/project <name>` · add with `/project add <name> [path]`._");
  return lines.join("\n");
}

export function applyProjectCommand(
  rawArgs: string,
  opts: { dir?: string; cwd?: string } = {},
): ProjectCommandOutcome {
  const dir = opts.dir ?? AEOLUS_DIR;
  const cwd = opts.cwd ?? process.cwd();
  const trimmed = rawArgs.trim();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "").toLowerCase();

  if (!trimmed || sub === "list" || sub === "ls" || sub === "status") {
    return { ok: true, message: formatProjectList(dir, cwd) };
  }

  if (sub === "help" || sub === "--help" || sub === "-h") {
    return {
      ok: true,
      message: [
        "📁 **Multi-Project Workspace Switcher**",
        "- `/project` — list saved projects with stack, git branch & memory badges",
        "- `/project add <name> [path] [--desc \"note\"]` — bookmark a repo (defaults to current cwd)",
        "- `/project <name>` or `/project switch <name>` — jump directly into that project & load its project memory",
        "- `/project rm <name>` — remove a bookmark",
        "- `aeolus project path <name>` — print path for shell `cd`",
      ].join("\n"),
    };
  }

  if (sub === "add" || sub === "save" || sub === "bookmark") {
    const name = tokens[1] ?? "";
    if (!name) {
      return { ok: false, message: "Usage: `/project add <name> [path]`" };
    }
    const rest = tokens.slice(2);
    let targetPath = cwd;
    let description = "";
    const descIdx = rest.findIndex((t) => t === "--desc" || t === "-d");
    if (descIdx >= 0) {
      description = rest.slice(descIdx + 1).join(" ").replace(/^["']|["']$/g, "");
      const before = rest.slice(0, descIdx);
      if (before[0]) targetPath = before[0];
    } else if (rest[0]) {
      targetPath = rest[0];
      if (rest.length > 1) description = rest.slice(1).join(" ").replace(/^["']|["']$/g, "");
    }
    const res = addProjectBookmark({ name, path: targetPath, description, dir });
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    const info = inspectProjectWorkspace(res.bookmark.path);
    const meta = [
      info.stack.length > 0 ? info.stack.join("/") : "",
      info.gitBranch ? `branch \`${info.gitBranch}\`` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      ok: true,
      mutated: true,
      message: `📁 ${res.updated ? "Updated" : "Bookmarked"} **${res.bookmark.name}** → \`${res.bookmark.path}\`${meta ? ` (${meta})` : ""}`,
    };
  }

  if (sub === "rm" || sub === "remove" || sub === "del" || sub === "delete") {
    const name = tokens[1] ?? "";
    const res = removeProjectBookmark(name, dir);
    return { ok: res.ok, message: res.message, mutated: res.ok };
  }

  if (sub === "path") {
    const name = tokens[1] ?? "";
    const bm = getProjectBookmark(name, dir);
    if (!bm) return { ok: false, message: `Project \`${name}\` not found.` };
    return { ok: true, rawPath: bm.path, message: bm.path };
  }

  const targetName = sub === "switch" || sub === "use" || sub === "open" ? tokens[1] ?? "" : tokens[0] ?? "";
  const bm = getProjectBookmark(targetName, dir);
  if (!bm) {
    return {
      ok: false,
      message: `Project \`${targetName}\` not found. Run \`/project list\` or \`/project add ${normalizeProjectName(targetName) || "myproj"} <path>\`.`,
    };
  }
  const inspection = inspectProjectWorkspace(bm.path);
  if (!inspection.exists) {
    return {
      ok: false,
      message: `⚠ Project directory for \`${bm.name}\` no longer exists: \`${bm.path}\``,
    };
  }
  touchProjectLastUsed(bm.name, dir);
  const metaParts: string[] = [];
  if (inspection.stack.length > 0) metaParts.push(inspection.stack.join("/"));
  if (inspection.gitBranch) {
    metaParts.push(`${inspection.gitBranch}${inspection.dirtyCount ? ` (${inspection.dirtyCount} dirty)` : " (clean)"}`);
  }
  if (inspection.hasProjectMemory || inspection.hasClaudeMd) metaParts.push("project memory loaded");
  return {
    ok: true,
    mutated: true,
    switchTo: { name: bm.name, path: bm.path, inspection },
    message: `📁 Switched to **${bm.name}** (\`${bm.path}\`)${metaParts.length > 0 ? `\n- ${metaParts.join(" · ")}` : ""}`,
  };
}
