/**
 * Dev stub for standalone compiled binary asset embedding.
 * `scripts/build_binary.ts` temporarily populates this module with the contents of
 * `plugins/aeolus-guard/`, `optional-skills/`, and `assets/eikons/` prior to `bun build --compile`, then
 * restores this stub immediately afterward so git stays lean.
 */
export const AEOLUS_VERSION = "0.3.0";
export const AEOLUS_BUNDLE_HASH = "dev";
export const EMBEDDED_PLUGIN_FILES: Record<string, string> = {};
export const EMBEDDED_OPTIONAL_SKILL_FILES: Record<string, string> = {};
export const EMBEDDED_EIKON_FILES: Record<string, string> = {};
