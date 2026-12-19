import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_VERSION } from "../runtime/embeddedBundle.js";
import { AEOLUS_DIR } from "./discovery.js";

export const UPDATE_CACHE_PATH = join(AEOLUS_DIR, "update-check.json");
export const DEFAULT_RELEASES_API = "https://api.github.com/repos/ousiaresearch/aeolus-agent/releases/latest";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  checkedAt: string;
  fromCache: boolean;
  error?: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^v/i, "");
}

function parseSemver(version: string): ParsedSemver | null {
  const clean = normalizeVersionTag(version);
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
    prerelease: match[4] ?? null,
  };
}

/**
 * Returns true if `candidate` is strictly newer than `current` under SemVer rules
 * (stable `0.1.0` > prerelease `0.1.0-rc1`; `0.1.0-rc2` > `0.1.0-rc1`).
 */
export function isNewerVersion(current: string, candidate: string): boolean {
  const a = parseSemver(current);
  const b = parseSemver(candidate);
  if (!a || !b) return false;
  if (b.major !== a.major) return b.major > a.major;
  if (b.minor !== a.minor) return b.minor > a.minor;
  if (b.patch !== a.patch) return b.patch > a.patch;
  if (a.prerelease && !b.prerelease) return true;
  if (!a.prerelease && b.prerelease) return false;
  if (a.prerelease && b.prerelease) {
    return b.prerelease.localeCompare(a.prerelease, undefined, { numeric: true }) > 0;
  }
  return false;
}

export async function checkForAeolusUpdate(opts?: {
  currentVersion?: string;
  cachePath?: string;
  force?: boolean;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<UpdateCheckResult> {
  const currentVersion = normalizeVersionTag(opts?.currentVersion ?? AEOLUS_VERSION);
  const cachePath = opts?.cachePath ?? UPDATE_CACHE_PATH;
  const now = opts?.now ?? Date.now();
  const fetchImpl = opts?.fetchImpl ?? fetch;

  if (!opts?.force && existsSync(cachePath)) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, "utf8")) as {
        latestVersion?: string | null;
        releaseUrl?: string | null;
        checkedAt?: string;
      };
      const checkedMs = cached.checkedAt ? Date.parse(cached.checkedAt) : 0;
      if (Number.isFinite(checkedMs) && now - checkedMs < CACHE_TTL_MS && cached.latestVersion) {
        return {
          currentVersion,
          latestVersion: cached.latestVersion,
          updateAvailable: isNewerVersion(currentVersion, cached.latestVersion),
          releaseUrl: cached.releaseUrl ?? null,
          checkedAt: cached.checkedAt!,
          fromCache: true,
        };
      }
    } catch {
      // ignore corrupt cache
    }
  }

  const checkedAt = new Date(now).toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let res: Response;
    try {
      res = await fetchImpl(opts?.apiUrl ?? DEFAULT_RELEASES_API, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `aeolus/${currentVersion}`,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        checkedAt,
        fromCache: false,
        error: `GitHub API returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const latestVersion = data.tag_name ? normalizeVersionTag(data.tag_name) : null;
    const releaseUrl = data.html_url ?? null;

    if (latestVersion) {
      try {
        mkdirSync(dirname(cachePath), { recursive: true });
        writeFileSync(
          cachePath,
          JSON.stringify({ latestVersion, releaseUrl, checkedAt }, null, 2),
          "utf8",
        );
      } catch {
        // non-fatal
      }
    }

    return {
      currentVersion,
      latestVersion,
      updateAvailable: latestVersion ? isNewerVersion(currentVersion, latestVersion) : false,
      releaseUrl,
      checkedAt,
      fromCache: false,
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: null,
      checkedAt,
      fromCache: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatUpdateCheckSummary(result: UpdateCheckResult): string {
  if (result.error) {
    return `Aeolus v${result.currentVersion} — update check unavailable (${result.error}).`;
  }
  if (!result.latestVersion) {
    return `Aeolus v${result.currentVersion} — no published GitHub release found yet.`;
  }
  if (result.updateAvailable) {
    const lines = [
      `Update available: v${result.currentVersion} → v${result.latestVersion}`,
      result.releaseUrl ? `Release: ${result.releaseUrl}` : "",
      `Upgrade (installer): curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus-agent/main/install.sh | sh`,
      `Upgrade (source):    git pull && bun run build:binary`,
    ].filter(Boolean);
    return lines.join("\n");
  }
  return `Aeolus v${result.currentVersion} is up to date (latest: v${result.latestVersion}).`;
}
