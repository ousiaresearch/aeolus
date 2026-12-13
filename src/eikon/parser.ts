import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { AgentActivityState } from "../acp/types.js";
import { resolveBuiltinEikonsDir } from "../runtime/selfBinary.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import type {
  EikonAsset,
  EikonCatalogEntry,
  EikonDiagnostics,
  EikonPresetMode,
  EikonStateRange,
} from "./types.js";

export const BUILTIN_EIKONS_DIR = resolve(dirname(import.meta.path), "../../assets/eikons");
export const USER_EIKONS_DIR = join(AEOLUS_DIR, "eikons");
export const OUSIA_FILM_EIKONS_DIR = join(homedir(), "Projects", "ousia-site", "public", "media", "riso");

const loadedCache = new Map<string, EikonAsset>();

function detectPresetAndBase(id: string): { baseId: string; preset: EikonPresetMode; polarity: "light-on-dark" | "ink-on-paper" } {
  const lower = id.toLowerCase();
  if (lower.endsWith("-braille")) {
    return { baseId: lower.slice(0, -"-braille".length), preset: "braille", polarity: "light-on-dark" };
  }
  if (lower.endsWith("-d30")) {
    return { baseId: lower.slice(0, -"-d30".length), preset: "d30", polarity: "light-on-dark" };
  }
  if (lower.endsWith("-dense-ref")) {
    return { baseId: lower.slice(0, -"-dense-ref".length), preset: "dense-ref", polarity: "ink-on-paper" };
  }
  return { baseId: lower, preset: "custom", polarity: "light-on-dark" };
}

function prettyName(id: string): string {
  return id
    .replace(/-(braille|d30|dense-ref)$/i, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function readSidecarDiagnostics(eikonPath: string): EikonDiagnostics | undefined {
  const diagPath = eikonPath.replace(/\.eikon$/i, ".diagnostics.json");
  if (!existsSync(diagPath)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(diagPath, "utf8")) as Record<string, unknown>;
    const agg = (raw.aggregate && typeof raw.aggregate === "object" ? raw.aggregate : raw) as Record<
      string,
      unknown
    >;
    return {
      verdict: typeof agg.verdict === "string" ? agg.verdict : typeof raw.verdict === "string" ? raw.verdict : undefined,
      frame_count: typeof agg.frame_count === "number" ? agg.frame_count : typeof raw.frame_count === "number" ? raw.frame_count : undefined,
      width: typeof agg.width === "number" ? agg.width : undefined,
      height: typeof agg.height === "number" ? agg.height : undefined,
      fill_ratio_mean: typeof agg.fill_ratio_mean === "number" ? agg.fill_ratio_mean : typeof agg.fill_ratio === "number" ? agg.fill_ratio : undefined,
      heavy_ratio_mean: typeof agg.heavy_ratio_mean === "number" ? agg.heavy_ratio_mean : typeof agg.heavy_ratio === "number" ? agg.heavy_ratio : undefined,
      light_ratio_mean: typeof agg.light_ratio_mean === "number" ? agg.light_ratio_mean : typeof agg.light_ratio === "number" ? agg.light_ratio : undefined,
      braille_ratio_mean: typeof agg.braille_ratio_mean === "number" ? agg.braille_ratio_mean : typeof agg.braille_ratio === "number" ? agg.braille_ratio : undefined,
      unique_glyphs_mean: typeof agg.unique_glyphs_mean === "number" ? agg.unique_glyphs_mean : typeof agg.unique_glyphs === "number" ? agg.unique_glyphs : undefined,
      motion_char_diff_mean: typeof agg.motion_char_diff_mean === "number" ? agg.motion_char_diff_mean : undefined,
      preset: typeof raw.preset === "string" ? raw.preset : undefined,
      source: typeof raw.source === "string" ? raw.source : undefined,
    };
  } catch {
    return undefined;
  }
}

/**
 * Parse a Risomorphism-1911 .eikon v1 NDJSON file cleanly.
 */
export function parseEikonContent(
  text: string,
  meta: { path: string; source: EikonAsset["source"]; diagnostics?: EikonDiagnostics },
): EikonAsset {
  let id = basename(meta.path, ".eikon");
  let grid = { w: 48, h: 24 };
  let states: string[] = [];
  let ranges: EikonStateRange[] = [];
  const frames: string[][] = [];

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const t = obj.t;
    if (t === "eikon") {
      if (typeof obj.id === "string" && obj.id) id = obj.id;
      if (obj.grid && typeof obj.grid === "object") {
        const g = obj.grid as { w?: number; h?: number };
        grid = { w: Number(g.w ?? 48), h: Number(g.h ?? 24) };
      }
    } else if (t === "states") {
      if (Array.isArray(obj.states)) {
        states = obj.states.map(String);
      }
    } else if (t === "frames") {
      if (Array.isArray(obj.ranges)) {
        ranges = (obj.ranges as Array<Record<string, unknown>>).map((r) => ({
          s: String(r.s ?? "idle"),
          b: Number(r.b ?? 0),
          c: Number(r.c ?? 0),
        }));
      }
    } else if (t === "frame") {
      if (Array.isArray(obj.g)) {
        frames.push((obj.g as unknown[]).map(String));
      }
    } else if (typeof obj.data === "string") {
      const payload = obj.data.includes("\\n") && !obj.data.includes("\n")
        ? obj.data.replace(/\\n/g, "\n")
        : obj.data;
      frames.push(payload.split("\n"));
    }
  }

  if (frames.length > 0 && grid.w === 48 && grid.h === 24) {
    grid = { w: frames[0][0]?.length ?? 48, h: frames[0].length };
  }
  if (states.length === 0) states = ["idle"];
  if (ranges.length === 0 && frames.length > 0) {
    ranges = [{ s: states[0], b: 0, c: frames.length }];
  }

  const { baseId, preset, polarity } = detectPresetAndBase(id);
  const actualPreset: EikonPresetMode =
    meta.diagnostics?.braille_ratio_mean && meta.diagnostics.braille_ratio_mean > 0.5
      ? "braille"
      : preset;

  return {
    id,
    baseId,
    name: prettyName(id),
    preset: actualPreset,
    source: meta.source,
    path: meta.path,
    grid,
    states,
    ranges,
    frames,
    diagnostics: meta.diagnostics,
    polarity,
  };
}

/**
 * Fast header-only scan so cataloging big film .eikon files stays instant.
 */
function scanEikonHeader(filePath: string, source: EikonAsset["source"]): EikonCatalogEntry | null {
  try {
    const fd = Bun.file(filePath);
    if (!existsSync(filePath)) return null;
    // Read first 4KB — headers are always in the first 3 lines
    const raw = readFileSync(filePath, "utf8").slice(0, 4096);
    const lines = raw.split("\n").slice(0, 4);
    let id = basename(filePath, ".eikon");
    let grid = { w: 48, h: 24 };
    let states: string[] = ["idle"];
    let frameCount = 0;

    for (const l of lines) {
      const trimmed = l.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        if (obj.t === "eikon") {
          if (typeof obj.id === "string" && obj.id) id = obj.id;
          if (obj.grid && typeof obj.grid === "object") {
            const g = obj.grid as { w?: number; h?: number };
            grid = { w: Number(g.w ?? 48), h: Number(g.h ?? 24) };
          }
        } else if (obj.t === "states" && Array.isArray(obj.states)) {
          states = obj.states.map(String);
        } else if (obj.t === "frames") {
          frameCount = Number(obj.total ?? 0);
        }
      } catch {
        // line may be truncated frame data; skip
      }
    }
    void fd;
    const diagnostics = readSidecarDiagnostics(filePath);
    const { baseId, preset, polarity } = detectPresetAndBase(id);
    const actualPreset: EikonPresetMode =
      diagnostics?.braille_ratio_mean && diagnostics.braille_ratio_mean > 0.5
        ? "braille"
        : preset;
    return {
      id,
      baseId,
      name: prettyName(id),
      preset: actualPreset,
      source,
      path: filePath,
      grid,
      frameCount: frameCount || diagnostics?.frame_count || 1,
      states,
      diagnostics,
      polarity,
    };
  } catch {
    return null;
  }
}

export function discoverEikonCatalog(): EikonCatalogEntry[] {
  const dirs: Array<{ dir: string; source: EikonAsset["source"] }> = [
    { dir: resolveBuiltinEikonsDir(), source: "elemental" },
    { dir: USER_EIKONS_DIR, source: "user" },
    { dir: OUSIA_FILM_EIKONS_DIR, source: "ousia-film" },
  ];
  const entries: EikonCatalogEntry[] = [];
  const seen = new Set<string>();

  for (const { dir, source } of dirs) {
    if (!existsSync(dir)) continue;
    let files: string[] = [];
    try {
      files = readdirSync(dir)
        .filter((f) => f.endsWith(".eikon"))
        .sort();
    } catch {
      continue;
    }
    for (const file of files) {
      const full = join(dir, file);
      const entry = scanEikonHeader(full, source);
      if (entry && !seen.has(entry.id)) {
        seen.add(entry.id);
        entries.push(entry);
      }
    }
  }
  return entries;
}

export function loadEikonAsset(entryOrId: EikonCatalogEntry | string, preferredPreset: "braille" | "d30" = "braille"): EikonAsset | null {
  let target: EikonCatalogEntry | undefined;
  if (typeof entryOrId === "string") {
    const catalog = discoverEikonCatalog();
    const norm = entryOrId.trim().toLowerCase();
    target =
      catalog.find((e) => e.id.toLowerCase() === norm) ??
      catalog.find((e) => e.baseId === norm && e.preset === preferredPreset) ??
      catalog.find((e) => e.baseId === norm) ??
      catalog.find((e) => e.id.toLowerCase().includes(norm));
  } else {
    target = entryOrId;
  }

  if (!target) return null;
  const cached = loadedCache.get(target.path);
  if (cached) return cached;

  try {
    const content = readFileSync(target.path, "utf8");
    const asset = parseEikonContent(content, {
      path: target.path,
      source: target.source,
      diagnostics: target.diagnostics,
    });
    loadedCache.set(target.path, asset);
    return asset;
  } catch {
    return null;
  }
}

export function clearEikonCache(): void {
  loadedCache.clear();
}

const STATE_FALLBACK_MAP: Record<AgentActivityState, string[]> = {
  connecting: ["thinking", "idle", "speaking"],
  idle: ["idle", "speaking", "thinking"],
  thinking: ["thinking", "speaking", "idle"],
  working: ["speaking", "working", "thinking", "idle"],
  tool_use: ["speaking", "tool_use", "thinking", "idle"],
  approving: ["thinking", "approving", "idle"],
  error: ["speaking", "error", "thinking", "idle"],
};

/**
 * Pick the exact frame for a given agent activity state & animation tick,
 * scaling cleanly to fit targetW x targetH (supports both 48x24 avatars and 192x54 film eikons!).
 */
export function getEikonFrameLines(
  asset: EikonAsset | null,
  activity: AgentActivityState | string,
  tick: number,
  maxW: number,
  maxH: number,
): string[] {
  if (!asset || asset.frames.length === 0) {
    return [
      "        · ◌ ·        ",
      "     eikon loading   ",
    ];
  }

  const candidates =
    activity in STATE_FALLBACK_MAP
      ? STATE_FALLBACK_MAP[activity as AgentActivityState]
      : [String(activity), "idle"];

  let range: EikonStateRange | undefined;
  for (const name of candidates) {
    range = asset.ranges.find((r) => r.s === name && r.c > 0);
    if (range) break;
  }
  if (!range) {
    range = asset.ranges[0] ?? { s: "idle", b: 0, c: asset.frames.length };
  }

  const idx = range.b + (tick % Math.max(1, range.c));
  const rawLines = asset.frames[Math.min(idx, asset.frames.length - 1)] ?? asset.frames[0];
  return fitFrameToBox(rawLines, maxW, maxH);
}

export function fitFrameToBox(lines: string[], maxW: number, maxH: number): string[] {
  const srcH = lines.length;
  const srcW = lines[0]?.length ?? 0;
  if (srcH === 0 || srcW === 0) return [];
  if (srcW <= maxW && srcH <= maxH) return lines;

  // Aspect-preserving nearest-neighbor cell sampling so large 192x54 film eikons preview cleanly
  const scale = Math.min(maxW / srcW, maxH / srcH);
  const dstW = Math.max(1, Math.floor(srcW * scale));
  const dstH = Math.max(1, Math.floor(srcH * scale));
  const out: string[] = [];
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
    const row = lines[sy];
    let built = "";
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(row.length - 1, Math.floor((x * srcW) / dstW));
      built += row[sx] ?? " ";
    }
    out.push(built);
  }
  return out;
}
