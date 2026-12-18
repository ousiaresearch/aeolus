import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveOptionalSkillsDir } from "../runtime/selfBinary.js";

export interface OptionalPackMeta {
  id: string;
  title: string;
  description: string;
}

export interface OptionalSkillEntry {
  id: string;
  pack: string;
  path: string;
  tagline: string;
  platforms?: NodeJS.Platform[];
  requiresBins?: string[];
  anyBins?: string[];
}

export interface OptionalSkillCatalog {
  version: number;
  rootDir: string;
  packs: OptionalPackMeta[];
  skills: OptionalSkillEntry[];
}

export interface SkillEligibilityEnv {
  platform?: NodeJS.Platform;
  hasBin?: (bin: string) => boolean;
}

export interface SkillEligibilityResult {
  eligible: boolean;
  platformOk: boolean;
  binsOk: boolean;
  reasons: string[];
  missingBins: string[];
}

function defaultHasBin(bin: string): boolean {
  if (typeof Bun !== "undefined" && typeof Bun.which === "function") {
    return Bun.which(bin) !== null;
  }
  return false;
}

function formatPlatformName(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "macOS";
  if (platform === "linux") return "Linux";
  if (platform === "win32") return "Windows";
  return platform;
}

/**
 * Loads the declarative Tier 2 `optional-skills/catalog.json` manifest from either
 * an explicit directory, the local repo checkout, or the extracted standalone binary bundle.
 */
export function loadOptionalSkillCatalog(optionalDir?: string): OptionalSkillCatalog {
  const rootDir = resolve(optionalDir ?? resolveOptionalSkillsDir());
  const manifestPath = join(rootDir, "catalog.json");
  if (!existsSync(manifestPath)) {
    return { version: 1, rootDir, packs: [], skills: [] };
  }

  try {
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      version?: unknown;
      packs?: unknown;
      skills?: unknown;
    };
    const packs: OptionalPackMeta[] = Array.isArray(raw.packs)
      ? raw.packs
          .filter(
            (p): p is OptionalPackMeta =>
              !!p &&
              typeof p === "object" &&
              typeof (p as OptionalPackMeta).id === "string" &&
              typeof (p as OptionalPackMeta).title === "string",
          )
          .map((p) => ({
            id: p.id.trim().toLowerCase(),
            title: p.title.trim(),
            description: typeof p.description === "string" ? p.description.trim() : "",
          }))
      : [];

    const skills: OptionalSkillEntry[] = Array.isArray(raw.skills)
      ? raw.skills
          .filter(
            (s): s is OptionalSkillEntry =>
              !!s &&
              typeof s === "object" &&
              typeof (s as OptionalSkillEntry).id === "string" &&
              typeof (s as OptionalSkillEntry).pack === "string" &&
              typeof (s as OptionalSkillEntry).path === "string",
          )
          .map((s) => ({
            id: s.id.trim().toLowerCase(),
            pack: s.pack.trim().toLowerCase(),
            path: s.path.trim().replace(/^\/+|\/+$/g, ""),
            tagline: typeof s.tagline === "string" ? s.tagline.trim() : "",
            platforms: Array.isArray(s.platforms)
              ? (s.platforms.filter((p) => typeof p === "string") as NodeJS.Platform[])
              : undefined,
            requiresBins: Array.isArray(s.requiresBins)
              ? s.requiresBins.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
              : undefined,
            anyBins: Array.isArray(s.anyBins)
              ? s.anyBins.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
              : undefined,
          }))
      : [];

    return {
      version: typeof raw.version === "number" ? raw.version : 1,
      rootDir,
      packs,
      skills,
    };
  } catch (err) {
    console.warn(
      `[aeolus] Failed to load optional skill catalog at ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { version: 1, rootDir, packs: [], skills: [] };
  }
}

/**
 * Evaluates whether an optional skill is eligible on the current (or injected) OS and PATH.
 * Pure and deterministic so tests can verify macOS/Linux/binary gates cleanly.
 */
export function evaluateSkillEligibility(
  entry: OptionalSkillEntry,
  env?: SkillEligibilityEnv,
): SkillEligibilityResult {
  const platform = env?.platform ?? process.platform;
  const hasBin = env?.hasBin ?? defaultHasBin;
  const reasons: string[] = [];
  const missingBins: string[] = [];

  let platformOk = true;
  if (entry.platforms && entry.platforms.length > 0 && !entry.platforms.includes(platform)) {
    platformOk = false;
    const allowed = entry.platforms.map(formatPlatformName).join("/");
    reasons.push(`${allowed} only (current: ${formatPlatformName(platform)})`);
  }

  let binsOk = true;
  if (entry.requiresBins && entry.requiresBins.length > 0) {
    for (const bin of entry.requiresBins) {
      if (!hasBin(bin)) {
        binsOk = false;
        missingBins.push(bin);
      }
    }
    if (missingBins.length > 0) {
      reasons.push(`missing required binary: ${missingBins.join(", ")}`);
    }
  }

  if (entry.anyBins && entry.anyBins.length > 0) {
    const anyPresent = entry.anyBins.some((bin) => hasBin(bin));
    if (!anyPresent) {
      binsOk = false;
      for (const bin of entry.anyBins) {
        if (!missingBins.includes(bin)) missingBins.push(bin);
      }
      reasons.push(`requires one of: ${entry.anyBins.join(" or ")}`);
    }
  }

  return {
    eligible: platformOk && binsOk,
    platformOk,
    binsOk,
    reasons,
    missingBins,
  };
}

export function resolveOptionalSkillDir(
  entry: OptionalSkillEntry,
  catalog: OptionalSkillCatalog,
): string {
  const resolved = resolve(catalog.rootDir, entry.path);
  const rootPrefix = `${resolve(catalog.rootDir)}/`;
  if (!resolved.startsWith(rootPrefix) && resolved !== resolve(catalog.rootDir)) {
    throw new Error(`Optional skill path escapes catalog root: ${entry.path}`);
  }
  return resolved;
}

export function findOptionalSkill(
  id: string,
  catalog?: OptionalSkillCatalog,
): { entry: OptionalSkillEntry; dir: string } | null {
  const clean = id.trim().toLowerCase();
  if (!clean) return null;
  const cat = catalog ?? loadOptionalSkillCatalog();
  const entry = cat.skills.find((s) => s.id === clean);
  if (!entry) return null;
  const dir = resolveOptionalSkillDir(entry, cat);
  if (!existsSync(join(dir, "SKILL.md"))) return null;
  return { entry, dir };
}

export function findOptionalPack(
  packId: string,
  catalog?: OptionalSkillCatalog,
): { pack: OptionalPackMeta; skills: Array<{ entry: OptionalSkillEntry; dir: string }> } | null {
  const clean = packId.trim().toLowerCase();
  if (!clean) return null;
  const cat = catalog ?? loadOptionalSkillCatalog();
  const pack = cat.packs.find((p) => p.id === clean);
  if (!pack) return null;
  const skills: Array<{ entry: OptionalSkillEntry; dir: string }> = [];
  for (const entry of cat.skills) {
    if (entry.pack !== pack.id) continue;
    const dir = resolveOptionalSkillDir(entry, cat);
    if (existsSync(join(dir, "SKILL.md"))) {
      skills.push({ entry, dir });
    }
  }
  return { pack, skills };
}
