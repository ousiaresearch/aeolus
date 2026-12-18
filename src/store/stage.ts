import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "./discovery.js";
import { getSparksSandboxRoot, loadDreamSparks, sanitizeSparkProofHtml } from "./dreamSparks.js";
import { isContainedInDir } from "./memory.js";

export const STAGE_ITEMS_FILE = "stage-items.json";
export const STAGE_DIR_NAME = "stage";
export const MAX_STAGE_BYTES = 512 * 1024;
export const MAX_STAGE_ITEMS = 20;

export const STAGE_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-ancestors 'self'";

export interface StageDirective {
  path: string;
  title?: string;
}

export interface ParsedStageDirectives {
  cleanText: string;
  items: StageDirective[];
}

export interface StageItemRecord {
  id: string;
  title: string;
  path: string;
  mimeType: "text/html; charset=utf-8" | "image/svg+xml; charset=utf-8";
  source: "stage" | "spark";
  createdAt: string;
  bytes: number;
}

interface StageItemsFile {
  version: 1;
  items: StageItemRecord[];
}

const ALLOWED_STAGE_EXTS = new Set([".html", ".htm", ".svg"]);

export function getStageItemsPath(dir = AEOLUS_DIR): string {
  return join(dir, STAGE_ITEMS_FILE);
}

export function getStageDir(dir = AEOLUS_DIR): string {
  return join(dir, STAGE_DIR_NAME);
}

/**
 * Extracts `<aeolus-stage path="..." title="..." />` (or paired tags) from assistant prose.
 */
export function parseStageDirectives(text: string): ParsedStageDirectives {
  if (!text || !text.includes("<aeolus-stage")) {
    return { cleanText: text, items: [] };
  }
  const items: StageDirective[] = [];
  const re = /<aeolus-stage\b([^>]*?)(?:\/>|>([\s\S]*?)<\/aeolus-stage>)/gi;
  const cleanText = text
    .replace(re, (_full, attrs: string, inner?: string) => {
      const pathMatch = attrs.match(/\bpath\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const titleMatch = attrs.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const rawPath = (pathMatch?.[1] ?? pathMatch?.[2] ?? "").trim();
      const rawTitle = (titleMatch?.[1] ?? titleMatch?.[2] ?? inner ?? "").trim();
      if (rawPath) {
        items.push({
          path: rawPath,
          ...(rawTitle ? { title: rawTitle.slice(0, 120) } : {}),
        });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanText, items };
}

function resolveContainedStagePath(
  rawPath: string,
  opts: { dir: string; workspaceDir?: string },
): { ok: boolean; absPath?: string; mimeType?: StageItemRecord["mimeType"]; bytes?: number; reason?: string } {
  const absPath = resolve(rawPath);
  const ext = extname(absPath).toLowerCase();
  if (!ALLOWED_STAGE_EXTS.has(ext)) {
    return { ok: false, reason: `Unsupported stage file extension "${ext || "none"}" (allowed: .html, .htm, .svg)` };
  }
  if (!existsSync(absPath)) {
    return { ok: false, reason: "Stage file does not exist" };
  }

  const allowedRoots = [
    getSparksSandboxRoot(opts.dir),
    getStageDir(opts.dir),
    ...(opts.workspaceDir ? [resolve(opts.workspaceDir)] : []),
  ];

  let contained = false;
  for (const root of allowedRoots) {
    if (!existsSync(root)) continue;
    if (isContainedInDir(absPath, root).ok) {
      contained = true;
      break;
    }
  }
  if (!contained) {
    return { ok: false, reason: "Stage file is outside allowed sparks/, stage/, or workspace roots" };
  }

  try {
    const st = statSync(absPath);
    if (!st.isFile()) return { ok: false, reason: "Stage path is not a regular file" };
    if (st.size > MAX_STAGE_BYTES) {
      return { ok: false, reason: `Stage file exceeds ${Math.round(MAX_STAGE_BYTES / 1024)} KB ceiling` };
    }
    const mimeType: StageItemRecord["mimeType"] =
      ext === ".svg" ? "image/svg+xml; charset=utf-8" : "text/html; charset=utf-8";
    return { ok: true, absPath, mimeType, bytes: st.size };
  } catch {
    return { ok: false, reason: "Could not stat stage file" };
  }
}

function loadStageFile(dir = AEOLUS_DIR): StageItemsFile {
  const path = getStageItemsPath(dir);
  if (!existsSync(path)) return { version: 1, items: [] };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<StageItemsFile>;
    return {
      version: 1,
      items: Array.isArray(raw.items) ? raw.items.slice(0, MAX_STAGE_ITEMS) : [],
    };
  } catch {
    return { version: 1, items: [] };
  }
}

function makeStageId(absPath: string): string {
  return `stg-${createHash("sha256").update(absPath).digest("hex").slice(0, 10)}`;
}

export function registerStageItem(opts: {
  path: string;
  title?: string;
  source?: "stage" | "spark";
  dir?: string;
  workspaceDir?: string;
  now?: Date;
}): { ok: boolean; item?: StageItemRecord; reason?: string } {
  const dir = opts.dir ?? AEOLUS_DIR;
  const check = resolveContainedStagePath(opts.path, { dir, workspaceDir: opts.workspaceDir });
  if (!check.ok || !check.absPath || !check.mimeType) {
    return { ok: false, reason: check.reason };
  }

  const id = makeStageId(check.absPath);
  const record: StageItemRecord = {
    id,
    title: (opts.title?.trim() || basename(check.absPath)).slice(0, 100),
    path: check.absPath,
    mimeType: check.mimeType,
    source: opts.source ?? "stage",
    createdAt: (opts.now ?? new Date()).toISOString(),
    bytes: check.bytes ?? 0,
  };

  const file = loadStageFile(dir);
  file.items = [record, ...file.items.filter((i) => i.id !== id)].slice(0, MAX_STAGE_ITEMS);
  mkdirSync(dir, { recursive: true });
  writeTextAtomic(getStageItemsPath(dir), `${JSON.stringify(file, null, 2)}\n`);
  return { ok: true, item: record };
}

export function listStageItems(opts?: { dir?: string; workspaceDir?: string }): StageItemRecord[] {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const byId = new Map<string, StageItemRecord>();

  // Include persisted stage items whose files still exist & pass containment
  for (const item of loadStageFile(dir).items) {
    const check = resolveContainedStagePath(item.path, { dir, workspaceDir: opts?.workspaceDir });
    if (check.ok) byId.set(item.id, item);
  }

  // Automatically surface any materialized Dream Sparks inside sparks/
  const sparks = loadDreamSparks(dir).sparks;
  for (const s of sparks) {
    if (!s.artifactPath || s.status === "dismissed") continue;
    const check = resolveContainedStagePath(s.artifactPath, { dir, workspaceDir: opts?.workspaceDir });
    if (!check.ok || !check.absPath || !check.mimeType) continue;
    const id = makeStageId(check.absPath);
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        title: s.title,
        path: check.absPath,
        mimeType: check.mimeType,
        source: "spark",
        createdAt: s.proofCreatedAt ?? s.createdAt,
        bytes: check.bytes ?? 0,
      });
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_STAGE_ITEMS);
}

export function readStageItemContent(
  id: string,
  opts?: { dir?: string; workspaceDir?: string },
): { ok: boolean; item?: StageItemRecord; content?: string; mimeType?: StageItemRecord["mimeType"]; error?: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const items = listStageItems({ dir, workspaceDir: opts?.workspaceDir });
  const item = items.find((i) => i.id === id);
  if (!item) {
    return { ok: false, error: `Stage item "${id}" not found.` };
  }
  const check = resolveContainedStagePath(item.path, { dir, workspaceDir: opts?.workspaceDir });
  if (!check.ok || !check.absPath || !check.mimeType) {
    return { ok: false, error: check.reason ?? "Stage item blocked by sandbox check." };
  }
  try {
    const raw = readFileSync(check.absPath, "utf8");
    const sanitized = sanitizeSparkProofHtml(raw).html;
    return { ok: true, item, content: sanitized, mimeType: check.mimeType };
  } catch {
    return { ok: false, error: "Could not read stage item." };
  }
}
