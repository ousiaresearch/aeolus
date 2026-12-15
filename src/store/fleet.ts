import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { installAndStartDaemon } from "../remote/daemon.js";
import {
  ensureWebBearerToken,
  isEstopActive,
  loadRemoteConfig,
  loadTelegramBotToken,
  readRemoteDaemonState,
  saveRemoteConfig,
  saveTelegramBotToken,
  setEstopState,
} from "../remote/remoteConfig.js";
import type { TunnelMode } from "../remote/tunnel.js";
import {
  formatAgentTypeCatalogLine,
  getAgentTypeSpec,
  hasAgentType,
  listAgentTypes,
  resolveAgentTypeForDir,
} from "./agentTypes.js";
import { saveTuiConfig } from "./discovery.js";
import { readActiveOpenThreads } from "./dream.js";
import {
  isOnboardingActive,
  readOnboardingState,
  startConversationalOnboarding,
} from "./onboarding.js";
import {
  applySpecialistPackToProfile,
  formatPackSecurityCard,
  installSpecialistPack,
  loadSpecialistPackSource,
  packManifestToAgentTypeSpec,
  scanSpecialistPack,
  type LoadedPackResult,
  type PackSecurityReport,
} from "./packs.js";
import { formatQuietHours, getProactiveStatusSummary } from "./proactive.js";
import {
  getActiveProfile,
  parseProfileName,
  resolveProfilePaths,
} from "./profile.js";

export interface FleetAgentSummary {
  profile: string;
  isDefault: boolean;
  aeolusDir: string;
  agentType: string;
  agentTypeIcon: string;
  agentTypeLabel: string;
  identityName?: string;
  identitySigil?: string;
  onboardingStatus: "active" | "pending" | "completed" | "skipped" | "unseeded";
  daemonAlive: boolean;
  daemonPid?: number;
  daemonCwd?: string;
  webPort: number;
  webHost: string;
  tunnelMode: string;
  publicUrl?: string | null;
  telegramConfigured: boolean;
  telegramBotUsername?: string | null;
  estopActive: boolean;
  presenceConfigured: boolean;
  presenceEnabled: boolean;
  presenceMode?: string;
  presenceQuietHours?: string;
  presenceDeliveredToday: number;
  presenceMaxPerDay: number;
  dreamEnabled: boolean;
  openThreadCount: number;
  isCurrentProfile: boolean;
}

export interface SpawnFleetAgentOptions {
  agentType: string;
  name?: string;
  /** Optional specialist pack id, file/folder path, or HTTPS/GitHub URL (`--from <pack>`). */
  packSource?: string;
  /** Explicitly opt in to enabling bundled watch probes on spawn (default false = paused). */
  enableWatches?: boolean;
  /** Explicitly opt in to enabling bundled schedules on spawn (default false = paused). */
  enableSchedules?: boolean;
  cwd?: string;
  port?: number;
  telegramToken?: string;
  allowUsers?: string[];
  tunnelMode?: TunnelMode;
  installDaemon?: boolean;
  force?: boolean;
  homeDir?: string;
  installDaemonFn?: typeof installAndStartDaemon;
  fetchFn?: typeof fetch;
}

export interface SpawnFleetAgentResult {
  ok: boolean;
  message: string;
  profile?: string;
  agentType?: string;
  packId?: string;
  packReport?: PackSecurityReport;
  aeolusDir?: string;
  webPort?: number;
  inheritedAllowUsers?: string[];
  telegramConfigured?: boolean;
  daemonInstalled?: boolean;
  nextSteps?: string[];
}

function parseIdentityHeader(dir: string): { name?: string; sigil?: string } {
  const p = join(dir, "IDENTITY.md");
  if (!existsSync(p)) return {};
  try {
    const raw = readFileSync(p, "utf-8");
    const nameMatch = /^[-*]?\s*\**Name\**\s*:\s*(.+)$/im.exec(raw);
    const sigilMatch = /^[-*]?\s*\**Sigil\**\s*:\s*(.+)$/im.exec(raw);
    const clean = (s?: string) =>
      s
        ?.replace(/\*\*/g, "")
        .replace(/`/g, "")
        .trim();
    const name = clean(nameMatch?.[1]);
    const sigilRaw = clean(sigilMatch?.[1]);
    const sigil = sigilRaw ? sigilRaw.split(/\s+/)[0] : undefined;
    return {
      ...(name ? { name } : {}),
      ...(sigil ? { sigil } : {}),
    };
  } catch {
    return {};
  }
}

function hasAnyProfileFootprint(dir: string): boolean {
  const markers = [
    "IDENTITY.md",
    "SOUL.md",
    "BOOTSTRAP.md",
    "onboarding.json",
    "remote.json",
    "remote-daemon.json",
    "proactive.json",
    "config.json",
  ];
  return markers.some((m) => existsSync(join(dir, m)));
}

function inspectSingleProfile(
  profileName: string | undefined,
  opts?: { homeDir?: string; cwd?: string },
): FleetAgentSummary {
  const home = opts?.homeDir ?? homedir();
  const paths = resolveProfilePaths({ profile: profileName, homeDir: home });
  const dir = paths.aeolusDir;
  const spec = resolveAgentTypeForDir(dir, { cwd: opts?.cwd });
  const onboarding = readOnboardingState(dir);
  const activeOnboarding = isOnboardingActive(dir);
  const onboardingStatus: FleetAgentSummary["onboardingStatus"] = activeOnboarding
    ? "active"
    : onboarding?.status ?? "unseeded";
  const identity = parseIdentityHeader(dir);
  const remoteCfg = loadRemoteConfig(paths.remoteConfigPath);
  const daemonState = readRemoteDaemonState(paths.daemonStatePath);
  const daemonAlive = Boolean(daemonState?.alive);
  const tgToken = loadTelegramBotToken(paths.telegramTokenPath);
  const presence = getProactiveStatusSummary(dir);
  const openThreadCount = readActiveOpenThreads(dir).length;
  const activeProfile = getActiveProfile();
  const isDefault = !profileName;
  const isCurrentProfile = isDefault ? !activeProfile : activeProfile === profileName;

  return {
    profile: profileName ?? "default",
    isDefault,
    aeolusDir: dir,
    agentType: spec.id,
    agentTypeIcon: spec.icon,
    agentTypeLabel: spec.label,
    identityName: identity.name,
    identitySigil: identity.sigil,
    onboardingStatus,
    daemonAlive,
    daemonPid: daemonAlive ? daemonState?.pid : undefined,
    daemonCwd: daemonState?.cwd ?? remoteCfg.daemonCwd,
    webPort: daemonState?.port ?? remoteCfg.webPort,
    webHost: remoteCfg.webHost,
    tunnelMode: remoteCfg.tunnelMode,
    publicUrl: daemonAlive ? daemonState?.publicUrl : null,
    telegramConfigured: Boolean(tgToken),
    telegramBotUsername: daemonAlive ? daemonState?.telegramBotUsername : null,
    estopActive: isEstopActive(paths.estopPath),
    presenceConfigured: presence.configured,
    presenceEnabled: presence.enabled,
    presenceMode: presence.configured ? presence.mode : undefined,
    presenceQuietHours: presence.configured ? formatQuietHours(presence.quietHours) : undefined,
    presenceDeliveredToday: presence.deliveredToday,
    presenceMaxPerDay: presence.maxPerDay,
    dreamEnabled: presence.dreamEnabled !== false,
    openThreadCount,
    isCurrentProfile,
  };
}

/**
 * Discovers the default profile (if initialized) and all named profiles under
 * `~/.gemini/aeolus/profiles/<name>/`.
 */
export function listFleetProfiles(opts?: {
  homeDir?: string;
  cwd?: string;
}): FleetAgentSummary[] {
  const home = opts?.homeDir ?? homedir();
  const baseRoot = join(home, ".gemini", "aeolus");
  const profilesDir = join(baseRoot, "profiles");
  const results: FleetAgentSummary[] = [];

  if (hasAnyProfileFootprint(baseRoot)) {
    results.push(inspectSingleProfile(undefined, { homeDir: home, cwd: opts?.cwd }));
  }

  if (existsSync(profilesDir)) {
    let entries: string[] = [];
    try {
      entries = readdirSync(profilesDir).sort();
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const full = join(profilesDir, entry);
      try {
        if (!statSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      let validName: string | undefined;
      try {
        validName = parseProfileName(entry);
      } catch {
        continue;
      }
      if (!validName) continue;
      results.push(inspectSingleProfile(validName, { homeDir: home, cwd: opts?.cwd }));
    }
  }

  return results;
}

/**
 * Allocates the lowest unused loopback port across all existing Aeolus profiles
 * so spawning multiple 24/7 specialists never causes port collisions.
 */
export function allocateNextFleetPort(opts?: {
  homeDir?: string;
  basePort?: number;
}): number {
  const basePort = opts?.basePort ?? 8787;
  const agents = listFleetProfiles({ homeDir: opts?.homeDir });
  const used = new Set<number>();
  for (const a of agents) {
    if (Number.isFinite(a.webPort) && a.webPort > 0) {
      used.add(a.webPort);
    }
  }
  let candidate = basePort;
  while (used.has(candidate) && candidate < 65000) {
    candidate++;
  }
  return candidate;
}

/**
 * 1-command specialist provisioning: creates an isolated profile, allocates a free port,
 * inherits owner Telegram allowlist from the default profile, arms First-Breath onboarding
 * with smart defaults, and optionally installs & starts the background daemon.
 */
export async function spawnFleetAgent(
  opts: SpawnFleetAgentOptions,
): Promise<SpawnFleetAgentResult> {
  const home = opts.homeDir ?? homedir();
  const baseAeolusDir = join(home, ".gemini", "aeolus");
  const cwd = resolve(opts.cwd ?? process.cwd());

  let loadedPack: LoadedPackResult | undefined;
  let packReport: PackSecurityReport | undefined;
  let spec;

  if (opts.packSource?.trim()) {
    const packRes = await loadSpecialistPackSource(opts.packSource.trim(), {
      baseDir: baseAeolusDir,
      profileDir: baseAeolusDir,
      cwd,
      fetchFn: opts.fetchFn,
    });
    if (!packRes.ok) {
      return { ok: false, message: packRes.error };
    }
    packReport = scanSpecialistPack(packRes.loaded.manifest, {
      profileDir: baseAeolusDir,
      cwd,
    });
    if (packReport.verdict === "blocked") {
      return {
        ok: false,
        packId: packRes.loaded.manifest.id,
        packReport,
        message: `🛑 Refused to spawn from pack \`${packRes.loaded.manifest.id}\` — security gate blocked it:\n\n${formatPackSecurityCard(packRes.loaded, packReport)}`,
      };
    }
    loadedPack = packRes.loaded;
    spec = packManifestToAgentTypeSpec(loadedPack.manifest);
  } else {
    const requestedType = opts.agentType.trim().toLowerCase();
    if (!requestedType || !hasAgentType(requestedType, { cwd, baseDir: baseAeolusDir })) {
      const valid = listAgentTypes({ cwd, baseDir: baseAeolusDir })
        .map((t) => `${t.icon} \`${t.id}\``)
        .join(", ");
      return {
        ok: false,
        message: `Unknown agent type \`${opts.agentType || "(empty)"}\`. Available: ${valid}\nTip: for starter or shareable packs, use \`aeolus spawn <name> --from <pack>\` (see \`aeolus pack list\`).`,
      };
    }
    spec = getAgentTypeSpec(requestedType, { cwd, baseDir: baseAeolusDir });
  }

  const rawName = (opts.name?.trim() || spec.defaults?.suggestedProfile || spec.id).toLowerCase();
  let profileName: string | undefined;
  try {
    profileName = parseProfileName(rawName);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (!profileName) {
    return { ok: false, message: "Profile name cannot be 'default'. Pick a named profile (e.g. `samantha`, `ops`, `forge`)." };
  }

  const paths = resolveProfilePaths({ profile: profileName, homeDir: home });
  const alreadyExists = hasAnyProfileFootprint(paths.aeolusDir);
  if (alreadyExists && !opts.force) {
    return {
      ok: false,
      message: `Profile \`${profileName}\` already exists at \`${paths.aeolusDir}\`. Pass \`--force\` to re-arm onboarding, or pick another name.`,
    };
  }

  mkdirSync(paths.aeolusDir, { recursive: true });

  // Collision-free port allocation
  const existingCfg = existsSync(paths.remoteConfigPath)
    ? loadRemoteConfig(paths.remoteConfigPath)
    : null;
  const webPort =
    opts.port && Number.isFinite(opts.port) && opts.port > 0
      ? Math.floor(opts.port)
      : existingCfg?.webPort ?? allocateNextFleetPort({ homeDir: home });

  // Auto-inherit Telegram allowed users from current active profile or default profile when omitted
  let allowUsers = (opts.allowUsers ?? []).map((u) => u.trim()).filter(Boolean);
  if (allowUsers.length === 0) {
    const candidateProfiles: Array<string | undefined> = [];
    const active = getActiveProfile();
    if (active && active !== profileName) candidateProfiles.push(active);
    candidateProfiles.push(undefined);
    for (const cand of candidateProfiles) {
      const candPaths = resolveProfilePaths({ profile: cand, homeDir: home });
      if (!existsSync(candPaths.remoteConfigPath)) continue;
      const candCfg = loadRemoteConfig(candPaths.remoteConfigPath);
      if (candCfg.telegramAllowedUsers.length > 0) {
        allowUsers = [...candCfg.telegramAllowedUsers];
        break;
      }
    }
  }

  const tunnelMode: TunnelMode = opts.tunnelMode ?? existingCfg?.tunnelMode ?? "none";
  saveRemoteConfig(
    {
      webPort,
      webHost: "127.0.0.1",
      tunnelMode,
      daemonCwd: cwd,
      ...(allowUsers.length > 0 ? { telegramAllowedUsers: allowUsers } : {}),
    },
    paths.remoteConfigPath,
  );
  ensureWebBearerToken(paths.remoteConfigPath);

  let telegramConfigured = Boolean(loadTelegramBotToken(paths.telegramTokenPath));
  if (opts.telegramToken?.trim()) {
    saveTelegramBotToken(opts.telegramToken.trim(), paths.telegramTokenPath);
    telegramConfigured = true;
  }

  let packSummaryNote = "";
  if (loadedPack) {
    // Also ensure pack is registered in shared packs dir so /onboard & /agents know it
    await installSpecialistPack(opts.packSource!.trim(), {
      baseDir: baseAeolusDir,
      profileDir: paths.aeolusDir,
      cwd,
      fetchFn: opts.fetchFn,
      force: true,
    });
    const applied = applySpecialistPackToProfile(loadedPack.manifest, {
      profileDir: paths.aeolusDir,
      cwd,
      surface: "cli",
      rehatch: true,
      enableWatches: opts.enableWatches,
      enableSchedules: opts.enableSchedules,
    });
    const packExtras: string[] = [];
    if (applied.seeded.skillsInstalled.length > 0) {
      packExtras.push(`${applied.seeded.skillsInstalled.length} skill(s)`);
    }
    if (applied.seeded.watchesSeeded.length > 0) {
      packExtras.push(
        `${applied.seeded.watchesSeeded.length} watch(es) (${opts.enableWatches ? "enabled" : "paused"})`,
      );
    }
    if (applied.seeded.schedulesSeeded.length > 0) {
      packExtras.push(
        `${applied.seeded.schedulesSeeded.length} schedule(s) (${opts.enableSchedules ? "enabled" : "paused"})`,
      );
    }
    if (applied.seeded.voiceApplied) packExtras.push(`voice=${loadedPack.manifest.voice?.mode ?? "auto"}`);
    if (applied.seeded.presenceApplied) packExtras.push("presence tuned");
    packSummaryNote = `\n- Pack: \`${loadedPack.manifest.id}\` v${loadedPack.manifest.version}${packExtras.length > 0 ? ` (${packExtras.join(" · ")})` : ""}`;
  } else {
    // Persist non-intrusive smart defaults into the new profile's config.json
    const cfgPatch: Record<string, unknown> = {};
    if (spec.defaults?.effort) cfgPatch.effort = spec.defaults.effort;
    if (spec.defaults?.guardianMode) cfgPatch.approvalGuardianMode = spec.defaults.guardianMode;
    if (Object.keys(cfgPatch).length > 0) {
      saveTuiConfig(cfgPatch, join(paths.aeolusDir, "config.json"));
    }

    // Arm First-Breath onboarding for the chosen specialist
    startConversationalOnboarding(paths.aeolusDir, {
      agentType: spec.id,
      surface: "cli",
    });
  }

  let daemonInstalled = false;
  let daemonNote = "";
  if (opts.installDaemon) {
    const installer = opts.installDaemonFn ?? installAndStartDaemon;
    const dRes = await installer({
      cwd,
      profile: profileName,
      port: webPort,
      tunnelMode,
      withWeb: true,
      withTelegram: telegramConfigured,
      remoteConfigPath: paths.remoteConfigPath,
      stdoutLog: paths.stdoutLog,
      stderrLog: paths.stderrLog,
    });
    daemonInstalled = dRes.ok;
    daemonNote = dRes.ok
      ? `\n- Daemon: **installed & started** (\`${paths.systemdServiceName}\` / \`${paths.launchdLabel}\`)`
      : `\n- Daemon install warning: ${dRes.message}`;
  }

  const nextSteps: string[] = [];
  if (!telegramConfigured) {
    nextSteps.push(
      `Bind a Telegram bot (optional): \`aeolus --profile ${profileName} gateway --set-token <BOT_TOKEN>\``,
    );
  }
  if (!daemonInstalled) {
    nextSteps.push(
      `Chat in terminal now: \`aeolus --profile ${profileName}\``,
      `Or run 24/7 daemon: \`aeolus --profile ${profileName} daemon install\``,
    );
  } else {
    nextSteps.push(
      telegramConfigured
        ? `DM your new bot on Telegram to begin **First-Breath** hatching!`
        : `Open TUI or Web PWA on port \`${webPort}\`: \`aeolus --profile ${profileName}\``,
    );
  }

  const presenceHint = spec.defaults?.proactiveCheckIns
    ? " · Proactive presence + Dream memory auto-arm on hatch"
    : "";

  const message = [
    `${spec.icon} **Spawned \`${profileName}\`** (\`${spec.id}\` · ${spec.label})`,
    `- Profile dir: \`${paths.aeolusDir}\``,
    `- Workspace: \`${cwd}\` · Web port: \`127.0.0.1:${webPort}\` · Telegram: ${telegramConfigured ? "**configured**" : "not set"}${allowUsers.length > 0 ? ` (allowlisted: \`${allowUsers.join(", ")}\`)` : ""}`,
    `- Onboarding: **First-Breath armed**${presenceHint}${packSummaryNote}${daemonNote}`,
    "",
    "**Next steps:**",
    ...nextSteps.map((s) => `- ${s}`),
  ].join("\n");

  return {
    ok: true,
    message,
    profile: profileName,
    agentType: spec.id,
    ...(loadedPack ? { packId: loadedPack.manifest.id } : {}),
    ...(packReport ? { packReport } : {}),
    aeolusDir: paths.aeolusDir,
    webPort,
    inheritedAllowUsers: allowUsers,
    telegramConfigured,
    daemonInstalled,
    nextSteps,
  };
}

export function setFleetAgentPaused(
  profile: string,
  paused: boolean,
  opts?: { homeDir?: string; reason?: string },
): { ok: boolean; message: string } {
  const home = opts?.homeDir ?? homedir();
  const isDefault = profile.trim().toLowerCase() === "default";
  let parsed: string | undefined;
  if (!isDefault) {
    try {
      parsed = parseProfileName(profile);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }
  const paths = resolveProfilePaths({ profile: parsed, homeDir: home });
  if (!existsSync(paths.aeolusDir)) {
    return { ok: false, message: `Profile \`${profile}\` not found.` };
  }
  setEstopState(paused, opts?.reason ?? (paused ? "Fleet ESTOP" : undefined), paths.estopPath);
  return {
    ok: true,
    message: paused
      ? `🛑 Engaged ESTOP on \`${parsed ?? "default"}\` (prompts, approvals, presence & dream paused).`
      : `▶ Cleared ESTOP on \`${parsed ?? "default"}\`.`,
  };
}

export function formatFleetSummary(
  agents: FleetAgentSummary[],
  opts?: { cwd?: string },
): string {
  if (agents.length === 0) {
    return [
      "🌬 **Aeolus Fleet** — no profiles initialized yet.",
      "- Spawn your first specialist: `aeolus spawn companion samantha` or `aeolus spawn ops sentinel`.",
    ].join("\n");
  }

  const online = agents.filter((a) => a.daemonAlive).length;
  const lines = [`🌬 **Aeolus Fleet** (${agents.length} agent(s) · ${online} live daemon)`];

  for (const a of agents) {
    const dot = a.estopActive ? "🛑" : a.daemonAlive ? "🟢" : "⚪";
    const displayName = a.identityName
      ? `${a.identityName}${a.identitySigil ? ` ${a.identitySigil}` : ""}`
      : a.profile;
    const here = a.isCurrentProfile ? " _(current)_" : "";
    const statusLabel = a.estopActive
      ? "ESTOP"
      : a.daemonAlive
        ? `live pid ${a.daemonPid ?? "?"}`
        : "offline";
    const tgPart = a.telegramBotUsername
      ? ` · @${a.telegramBotUsername}`
      : a.telegramConfigured
        ? " · TG ready"
        : "";
    const presPart = a.presenceConfigured
      ? ` · presence ${a.presenceEnabled ? `ON (${a.presenceDeliveredToday}/${a.presenceMaxPerDay}, quiet ${a.presenceQuietHours})` : "off"}`
      : "";
    const threadPart = a.openThreadCount > 0 ? ` · ${a.openThreadCount} thread(s)` : "";
    const onboardPart = a.onboardingStatus === "active" ? " · 🌬 awaiting hatch" : "";

    lines.push(
      `- ${dot} **${displayName}** (\`${a.profile}\`${here}) — ${a.agentTypeIcon} \`${a.agentType}\` · ${statusLabel} · \`:${a.webPort}\`${tgPart}${presPart}${threadPart}${onboardPart}`,
    );
  }

  lines.push(
    "",
    "_Spawn another: `aeolus spawn <type> [name]` · Manage: `/fleet pause|unpause <name>` or `aeolus fleet start|stop <name>`_",
  );
  if (opts?.cwd) {
    // keep signature clean
  }
  return lines.join("\n");
}

export function formatSpawnUsage(cwd?: string): string {
  const types = listAgentTypes({ cwd });
  return [
    "🌬 **Aeolus Spawn** — 1-command isolated specialist provisioning",
    "",
    "Usage:",
    "  aeolus spawn <type> [name] [--cwd <dir>] [--port <n>] [--telegram-token <tok>] [--allow-user <id>] [--tunnel <mode>] [--start]",
    "  aeolus spawn [name] --from <pack-id|file|dir|owner/repo|https://...> [--cwd <dir>] [--start]",
    "",
    "Examples:",
    "  aeolus spawn companion samantha",
    "  aeolus spawn ops sentinel --cwd ~/infra --start",
    "  aeolus spawn playtester --from game-playtester --cwd ~/my-game",
    "  aeolus spawn chief --from chief-of-staff --start",
    "",
    "Available agent types:",
    ...types.map((t) => `  ${formatAgentTypeCatalogLine(t)}`),
  ].join("\n");
}
