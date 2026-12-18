import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { BASE_AEOLUS_DIR } from "../store/profile.js";
import {
  AEOLUS_BUNDLE_HASH,
  AEOLUS_VERSION,
  EMBEDDED_EIKON_FILES,
  EMBEDDED_OPTIONAL_SKILL_FILES,
  EMBEDDED_PLUGIN_FILES,
} from "./embeddedBundle.js";

export const SOURCE_REPO_ROOT = resolve(dirname(import.meta.path), "../..");

/**
 * Returns true when running as a standalone compiled binary (`bun build --compile`),
 * rather than `bun run src/index.tsx` from a source checkout.
 */
export function isCompiledBinary(repoRoot = SOURCE_REPO_ROOT): boolean {
  if (Object.keys(EMBEDDED_PLUGIN_FILES).length > 0) return true;
  if (typeof Bun !== "undefined" && typeof Bun.main === "string" && Bun.main.startsWith("/$bunfs/")) {
    return true;
  }
  return !existsSync(join(repoRoot, "src", "index.tsx"));
}

/**
 * Resolves the argv prefix used to re-invoke Aeolus itself (for launchd/systemd daemons
 * and `-d` detached background workers):
 * - Compiled binary → `[process.execPath]` (zero `bun` dependency!)
 * - Source checkout → `[bunBin, "run", "<repo>/src/index.tsx"]`
 */
export function resolveSelfInvocation(opts?: {
  repoRoot?: string;
  bunBin?: string;
  forceCompiled?: boolean;
}): string[] {
  const repoRoot = opts?.repoRoot ?? SOURCE_REPO_ROOT;
  if (opts?.forceCompiled ?? isCompiledBinary(repoRoot)) {
    return [process.execPath];
  }
  const bunBin = opts?.bunBin ?? process.execPath;
  return [bunBin, "run", join(repoRoot, "src", "index.tsx")];
}

export function getBundleExtractRoot(baseDir = join(BASE_AEOLUS_DIR, "bundle")): string {
  return join(baseDir, `${AEOLUS_VERSION}-${AEOLUS_BUNDLE_HASH}`);
}

/**
 * Materializes embedded `aeolus-guard` plugin files and `.eikon` sprites to disk once
 * per version/hash when running as a standalone compiled binary.
 */
export function ensureEmbeddedAssetsExtracted(
  baseDir = join(BASE_AEOLUS_DIR, "bundle"),
): { eikonsDir: string; pluginDir: string; optionalSkillsDir: string; extracted: boolean } {
  const root = getBundleExtractRoot(baseDir);
  const eikonsDir = join(root, "eikons");
  const pluginDir = join(root, "plugins", "aeolus-guard");
  const optionalSkillsDir = join(root, "optional-skills");
  const stampPath = join(root, ".stamp");

  const hasEmbedded =
    Object.keys(EMBEDDED_PLUGIN_FILES).length > 0 ||
    Object.keys(EMBEDDED_OPTIONAL_SKILL_FILES).length > 0 ||
    Object.keys(EMBEDDED_EIKON_FILES).length > 0;
  if (!hasEmbedded) {
    return { eikonsDir, pluginDir, optionalSkillsDir, extracted: false };
  }

  try {
    if (existsSync(stampPath) && readFileSync(stampPath, "utf8").trim() === AEOLUS_BUNDLE_HASH) {
      return { eikonsDir, pluginDir, optionalSkillsDir, extracted: true };
    }
  } catch {
    // re-extract
  }

  for (const [rel, content] of Object.entries(EMBEDDED_PLUGIN_FILES)) {
    const dest = join(pluginDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, "utf8");
    if (rel.endsWith(".py") || rel.endsWith(".sh")) {
      try {
        chmodSync(dest, 0o755);
      } catch {
        // non-fatal
      }
    }
  }

  for (const [rel, content] of Object.entries(EMBEDDED_OPTIONAL_SKILL_FILES)) {
    const dest = join(optionalSkillsDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, "utf8");
  }

  for (const [rel, content] of Object.entries(EMBEDDED_EIKON_FILES)) {
    const dest = join(eikonsDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, "utf8");
  }

  mkdirSync(root, { recursive: true });
  writeFileSync(stampPath, `${AEOLUS_BUNDLE_HASH}\n`, "utf8");
  return { eikonsDir, pluginDir, optionalSkillsDir, extracted: true };
}

/**
 * Resolves the built-in elemental `.eikon` directory (prefers repo checkout in dev,
 * transparently extracts embedded `.eikon` assets when running as a standalone binary).
 */
export function resolveBuiltinEikonsDir(repoRoot = SOURCE_REPO_ROOT): string {
  const sourceDir = join(repoRoot, "assets", "eikons");
  if (existsSync(sourceDir)) return sourceDir;
  return ensureEmbeddedAssetsExtracted().eikonsDir;
}

/**
 * Resolves the bundled `aeolus-guard` native plugin directory (prefers repo checkout in dev,
 * transparently extracts embedded plugin files when running as a standalone binary).
 */
export function resolveBundledPluginDir(repoRoot = SOURCE_REPO_ROOT): string {
  const sourceDir = join(repoRoot, "plugins", "aeolus-guard");
  if (existsSync(join(sourceDir, "plugin.json")) || existsSync(join(sourceDir, "hooks"))) {
    return sourceDir;
  }
  return ensureEmbeddedAssetsExtracted().pluginDir;
}

/**
 * Resolves the bundled Tier 2 `optional-skills/` catalog directory (prefers repo checkout in dev,
 * transparently extracts embedded optional-skill files when running as a standalone binary).
 */
export function resolveOptionalSkillsDir(repoRoot = SOURCE_REPO_ROOT): string {
  const sourceDir = join(repoRoot, "optional-skills");
  if (existsSync(join(sourceDir, "catalog.json"))) {
    return sourceDir;
  }
  return ensureEmbeddedAssetsExtracted().optionalSkillsDir;
}

export function getAeolusVersionString(): string {
  const mode = isCompiledBinary() ? "standalone" : "source";
  return `aeolus ${AEOLUS_VERSION} (${mode}, ${process.platform}-${process.arch})`;
}

export function resolveInstalledBinaryHint(): string {
  return join(homedir(), ".local", "bin", "aeolus");
}
