import { randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { validatePublicRecallUrl } from "./deepRecall.js";
import { AEOLUS_DIR } from "./discovery.js";
import { timezoneFallbackCoords } from "./skyMath.js";

export const WORLDS_FILENAME = "worlds.json";
export const WORLDS_DIRNAME = "worlds";
export const DEFAULT_WORLD_ID = "far-watch";
export const SAFE_WORLD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_WORLD_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_WORLD_FILES = 128;
const MAX_WALK_DEPTH = 3;
const MAX_REDIRECTS = 3;
const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const WEATHER_TIMEOUT_MS = 6_000;
const REMOTE_TIMEOUT_MS = 10_000;

const ALLOWED_ASSET_EXTENSIONS = new Set([".json", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const ALLOWED_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const SCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

export type WorldCategory = "observatory" | "pixel" | "atmosphere" | "focus" | "custom";

export type WorldCapability =
  | "timeOfDay"
  | "location"
  | "ephemeris"
  | "weather"
  | "agents"
  | "companion"
  | "pointer"
  | "spritePack";

export interface WorldSpec {
  id: string;
  name: string;
  tagline: string;
  category: WorldCategory;
  capabilities: readonly WorldCapability[];
  license: string;
  builtin: boolean;
  sandboxed?: boolean;
  allowScript?: boolean;
  reducedMotionDefault?: boolean;
  source?: string;
  installedAt?: string;
  spritePack?: boolean;
  hasSprites?: boolean;
}

export const BUILTIN_WORLDS: readonly WorldSpec[] = [
  {
    id: "far-watch",
    name: "Far Watch",
    tagline: "Live observatory sky dome with real stars, Moon, Sun, and agents on watch.",
    category: "observatory",
    capabilities: ["timeOfDay", "location", "ephemeris", "agents", "companion", "pointer"],
    license: "MIT (Ousia Research)",
    builtin: true,
  },
  {
    id: "nouns-square",
    name: "Nouns Square",
    tagline: "CC0 pixel courtyard populated by deterministic noggles agent avatars.",
    category: "pixel",
    capabilities: ["timeOfDay", "agents", "companion", "pointer"],
    license: "CC0",
    builtin: true,
  },
  {
    id: "orrery-1911",
    name: "Orrery 1911",
    tagline: "Brass J2000 planetary orrery driven by Keplerian orbital elements.",
    category: "observatory",
    capabilities: ["ephemeris", "agents", "pointer"],
    license: "MIT (Ousia Research)",
    builtin: true,
  },
  {
    id: "wind-atlas",
    name: "Wind Atlas",
    tagline: "Atmospheric streamline map reacting to live regional wind and cloud cover.",
    category: "atmosphere",
    capabilities: ["timeOfDay", "location", "weather", "agents", "pointer"],
    license: "MIT (Ousia Research)",
    builtin: true,
  },
  {
    id: "scriptorium",
    name: "Scriptorium",
    tagline: "Quiet lamplit study desk tracking active companions and focus cadence.",
    category: "atmosphere",
    capabilities: ["timeOfDay", "agents", "companion", "pointer"],
    license: "MIT (Ousia Research)",
    builtin: true,
  },
  {
    id: "rain-greenhouse",
    name: "Rain Greenhouse",
    tagline: "Glass conservatory responding to live precipitation, sky light, and breeze.",
    category: "atmosphere",
    capabilities: ["timeOfDay", "location", "weather", "pointer"],
    license: "MIT (Ousia Research)",
    builtin: true,
  },
  {
    id: "meadow-32",
    name: "Meadow 32",
    tagline: "32-bit pixel meadow supporting custom drop-in sprite packs.",
    category: "pixel",
    capabilities: ["timeOfDay", "agents", "companion", "pointer", "spritePack"],
    license: "MIT (Ousia Research) + BYO Packs",
    builtin: true,
  },
  {
    id: "field-instrument",
    name: "Field Instrument",
    tagline: "Minimalist high-contrast instrument panel with reduced motion by default.",
    category: "focus",
    capabilities: [],
    license: "MIT (Ousia Research)",
    builtin: true,
    reducedMotionDefault: true,
  },
];

const BUILTIN_WORLD_IDS = new Set(BUILTIN_WORLDS.map((w) => w.id));

export interface StoredWorldLocation {
  lat: number;
  lon: number;
  label: string;
  updatedAt: string;
}

export interface WorldsState {
  activeWorldId: string;
  location?: StoredWorldLocation;
  showConstellationLabels?: boolean;
  skyOffsetMinutes?: number;
}

export interface InstalledWorldManifest {
  id: string;
  name: string;
  tagline?: string;
  category?: WorldCategory;
  capabilities?: WorldCapability[];
  license?: string;
  spritePack?: boolean;
  sprites?: string[];
  reducedMotionDefault?: boolean;
  sandboxed: true;
  allowScript: boolean;
  installedAt: string;
  source: string;
}

export interface WorldSpriteFile {
  name: string;
  relativePath: string;
  absolutePath: string;
  bytes: number;
  ext: string;
}

export interface WorldWeatherResult {
  ok: boolean;
  temperatureC?: number;
  windSpeedKmh: number;
  windDirectionDeg: number;
  cloudCover: number;
  precipitationMm: number;
  isRaining: boolean;
  isSnowing: boolean;
  weatherCode: number;
  isDay?: boolean;
  cached: boolean;
  lat?: number;
  lon?: number;
  fetchedAt?: string;
}

export interface EffectiveWorldLocation {
  lat: number;
  lon: number;
  label: string;
  approximate: boolean;
  updatedAt?: string;
}

export interface WorldsSnapshot {
  activeWorldId: string;
  worlds: WorldSpec[];
  installedWorlds: WorldSpec[];
  effectiveLocation: EffectiveWorldLocation;
  hasExplicitLocation: boolean;
  showConstellationLabels: boolean;
  skyOffsetMinutes: number;
}

export function getWorldsStatePath(dir = AEOLUS_DIR): string {
  return join(dir, WORLDS_FILENAME);
}

export function getWorldsInstallRoot(dir = AEOLUS_DIR): string {
  return join(dir, WORLDS_DIRNAME);
}

/** Coarse privacy rounding (~1.1 km at equator) so raw GPS coordinates are never stored. */
export function roundWorldCoord(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function validateCoords(
  lat: number,
  lon: number,
): { ok: true; lat: number; lon: number } | { ok: false; error: string } {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, error: "Latitude and longitude must be finite numbers." };
  }
  if (lat < -90 || lat > 90) {
    return { ok: false, error: `Latitude ${lat} out of range [-90, 90].` };
  }
  if (lon < -180 || lon > 180) {
    return { ok: false, error: `Longitude ${lon} out of range [-180, 180].` };
  }
  return { ok: true, lat: roundWorldCoord(lat), lon: roundWorldCoord(lon) };
}

function defaultWorldsState(): WorldsState {
  return {
    activeWorldId: DEFAULT_WORLD_ID,
    showConstellationLabels: false,
    skyOffsetMinutes: 0,
  };
}

function quarantineCorruptWorldsFile(path: string, err: unknown): string | undefined {
  const suffix = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const quarantinePath = `${path}.corrupt-${suffix}`;
  try {
    try {
      renameSync(path, quarantinePath);
    } catch {
      copyFileSync(path, quarantinePath);
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[worlds] Corrupt worlds JSON at ${path} quarantined to ${quarantinePath} (${detail}); falling back to ${DEFAULT_WORLD_ID}.`,
    );
    return quarantinePath;
  } catch (qErr) {
    const detail = qErr instanceof Error ? qErr.message : String(qErr);
    console.warn(
      `[worlds] Corrupt worlds JSON at ${path} could not be quarantined (${detail}); falling back to ${DEFAULT_WORLD_ID}.`,
    );
    return undefined;
  }
}

export function loadWorldsState(dir = AEOLUS_DIR): WorldsState {
  const path = getWorldsStatePath(dir);
  if (!existsSync(path)) return defaultWorldsState();
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object at root");
    }
    const raw = parsed as Partial<WorldsState>;
    const activeWorldId =
      typeof raw.activeWorldId === "string" && SAFE_WORLD_ID_RE.test(raw.activeWorldId)
        ? raw.activeWorldId
        : DEFAULT_WORLD_ID;

    let location: StoredWorldLocation | undefined;
    if (raw.location && typeof raw.location === "object") {
      const check = validateCoords(Number(raw.location.lat), Number(raw.location.lon));
      if (check.ok) {
        location = {
          lat: check.lat,
          lon: check.lon,
          label:
            typeof raw.location.label === "string" && raw.location.label.trim()
              ? raw.location.label.trim().slice(0, 80)
              : `${check.lat}, ${check.lon}`,
          updatedAt:
            typeof raw.location.updatedAt === "string" && raw.location.updatedAt
              ? raw.location.updatedAt
              : new Date().toISOString(),
        };
      }
    }

    const skyOffsetMinutes =
      typeof raw.skyOffsetMinutes === "number" && Number.isFinite(raw.skyOffsetMinutes)
        ? Math.max(-1440, Math.min(1440, Math.round(raw.skyOffsetMinutes)))
        : 0;

    return {
      activeWorldId,
      ...(location ? { location } : {}),
      showConstellationLabels: Boolean(raw.showConstellationLabels),
      skyOffsetMinutes,
    };
  } catch (err) {
    quarantineCorruptWorldsFile(path, err);
    return defaultWorldsState();
  }
}

export function saveWorldsState(state: WorldsState, dir = AEOLUS_DIR): WorldsState {
  const path = getWorldsStatePath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  const normalized: WorldsState = {
    activeWorldId: SAFE_WORLD_ID_RE.test(state.activeWorldId)
      ? state.activeWorldId
      : DEFAULT_WORLD_ID,
    showConstellationLabels: Boolean(state.showConstellationLabels),
    skyOffsetMinutes:
      typeof state.skyOffsetMinutes === "number" && Number.isFinite(state.skyOffsetMinutes)
        ? Math.max(-1440, Math.min(1440, Math.round(state.skyOffsetMinutes)))
        : 0,
  };

  if (state.location) {
    const check = validateCoords(state.location.lat, state.location.lon);
    if (!check.ok) {
      throw new Error(check.error);
    }
    normalized.location = {
      lat: check.lat,
      lon: check.lon,
      label: state.location.label.trim().slice(0, 80) || `${check.lat}, ${check.lon}`,
      updatedAt: state.location.updatedAt || new Date().toISOString(),
    };
  }

  const tmp = `${path}.tmp.${process.pid}.${Date.now()}.${randomBytes(6).toString("hex")}`;
  writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore
  }
  return normalized;
}

const VALID_CATEGORIES = new Set<WorldCategory>([
  "observatory",
  "pixel",
  "atmosphere",
  "focus",
  "custom",
]);
const VALID_CAPABILITIES = new Set<WorldCapability>([
  "timeOfDay",
  "location",
  "ephemeris",
  "weather",
  "agents",
  "companion",
  "pointer",
  "spritePack",
]);

function validateCustomWorldId(id: string): { ok: true; id: string } | { ok: false; error: string } {
  if (!SAFE_WORLD_ID_RE.test(id)) {
    return {
      ok: false,
      error: `Invalid world ID "${id}": must match ${SAFE_WORLD_ID_RE.source} (lowercase alphanumeric, '_' or '-').`,
    };
  }
  if (BUILTIN_WORLD_IDS.has(id)) {
    return {
      ok: false,
      error: `World ID "${id}" is reserved for a built-in world.`,
    };
  }
  return { ok: true, id };
}

function parseManifest(
  rawText: string,
  opts: { idOverride?: string; allowScript: boolean; source: string },
): { ok: true; manifest: InstalledWorldManifest } | { ok: false; error: string } {
  if (Buffer.byteLength(rawText, "utf8") > MAX_MANIFEST_BYTES) {
    return { ok: false, error: `world.json exceeds ${MAX_MANIFEST_BYTES / 1024} KB limit.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid world.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "world.json must contain a JSON object at the root." };
  }
  const raw = parsed as Record<string, unknown>;
  const candidateId = (opts.idOverride ?? (typeof raw.id === "string" ? raw.id : "")).trim();
  const idCheck = validateCustomWorldId(candidateId);
  if (!idCheck.ok) return idCheck;

  const name =
    typeof raw.name === "string" && raw.name.trim()
      ? raw.name.trim().slice(0, 64)
      : idCheck.id;
  const tagline =
    typeof raw.tagline === "string" && raw.tagline.trim()
      ? raw.tagline.trim().slice(0, 180)
      : "Installed custom world pack.";
  const category: WorldCategory =
    typeof raw.category === "string" && VALID_CATEGORIES.has(raw.category as WorldCategory)
      ? (raw.category as WorldCategory)
      : "custom";
  const capabilities = Array.isArray(raw.capabilities)
    ? Array.from(
        new Set(
          raw.capabilities.filter(
            (c): c is WorldCapability =>
              typeof c === "string" && VALID_CAPABILITIES.has(c as WorldCapability),
          ),
        ),
      )
    : [];
  const license =
    typeof raw.license === "string" && raw.license.trim()
      ? raw.license.trim().slice(0, 64)
      : "Custom";
  const sprites = Array.isArray(raw.sprites)
    ? raw.sprites.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : undefined;
  const spritePack = Boolean(raw.spritePack) || capabilities.includes("spritePack") || Boolean(sprites?.length);

  return {
    ok: true,
    manifest: {
      id: idCheck.id,
      name,
      tagline,
      category,
      capabilities: spritePack && !capabilities.includes("spritePack")
        ? [...capabilities, "spritePack"]
        : capabilities,
      license,
      spritePack,
      ...(sprites ? { sprites } : {}),
      ...(raw.reducedMotionDefault === true ? { reducedMotionDefault: true } : {}),
      sandboxed: true,
      allowScript: opts.allowScript,
      installedAt: new Date().toISOString(),
      source: opts.source,
    },
  };
}

function isAllowedExtension(filePath: string, allowScript: boolean): boolean {
  const ext = extname(filePath).toLowerCase();
  if (ALLOWED_ASSET_EXTENSIONS.has(ext)) return true;
  if (allowScript && SCRIPT_EXTENSIONS.has(ext)) return true;
  return false;
}

function normalizeSpriteAssetName(raw: string): string | null {
  const cleaned = raw.trim().replace(/^sprites\//i, "");
  if (!cleaned || cleaned.includes("..") || cleaned.includes("\\") || cleaned.startsWith("/")) {
    return null;
  }
  const segments = cleaned.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))) {
    return null;
  }
  const ext = extname(cleaned).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return null;
  return cleaned;
}

function ensureSafeChildPath(baseDir: string, childPath: string): boolean {
  const resolvedBase = resolve(baseDir);
  const resolvedChild = resolve(childPath);
  const rel = relative(resolvedBase, resolvedChild);
  return rel !== "" && !rel.startsWith("..") && !rel.includes(`..${process.platform === "win32" ? "\\" : "/"}`);
}

function atomicSwapInstallDir(
  installRoot: string,
  worldId: string,
  stageDir: string,
): string {
  const targetDir = join(installRoot, worldId);
  if (!ensureSafeChildPath(installRoot, targetDir)) {
    throw new Error(`Unsafe target install path for "${worldId}".`);
  }
  const backupDir = join(installRoot, `.bak-${worldId}-${Date.now()}-${randomBytes(4).toString("hex")}`);
  let movedExisting = false;
  try {
    if (existsSync(targetDir)) {
      renameSync(targetDir, backupDir);
      movedExisting = true;
    }
    renameSync(stageDir, targetDir);
    if (movedExisting) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    return targetDir;
  } catch (err) {
    if (movedExisting && existsSync(backupDir) && !existsSync(targetDir)) {
      try {
        renameSync(backupDir, targetDir);
      } catch {
        // leave backup intact for recovery
      }
    }
    rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }
}

function readInstalledManifest(worldDir: string, fallbackId: string): WorldSpec | null {
  const manifestPath = join(worldDir, "world.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const stat = lstatSync(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_MANIFEST_BYTES) return null;
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<InstalledWorldManifest>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const id = typeof raw.id === "string" && SAFE_WORLD_ID_RE.test(raw.id) ? raw.id : fallbackId;
    if (!SAFE_WORLD_ID_RE.test(id) || BUILTIN_WORLD_IDS.has(id)) return null;
    const capabilities = Array.isArray(raw.capabilities)
      ? raw.capabilities.filter((c): c is WorldCapability =>
          typeof c === "string" && VALID_CAPABILITIES.has(c as WorldCapability),
        )
      : [];
    const spritesDir = join(worldDir, "sprites");
    const hasSprites =
      existsSync(spritesDir) &&
      (() => {
        try {
          return statSync(spritesDir).isDirectory() && resolveSpritesFromDir(spritesDir).length > 0;
        } catch {
          return false;
        }
      })();
    return {
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
      tagline:
        typeof raw.tagline === "string" && raw.tagline.trim()
          ? raw.tagline.trim()
          : "Installed custom world pack.",
      category:
        typeof raw.category === "string" && VALID_CATEGORIES.has(raw.category as WorldCategory)
          ? (raw.category as WorldCategory)
          : "custom",
      capabilities,
      license: typeof raw.license === "string" && raw.license.trim() ? raw.license.trim() : "Custom",
      builtin: false,
      sandboxed: true,
      allowScript: raw.allowScript === true,
      ...(raw.reducedMotionDefault === true ? { reducedMotionDefault: true } : {}),
      ...(typeof raw.source === "string" ? { source: raw.source } : {}),
      ...(typeof raw.installedAt === "string" ? { installedAt: raw.installedAt } : {}),
      spritePack: Boolean(raw.spritePack) || hasSprites || capabilities.includes("spritePack"),
      hasSprites,
    };
  } catch {
    return null;
  }
}

export interface WorldInstallResult {
  ok: boolean;
  world?: WorldSpec;
  installPath?: string;
  copiedFiles?: number;
  error?: string;
}

/**
 * Install a custom world or Meadow-32 sprite pack from a local directory into
 * `<profileDir>/worlds/<id>/` using strict extension allowlists, byte caps,
 * symlink skipping, sandboxing (`allowScript: false` by default), and atomic
 * sibling temp-swap.
 */
export function installWorldFromLocalDir(
  srcDir: string,
  opts?: { dir?: string; id?: string; allowScript?: boolean },
): WorldInstallResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const allowScript = opts?.allowScript === true;
  const resolvedSrc = resolve(srcDir);

  if (!existsSync(resolvedSrc)) {
    return { ok: false, error: `Source directory does not exist: ${srcDir}` };
  }
  let srcRootReal: string;
  try {
    const srcStat = statSync(resolvedSrc);
    if (!srcStat.isDirectory()) {
      return { ok: false, error: `Source path is not a directory: ${srcDir}` };
    }
    srcRootReal = realpathSync(resolvedSrc);
  } catch (err) {
    return { ok: false, error: `Cannot read source directory: ${err instanceof Error ? err.message : String(err)}` };
  }

  const manifestSrc = join(srcRootReal, "world.json");
  if (!existsSync(manifestSrc)) {
    return { ok: false, error: `Missing world.json in ${srcDir}` };
  }
  let manifestText: string;
  try {
    const mStat = lstatSync(manifestSrc);
    if (!mStat.isFile() || mStat.isSymbolicLink()) {
      return { ok: false, error: "world.json must be a regular file (symlinks are blocked)." };
    }
    if (mStat.size > MAX_MANIFEST_BYTES) {
      return { ok: false, error: `world.json exceeds ${MAX_MANIFEST_BYTES / 1024} KB limit.` };
    }
    manifestText = readFileSync(manifestSrc, "utf8");
  } catch (err) {
    return { ok: false, error: `Failed reading world.json: ${err instanceof Error ? err.message : String(err)}` };
  }

  const parsed = parseManifest(manifestText, {
    idOverride: opts?.id,
    allowScript,
    source: `local:${resolvedSrc}`,
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const installRoot = getWorldsInstallRoot(dir);
  mkdirSync(installRoot, { recursive: true, mode: 0o700 });
  const stageDir = join(
    installRoot,
    `.tmp-install-${parsed.manifest.id}-${process.pid}-${Date.now()}-${randomBytes(6).toString("hex")}`,
  );
  mkdirSync(stageDir, { recursive: true, mode: 0o700 });

  let copiedFiles = 0;
  let totalBytes = 0;

  try {
    const walk = (curDir: string, depth: number): void => {
      if (depth > MAX_WALK_DEPTH) return;
      const entries = readdirSync(curDir).sort();
      for (const entry of entries) {
        if (entry.startsWith(".") || entry === "node_modules") continue;
        const abs = join(curDir, entry);
        const st = lstatSync(abs);
        if (st.isSymbolicLink()) continue;
        const rel = relative(srcRootReal, abs);
        if (rel.startsWith("..")) continue;
        if (st.isDirectory()) {
          walk(abs, depth + 1);
          continue;
        }
        if (!st.isFile()) continue;
        if (rel === "world.json") continue;
        if (!isAllowedExtension(entry, allowScript)) continue;
        if (copiedFiles >= MAX_WORLD_FILES) {
          throw new Error(`World pack exceeds maximum file count (${MAX_WORLD_FILES}).`);
        }
        if (st.size > MAX_ASSET_BYTES) {
          throw new Error(`Asset "${rel}" exceeds ${MAX_ASSET_BYTES / (1024 * 1024)} MB limit.`);
        }
        totalBytes += st.size;
        if (totalBytes > MAX_WORLD_TOTAL_BYTES) {
          throw new Error(`World pack exceeds ${MAX_WORLD_TOTAL_BYTES / (1024 * 1024)} MB total size limit.`);
        }
        const dest = join(stageDir, rel);
        if (!ensureSafeChildPath(stageDir, dest)) {
          throw new Error(`Unsafe asset path "${rel}".`);
        }
        mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
        copyFileSync(abs, dest);
        try {
          chmodSync(dest, 0o600);
        } catch {
          // ignore
        }
        copiedFiles += 1;
      }
    };

    walk(srcRootReal, 0);
    const manifestDest = join(stageDir, "world.json");
    writeFileSync(manifestDest, `${JSON.stringify(parsed.manifest, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    copiedFiles += 1;

    const installPath = atomicSwapInstallDir(installRoot, parsed.manifest.id, stageDir);
    const world = readInstalledManifest(installPath, parsed.manifest.id);
    if (!world) {
      return { ok: false, error: "Installed world manifest failed post-install verification." };
    }
    return { ok: true, world, installPath, copiedFiles };
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchPublicBytesWithCap(
  initialUrl: string,
  fetchImpl: typeof fetch,
  maxBytes: number,
  timeoutMs: number,
): Promise<{ ok: true; bytes: Uint8Array; finalUrl: string } | { ok: false; error: string }> {
  const initialCheck = validatePublicRecallUrl(initialUrl);
  if (!initialCheck.ok) {
    return { ok: false, error: `Blocked unsafe URL: ${initialCheck.reason}` };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = initialCheck.url.toString();

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "Aeolus-Worlds/0.3" },
      });

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        const location = res.headers.get("location");
        if (!location) {
          return { ok: false, error: `Redirect (HTTP ${res.status}) missing Location header.` };
        }
        if (hop >= MAX_REDIRECTS) {
          return { ok: false, error: `Too many redirects (max ${MAX_REDIRECTS}).` };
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
        return { ok: false, error: `Remote fetch failed (HTTP ${res.status}) for ${currentUrl}` };
      }

      const declaredLen = res.headers.get("content-length");
      if (declaredLen !== null) {
        const parsedLen = Number.parseInt(declaredLen, 10);
        if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
          await res.body?.cancel().catch(() => {});
          return { ok: false, error: `Remote file exceeds ${Math.round(maxBytes / 1024)} KB size limit.` };
        }
      }

      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              return { ok: false, error: `Remote file exceeds ${Math.round(maxBytes / 1024)} KB size limit.` };
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return { ok: true, bytes: merged, finalUrl: currentUrl };
      }

      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        return { ok: false, error: `Remote file exceeds ${Math.round(maxBytes / 1024)} KB size limit.` };
      }
      return { ok: true, bytes: buf, finalUrl: currentUrl };
    }
    return { ok: false, error: `Too many redirects (max ${MAX_REDIRECTS}).` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Fetch error: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

function parseGitWorldSpec(
  gitSpec: string,
): { ok: true; rawBaseUrl: string; source: string } | { ok: false; error: string } {
  const trimmed = gitSpec.trim();
  const match = trimmed.match(
    /^(?:git:|github:)([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/([^@\s]+))?(?:@([a-zA-Z0-9_./-]+))?$/,
  );
  if (!match) {
    return {
      ok: false,
      error: `Invalid git world spec "${gitSpec}". Use git:owner/repo[/subpath][@ref].`,
    };
  }
  const owner = match[1]!;
  const repo = match[2]!;
  const subpath = (match[3] ?? "").replace(/^\/+|\/+$/g, "");
  const ref = (match[4] ?? "main").replace(/^\/+|\/+$/g, "") || "main";
  if (
    owner.includes("..") ||
    repo.includes("..") ||
    subpath.includes("..") ||
    subpath.includes("\\") ||
    ref.includes("..")
  ) {
    return { ok: false, error: `Unsafe path segment in git world spec "${gitSpec}".` };
  }
  const basePath = subpath ? `${owner}/${repo}/${ref}/${subpath}` : `${owner}/${repo}/${ref}`;
  return {
    ok: true,
    rawBaseUrl: `https://raw.githubusercontent.com/${basePath}`,
    source: `git:${owner}/${repo}${subpath ? `/${subpath}` : ""}@${ref}`,
  };
}

/**
 * Install a custom world or sprite pack from `git:owner/repo[/subpath][@ref]`.
 * Fetches `world.json` and any declared safe `sprites/` image assets using
 * manual redirect SSRF verification, strict byte caps, and atomic swap install.
 */
export async function installWorldFromGitSpec(
  gitSpec: string,
  opts?: {
    dir?: string;
    id?: string;
    allowScript?: boolean;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<WorldInstallResult> {
  const spec = parseGitWorldSpec(gitSpec);
  if (!spec.ok) return { ok: false, error: spec.error };

  const dir = opts?.dir ?? AEOLUS_DIR;
  const allowScript = opts?.allowScript === true;
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? REMOTE_TIMEOUT_MS;

  const manifestRes = await fetchPublicBytesWithCap(
    `${spec.rawBaseUrl}/world.json`,
    fetchImpl,
    MAX_MANIFEST_BYTES,
    timeoutMs,
  );
  if (!manifestRes.ok) return { ok: false, error: manifestRes.error };

  const manifestText = new TextDecoder("utf-8").decode(manifestRes.bytes);
  const parsed = parseManifest(manifestText, {
    idOverride: opts?.id,
    allowScript,
    source: spec.source,
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const installRoot = getWorldsInstallRoot(dir);
  mkdirSync(installRoot, { recursive: true, mode: 0o700 });
  const stageDir = join(
    installRoot,
    `.tmp-install-${parsed.manifest.id}-${process.pid}-${Date.now()}-${randomBytes(6).toString("hex")}`,
  );
  mkdirSync(stageDir, { recursive: true, mode: 0o700 });

  let copiedFiles = 0;
  let totalBytes = manifestRes.bytes.byteLength;

  try {
    const spriteList = parsed.manifest.sprites ?? [];
    if (spriteList.length > MAX_WORLD_FILES - 1) {
      throw new Error(`World pack declares too many sprites (max ${MAX_WORLD_FILES - 1}).`);
    }
    const fetchedSprites: string[] = [];
    for (const rawName of spriteList) {
      const normalizedName = normalizeSpriteAssetName(rawName);
      if (!normalizedName) {
        throw new Error(`Blocked unsafe or disallowed sprite asset "${rawName}".`);
      }
      const assetRes = await fetchPublicBytesWithCap(
        `${spec.rawBaseUrl}/sprites/${normalizedName}`,
        fetchImpl,
        MAX_ASSET_BYTES,
        timeoutMs,
      );
      if (!assetRes.ok) {
        throw new Error(`Failed fetching sprite "${normalizedName}": ${assetRes.error}`);
      }
      totalBytes += assetRes.bytes.byteLength;
      if (totalBytes > MAX_WORLD_TOTAL_BYTES) {
        throw new Error(`World pack exceeds ${MAX_WORLD_TOTAL_BYTES / (1024 * 1024)} MB total size limit.`);
      }
      const dest = join(stageDir, "sprites", normalizedName);
      if (!ensureSafeChildPath(stageDir, dest)) {
        throw new Error(`Unsafe destination path for sprite "${normalizedName}".`);
      }
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      writeFileSync(dest, assetRes.bytes, { mode: 0o600 });
      fetchedSprites.push(normalizedName);
      copiedFiles += 1;
    }

    const storedManifest: InstalledWorldManifest = {
      ...parsed.manifest,
      ...(fetchedSprites.length > 0 ? { sprites: fetchedSprites, spritePack: true } : {}),
    };
    writeFileSync(join(stageDir, "world.json"), `${JSON.stringify(storedManifest, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    copiedFiles += 1;

    const installPath = atomicSwapInstallDir(installRoot, parsed.manifest.id, stageDir);
    const world = readInstalledManifest(installPath, parsed.manifest.id);
    if (!world) {
      return { ok: false, error: "Installed world manifest failed post-install verification." };
    }
    return { ok: true, world, installPath, copiedFiles };
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function removeInstalledWorld(
  id: string,
  opts?: { dir?: string },
): { ok: boolean; error?: string; resetActive?: boolean } {
  const idCheck = validateCustomWorldId(id.trim());
  if (!idCheck.ok) return { ok: false, error: idCheck.error };

  const dir = opts?.dir ?? AEOLUS_DIR;
  const installRoot = getWorldsInstallRoot(dir);
  const targetDir = join(installRoot, idCheck.id);
  if (!ensureSafeChildPath(installRoot, targetDir)) {
    return { ok: false, error: `Unsafe world path for "${idCheck.id}".` };
  }
  if (!existsSync(targetDir)) {
    return { ok: false, error: `Custom world "${idCheck.id}" is not installed.` };
  }

  rmSync(targetDir, { recursive: true, force: true });

  const state = loadWorldsState(dir);
  let resetActive = false;
  if (state.activeWorldId === idCheck.id) {
    saveWorldsState({ ...state, activeWorldId: DEFAULT_WORLD_ID }, dir);
    resetActive = true;
  }
  return { ok: true, resetActive };
}

/** Merge the 8 built-in worlds with any valid installed custom worlds/sprite packs. */
export function listAvailableWorlds(dir = AEOLUS_DIR): WorldSpec[] {
  const result: WorldSpec[] = BUILTIN_WORLDS.map((w) => ({ ...w, capabilities: [...w.capabilities] }));
  const installRoot = getWorldsInstallRoot(dir);
  if (!existsSync(installRoot)) return result;

  let entries: string[];
  try {
    entries = readdirSync(installRoot).sort();
  } catch {
    return result;
  }

  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    if (!SAFE_WORLD_ID_RE.test(entry) || BUILTIN_WORLD_IDS.has(entry)) continue;
    const worldDir = join(installRoot, entry);
    try {
      const st = lstatSync(worldDir);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
    } catch {
      continue;
    }
    const spec = readInstalledManifest(worldDir, entry);
    if (spec) result.push(spec);
  }
  return result;
}

function resolveSpritesFromDir(spritesDir: string): WorldSpriteFile[] {
  if (!existsSync(spritesDir)) return [];
  let rootReal: string;
  try {
    const st = lstatSync(spritesDir);
    if (!st.isDirectory() || st.isSymbolicLink()) return [];
    rootReal = realpathSync(spritesDir);
  } catch {
    return [];
  }

  const out: WorldSpriteFile[] = [];
  const walk = (curDir: string, depth: number): void => {
    if (depth > MAX_WALK_DEPTH) return;
    let entries: string[];
    try {
      entries = readdirSync(curDir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const abs = join(curDir, entry);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;
      const ext = extname(entry).toLowerCase();
      if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) continue;
      let realFile: string;
      try {
        realFile = realpathSync(abs);
      } catch {
        continue;
      }
      if (!ensureSafeChildPath(rootReal, realFile)) continue;
      const rel = relative(rootReal, realFile).replace(/\\/g, "/");
      out.push({
        name: basename(realFile),
        relativePath: rel,
        absolutePath: realFile,
        bytes: st.size,
        ext,
      });
    }
  };
  walk(rootReal, 0);
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

/**
 * Resolve safe local sprite image files inside `<profileDir>/worlds/<id>/sprites/`
 * without permitting traversal or symlinks outside the pack's sprites directory.
 */
export function resolveWorldSpritePack(id: string, dir = AEOLUS_DIR): WorldSpriteFile[] {
  const trimmed = id.trim();
  if (!SAFE_WORLD_ID_RE.test(trimmed) || BUILTIN_WORLD_IDS.has(trimmed)) {
    return [];
  }
  const installRoot = getWorldsInstallRoot(dir);
  const worldDir = join(installRoot, trimmed);
  if (!ensureSafeChildPath(installRoot, worldDir)) return [];
  return resolveSpritesFromDir(join(worldDir, "sprites"));
}

interface WeatherCacheEntry {
  expiresAt: number;
  data: WorldWeatherResult;
}

const WEATHER_CACHE = new Map<string, WeatherCacheEntry>();

const RAIN_WEATHER_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const SNOW_WEATHER_CODES = new Set([71, 73, 75, 77, 85, 86]);

function fallbackWeatherResult(lat?: number, lon?: number): WorldWeatherResult {
  return {
    ok: false,
    windSpeedKmh: 8,
    windDirectionDeg: 245,
    cloudCover: 20,
    precipitationMm: 0,
    isRaining: false,
    isSnowing: false,
    weatherCode: 0,
    cached: false,
    ...(lat !== undefined ? { lat } : {}),
    ...(lon !== undefined ? { lon } : {}),
  };
}

export function clearWorldWeatherCache(): void {
  WEATHER_CACHE.clear();
}

/**
 * Server-side cached Open-Meteo weather fetch keyed by coarse rounded (lat, lon)
 * for 15 minutes so clients never leak coordinates directly to third parties.
 */
export async function fetchWorldWeather(
  coords: { lat: number; lon: number },
  opts?: { fetchImpl?: typeof fetch; nowMs?: number; timeoutMs?: number },
): Promise<WorldWeatherResult> {
  const check = validateCoords(coords.lat, coords.lon);
  if (!check.ok) return fallbackWeatherResult();

  const nowMs = opts?.nowMs ?? Date.now();
  const key = `${check.lat},${check.lon}`;
  const cached = WEATHER_CACHE.get(key);
  if (cached && cached.expiresAt > nowMs) {
    return { ...cached.data, cached: true };
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${check.lat}&longitude=${check.lon}` +
    `&current=temperature_2m,precipitation,rain,snowfall,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code,is_day`;
  const urlCheck = validatePublicRecallUrl(url);
  if (!urlCheck.ok) return fallbackWeatherResult(check.lat, check.lon);

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? WEATHER_TIMEOUT_MS);

  try {
    const res = await fetchImpl(urlCheck.url.toString(), {
      method: "GET",
      signal: controller.signal,
      headers: { "User-Agent": "Aeolus-Worlds/0.3" },
    });
    if (!res.ok) return fallbackWeatherResult(check.lat, check.lon);
    const body = (await res.json()) as { current?: Record<string, unknown> };
    const current = body?.current;
    if (!current || typeof current !== "object") {
      return fallbackWeatherResult(check.lat, check.lon);
    }

    const toNum = (v: unknown, fallback: number): number =>
      typeof v === "number" && Number.isFinite(v) ? v : fallback;

    const temperatureC =
      typeof current.temperature_2m === "number" && Number.isFinite(current.temperature_2m)
        ? current.temperature_2m
        : undefined;
    const precipitationMm = Math.max(0, toNum(current.precipitation, 0));
    const rainMm = Math.max(0, toNum(current.rain, 0));
    const snowfallCm = Math.max(0, toNum(current.snowfall, 0));
    const cloudCover = Math.max(0, Math.min(100, toNum(current.cloud_cover, 20)));
    const windSpeedKmh = Math.max(0, toNum(current.wind_speed_10m, 8));
    const windDirectionDeg = ((toNum(current.wind_direction_10m, 245) % 360) + 360) % 360;
    const weatherCode = Math.round(toNum(current.weather_code, 0));
    const isDay = typeof current.is_day === "number" ? current.is_day === 1 : undefined;
    const isSnowing = snowfallCm > 0 || SNOW_WEATHER_CODES.has(weatherCode);
    const isRaining =
      rainMm > 0 || (precipitationMm > 0 && !isSnowing) || RAIN_WEATHER_CODES.has(weatherCode);

    const data: WorldWeatherResult = {
      ok: true,
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      windSpeedKmh,
      windDirectionDeg,
      cloudCover,
      precipitationMm,
      isRaining,
      isSnowing,
      weatherCode,
      ...(isDay !== undefined ? { isDay } : {}),
      cached: false,
      lat: check.lat,
      lon: check.lon,
      fetchedAt: new Date(nowMs).toISOString(),
    };
    WEATHER_CACHE.set(key, { expiresAt: nowMs + WEATHER_CACHE_TTL_MS, data });
    return data;
  } catch {
    return fallbackWeatherResult(check.lat, check.lon);
  } finally {
    clearTimeout(timer);
  }
}

/** Produce a JSON-safe snapshot for `/api/worlds`, CLI, and Telegram surfaces. */
export function getWorldsSnapshot(opts?: { dir?: string; timeZone?: string }): WorldsSnapshot {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const state = loadWorldsState(dir);
  const worlds = listAvailableWorlds(dir);
  const installedWorlds = worlds.filter((w) => !w.builtin);
  const knownIds = new Set(worlds.map((w) => w.id));
  const activeWorldId = knownIds.has(state.activeWorldId) ? state.activeWorldId : DEFAULT_WORLD_ID;

  const effectiveLocation: EffectiveWorldLocation = state.location
    ? {
        lat: state.location.lat,
        lon: state.location.lon,
        label: state.location.label,
        approximate: false,
        updatedAt: state.location.updatedAt,
      }
    : timezoneFallbackCoords(opts?.timeZone);

  return {
    activeWorldId,
    worlds,
    installedWorlds,
    effectiveLocation,
    hasExplicitLocation: Boolean(state.location),
    showConstellationLabels: Boolean(state.showConstellationLabels),
    skyOffsetMinutes: state.skyOffsetMinutes ?? 0,
  };
}

function formatWorldsList(snapshot: WorldsSnapshot): string {
  const lines = [
    `Active world: ${snapshot.activeWorldId}`,
    `Location: ${snapshot.effectiveLocation.label} (${snapshot.effectiveLocation.lat}, ${snapshot.effectiveLocation.lon})${snapshot.effectiveLocation.approximate ? " [approx]" : ""}`,
    `Constellation labels: ${snapshot.showConstellationLabels ? "on" : "off"}`,
    "",
    "Available worlds:",
  ];
  for (const w of snapshot.worlds) {
    const marker = w.id === snapshot.activeWorldId ? "*" : " ";
    const tag = w.builtin ? w.category : `custom${w.sandboxed ? ", sandboxed" : ""}`;
    lines.push(`${marker} ${w.id} — ${w.name} (${tag})`);
  }
  return lines.join("\n");
}

function worldCommandHelp(): string {
  return [
    "Usage: /world <subcommand>",
    "  list | status                            Show active world, location, and catalog",
    "  use <id>                                 Switch active world",
    "  location <lat>,<lon> [label]             Set coarse (~1 km) location",
    "  location clear                           Clear explicit location (use timezone fallback)",
    "  labels on|off                            Toggle constellation labels",
    "  install <dir|git:owner/repo[@ref]> [--allow-script]",
    "                                           Install custom world or sprite pack",
    "  rm <id>                                  Remove installed custom world",
    "  help                                     Show this help",
  ].join("\n");
}

function tokenizeWorldArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (escaping) current += "\\";
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Execute a `/world` command string against `<profileDir>/worlds.json` and
 * `<profileDir>/worlds/`.
 */
export async function applyWorldCommand(
  rawArgs: string,
  opts?: { dir?: string; timeZone?: string; fetchImpl?: typeof fetch },
): Promise<{ ok: boolean; message: string; snapshot?: WorldsSnapshot }> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArgs.trim();
  const tokens = trimmed ? tokenizeWorldArgs(trimmed) : [];
  const sub = (tokens[0] ?? "status").toLowerCase();

  if (sub === "help" || sub === "-h" || sub === "--help") {
    return { ok: true, message: worldCommandHelp() };
  }

  if (sub === "list" || sub === "status") {
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    return { ok: true, message: formatWorldsList(snapshot), snapshot };
  }

  if (sub === "use") {
    const targetId = (tokens[1] ?? "").trim();
    if (!targetId) {
      return { ok: false, message: "Usage: /world use <id>" };
    }
    const worlds = listAvailableWorlds(dir);
    if (!worlds.some((w) => w.id === targetId)) {
      return { ok: false, message: `Unknown world "${targetId}". Run /world list to see available worlds.` };
    }
    const current = loadWorldsState(dir);
    saveWorldsState({ ...current, activeWorldId: targetId }, dir);
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    return { ok: true, message: `Active world set to "${targetId}".`, snapshot };
  }

  if (sub === "location") {
    const arg1 = (tokens[1] ?? "").trim();
    if (!arg1) {
      return { ok: false, message: "Usage: /world location <lat>,<lon> [label] | clear" };
    }
    const current = loadWorldsState(dir);
    if (arg1.toLowerCase() === "clear") {
      const { location: _removed, ...rest } = current;
      saveWorldsState(rest, dir);
      const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
      return {
        ok: true,
        message: `Explicit location cleared; using ${snapshot.effectiveLocation.label}.`,
        snapshot,
      };
    }

    const parts = arg1.split(",");
    if (parts.length !== 2) {
      return { ok: false, message: "Invalid coordinates. Use <lat>,<lon> (e.g. 39.45,-75.72)." };
    }
    const latRaw = Number(parts[0]!.trim());
    const lonRaw = Number(parts[1]!.trim());
    const check = validateCoords(latRaw, lonRaw);
    if (!check.ok) {
      return { ok: false, message: check.error };
    }
    const label = tokens.slice(2).join(" ").trim() || `${check.lat}, ${check.lon}`;
    saveWorldsState(
      {
        ...current,
        location: {
          lat: check.lat,
          lon: check.lon,
          label,
          updatedAt: new Date().toISOString(),
        },
      },
      dir,
    );
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    return {
      ok: true,
      message: `Location set to ${snapshot.effectiveLocation.label} (${check.lat}, ${check.lon}).`,
      snapshot,
    };
  }

  if (sub === "labels") {
    const mode = (tokens[1] ?? "").toLowerCase();
    if (mode !== "on" && mode !== "off") {
      return { ok: false, message: "Usage: /world labels on|off" };
    }
    const current = loadWorldsState(dir);
    saveWorldsState({ ...current, showConstellationLabels: mode === "on" }, dir);
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    return { ok: true, message: `Constellation labels turned ${mode}.`, snapshot };
  }

  if (sub === "install") {
    const rest = tokens.slice(1);
    const allowScript = rest.includes("--allow-script");
    const target = rest.find((t) => t !== "--allow-script");
    if (!target) {
      return {
        ok: false,
        message: "Usage: /world install <dir|git:owner/repo[@ref]> [--allow-script]",
      };
    }
    const isGit = /^(?:git:|github:)/i.test(target);
    const res = isGit
      ? await installWorldFromGitSpec(target, { dir, allowScript, fetchImpl: opts?.fetchImpl })
      : installWorldFromLocalDir(target, { dir, allowScript });
    if (!res.ok || !res.world) {
      return { ok: false, message: res.error ?? "World install failed." };
    }
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    return {
      ok: true,
      message: `Installed world "${res.world.id}" (${res.copiedFiles ?? 0} files, sandboxed=true, allowScript=${res.world.allowScript ? "true" : "false"}).`,
      snapshot,
    };
  }

  if (sub === "rm" || sub === "remove") {
    const id = (tokens[1] ?? "").trim();
    if (!id) {
      return { ok: false, message: "Usage: /world rm <id>" };
    }
    const res = removeInstalledWorld(id, { dir });
    if (!res.ok) {
      return { ok: false, message: res.error ?? "Failed removing world." };
    }
    const snapshot = getWorldsSnapshot({ dir, timeZone: opts?.timeZone });
    const suffix = res.resetActive ? ` Active world reset to "${DEFAULT_WORLD_ID}".` : "";
    return { ok: true, message: `Removed custom world "${id}".${suffix}`, snapshot };
  }

  return { ok: false, message: `Unknown subcommand "${sub}".\n${worldCommandHelp()}` };
}
