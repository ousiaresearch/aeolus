import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";

export type SpriteActivityState = "idle" | "thinking" | "working" | "listening" | "celebrating";

export interface SpriteActivityConfig {
  /** Whether the auto-cleaning live-morphing Telegram activity card is enabled when sprites exist. */
  enabled: boolean;
  /** Delay before posting the initial `thinking` animation so quick 1s replies never flash a card. */
  delayMs: number;
  /** Duration (ms) to display the auto-cleaning `celebrating` flash on goal/mission wins (0 = off). */
  celebrateMs: number;
}

export interface ResolvedSpriteAsset {
  state: SpriteActivityState;
  path: string;
  filename: string;
  mimeType: string;
  mtimeMs: number;
  sizeBytes: number;
  packDir: string;
  sigil?: string;
}

export interface SpritePackManifest {
  name?: string;
  sigil?: string;
  states?: Partial<
    Record<
      SpriteActivityState,
      {
        mp4?: string;
        gif?: string;
        sheet?: string;
      }
    >
  >;
}

const DEFAULT_CONFIG: SpriteActivityConfig = {
  enabled: true,
  delayMs: 1600,
  celebrateMs: 3200,
};

const VALID_STATES: readonly SpriteActivityState[] = ["idle", "thinking", "working", "listening", "celebrating"];

export function isSpriteActivityState(v: string): v is SpriteActivityState {
  return (VALID_STATES as readonly string[]).includes(v);
}

export function getSpriteConfigPath(profileDir: string): string {
  return join(profileDir, "sprite-activity.json");
}

export function loadSpriteActivityConfig(profileDir: string): SpriteActivityConfig {
  const cfgPath = getSpriteConfigPath(profileDir);
  if (!existsSync(cfgPath)) return { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8")) as Partial<SpriteActivityConfig>;
    return {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_CONFIG.enabled,
      delayMs:
        typeof raw.delayMs === "number" && Number.isFinite(raw.delayMs)
          ? Math.max(0, Math.min(10_000, Math.round(raw.delayMs)))
          : DEFAULT_CONFIG.delayMs,
      celebrateMs:
        typeof raw.celebrateMs === "number" && Number.isFinite(raw.celebrateMs)
          ? Math.max(0, Math.min(15_000, Math.round(raw.celebrateMs)))
          : DEFAULT_CONFIG.celebrateMs,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveSpriteActivityConfig(
  profileDir: string,
  patch: Partial<SpriteActivityConfig>,
): SpriteActivityConfig {
  const next: SpriteActivityConfig = {
    ...loadSpriteActivityConfig(profileDir),
    ...patch,
  };
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const cfgPath = getSpriteConfigPath(profileDir);
  const tmpPath = `${cfgPath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, cfgPath);
  return next;
}

function isSafePathWithin(rootDir: string, candidatePath: string): boolean {
  const absRoot = resolve(rootDir);
  const absCand = resolve(candidatePath);
  const rel = relative(absRoot, absCand);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function getCandidateSpriteDirs(opts: { profileDir: string; workspaceDir?: string }): string[] {
  const dirs = [
    join(opts.profileDir, "sprites"),
    join(homedir(), ".gemini", "aeolus", "sprites"),
  ];
  if (opts.workspaceDir) {
    dirs.push(join(opts.workspaceDir, "sprites"));
    dirs.push(join(opts.workspaceDir, "helios_sprites"));
  }
  return Array.from(new Set(dirs.map((d) => resolve(d))));
}

function resolveFileInDir(packDir: string, relFile: string | undefined): string | null {
  if (!relFile || typeof relFile !== "string") return null;
  const trimmed = relFile.trim();
  if (!trimmed || trimmed.includes("\0")) return null;
  const full = resolve(packDir, trimmed);
  if (!isSafePathWithin(packDir, full)) return null;
  if (!existsSync(full)) return null;
  try {
    const st = statSync(full);
    if (!st.isFile() || st.size === 0 || st.size > 15 * 1024 * 1024) return null;
    return full;
  } catch {
    return null;
  }
}

/**
 * Resolves the animation asset (`.mp4` preferred for crisp H.264 Telegram `sendAnimation`, `.gif` fallback)
 * for a given companion state from the profile's sprite pack directory.
 */
export function resolveSpriteAsset(
  state: SpriteActivityState,
  opts: { profileDir: string; workspaceDir?: string },
): ResolvedSpriteAsset | null {
  const dirs = getCandidateSpriteDirs(opts);
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;

    // 1. Prefer manifest.json if present
    const manifestPath = join(dir, "manifest.json");
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as SpritePackManifest;
        const entry = manifest.states?.[state];
        const chosen =
          resolveFileInDir(dir, entry?.mp4) ??
          resolveFileInDir(dir, entry?.gif);
        if (chosen) {
          const st = statSync(chosen);
          const ext = extname(chosen).toLowerCase();
          return {
            state,
            path: chosen,
            filename: basename(chosen),
            mimeType: ext === ".gif" ? "image/gif" : "video/mp4",
            mtimeMs: st.mtimeMs,
            sizeBytes: st.size,
            packDir: dir,
            sigil: typeof manifest.sigil === "string" && manifest.sigil.trim() ? manifest.sigil.trim().slice(0, 8) : undefined,
          };
        }
      } catch {
        // Ignore malformed manifest and fall through to direct filename probe
      }
    }

    // 2. Direct filename probe (`<state>.mp4`, `helios_<state>.mp4`, `<state>.gif`, `helios_<state>.gif`)
    for (const candidate of [
      `${state}.mp4`,
      `helios_${state}.mp4`,
      `${state}.gif`,
      `helios_${state}.gif`,
    ]) {
      const chosen = resolveFileInDir(dir, candidate);
      if (chosen) {
        const st = statSync(chosen);
        const ext = extname(chosen).toLowerCase();
        return {
          state,
          path: chosen,
          filename: basename(chosen),
          mimeType: ext === ".gif" ? "image/gif" : "video/mp4",
          mtimeMs: st.mtimeMs,
          sizeBytes: st.size,
          packDir: dir,
        };
      }
    }
  }
  return null;
}

export function resolveSpriteAssetWithFallback(
  preferred: SpriteActivityState,
  fallback: SpriteActivityState,
  opts: { profileDir: string; workspaceDir?: string },
): ResolvedSpriteAsset | null {
  return resolveSpriteAsset(preferred, opts) ?? resolveSpriteAsset(fallback, opts);
}

export function listAvailableSpriteStates(opts: {
  profileDir: string;
  workspaceDir?: string;
}): Partial<Record<SpriteActivityState, ResolvedSpriteAsset>> {
  const found: Partial<Record<SpriteActivityState, ResolvedSpriteAsset>> = {};
  for (const st of VALID_STATES) {
    const asset = resolveSpriteAsset(st, opts);
    if (asset) found[st] = asset;
  }
  return found;
}

/**
 * In-memory Telegram `animation.file_id` cache keyed by `path + mtimeMs + sizeBytes`
 * so live state transitions (`thinking` -> `working`) via `editMessageMedia` are instant JSON calls.
 */
export class SpriteFileIdCache {
  private readonly cache = new Map<string, string>();

  private key(asset: ResolvedSpriteAsset): string {
    return `${asset.path}:${Math.floor(asset.mtimeMs)}:${asset.sizeBytes}`;
  }

  get(asset: ResolvedSpriteAsset): string | null {
    return this.cache.get(this.key(asset)) ?? null;
  }

  set(asset: ResolvedSpriteAsset, fileId: string): void {
    const clean = fileId.trim();
    if (!clean) return;
    if (this.cache.size > 64) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(this.key(asset), clean);
  }

  delete(asset: ResolvedSpriteAsset): void {
    this.cache.delete(this.key(asset));
  }

  clear(): void {
    this.cache.clear();
  }
}

/**
 * Formats a compact, Telegram-safe media caption (max 1024 chars) for the live sprite activity card.
 */
export function formatSpriteActivityCaption(
  state: SpriteActivityState,
  detailText?: string,
  maxLen = 900,
  sigil = "☀",
): string {
  const s = sigil.trim() || "☀";
  const header =
    state === "thinking"
      ? `${s} Thinking…`
      : state === "working"
        ? `${s} Working…`
        : state === "listening"
          ? "🎙 Listening…"
          : state === "celebrating"
            ? `${s} Done!`
            : `${s} Ready`;
  const cleanDetail = (detailText ?? "").trim();
  if (!cleanDetail) return header;
  // Strip redundant `_Working…_` subheader lines so the sprite card caption stays crisp and uncluttered
  const stripped = cleanDetail
    .replace(/^_Working…_\s*\n?/i, "")
    .replace(/\n\n_Working…_\s*\n/i, "\n\n")
    .trim();
  if (!stripped) return header;
  const combined = `${header}\n${stripped}`;
  if (combined.length <= maxLen) return combined;
  return `${combined.slice(0, Math.max(20, maxLen - 1)).trimEnd()}…`;
}
