import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { useState } from "react";
import { App } from "./App.js";
import { installAndStartDaemon, readDaemonLogs, stopDaemon } from "./remote/daemon.js";
import { PairingStore } from "./remote/pairing.js";
import { loadRemoteConfig, loadTelegramBotToken } from "./remote/remoteConfig.js";
import { runRemoteDaemon } from "./remote/runner.js";
import type { TunnelMode } from "./remote/tunnel.js";
import {
  createWebhookTrigger,
  loadWebhookTriggers,
  removeWebhookTrigger,
} from "./remote/webhooks.js";
import { getAeolusVersionString, resolveBundledPluginDir } from "./runtime/selfBinary.js";
import {
  formatNonInteractiveSetupReport,
  isNonInteractiveSetup,
  parseCliArgs,
  SETUP_SECTIONS,
  type ParsedCliArgs,
} from "./setup/cliArgs.js";
import { generateShellCompletion, parseCompletionShell } from "./setup/completions.js";
import { needsFirstRunSetup } from "./setup/configBackup.js";
import { installBundledTokenGuard, runSetupPreflight } from "./setup/preflight.js";
import { SetupWizard } from "./setup/SetupWizard.js";
import { AEOLUS_DIR } from "./store/discovery.js";
import { loadTokenGuardConfig, saveTokenGuardConfig } from "./store/tokenGuardConfig.js";
import {
  installAeolusMcpToolsServer,
  removeAeolusMcpToolsServer,
  runAeolusMcpToolsServer,
} from "./store/mcpToolsServer.js";
import { applyMcpCommand } from "./store/mcpHub.js";
import { runAeolusMcpProxy } from "./store/mcpProxy.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "./store/toolHealth.js";
import { applyToolsCommand } from "./store/toolVault.js";
import {
  buildEmbodyPrompt,
  compileSpriteSheet,
  formatEmbodyStatus,
  getEmbodyStatus,
} from "./store/embody.js";
import { isSpriteActivityState } from "./remote/spriteActivity.js";
import { applyVoiceCommand, synthesizeSpeech } from "./store/voice.js";
import { checkForAeolusUpdate, formatUpdateCheckSummary } from "./store/updateCheck.js";
import {
  addSchedule,
  getDueSchedules,
  KanbanStore,
  loadSchedules,
  removeSchedule,
  runScheduledAutomation,
  type KanbanStatus,
} from "./store/orchestration.js";
import {
  formatAgentTypeCatalogLine,
  hasAgentType,
  listAgentTypes,
  resolveAgentTypeForDir,
} from "./store/agentTypes.js";
import { loadTuiConfig } from "./store/discovery.js";
import {
  formatDoctorFixReport,
  formatDoctorReportText,
  runCockpitDoctor,
  runDoctorAutoFix,
} from "./store/doctor.js";
import {
  formatMemoryAuditReport,
  formatMemoryDigest,
  formatMemoryTimeline,
  formatOpenThreadsReport,
  undoLastDreamWrite,
} from "./store/dream.js";
import { applyBriefingCommand } from "./store/briefing.js";
import { buildBriefingCardHtml, renderVisualCardToPng } from "./store/visualCards.js";
import { applyRemindCommand } from "./store/reminders.js";
import { applyConnectCommand } from "./store/composio.js";
import { applyProjectCommand } from "./store/projects.js";
import { applyRecallCommand } from "./store/deepRecall.js";
import {
  applyMissionCommand,
  createWarmMissionExecutor,
  executeMissionStep,
  formatMissionTelegramCard,
} from "./store/missions.js";
import { syncAeolusPolicyToAgySettings } from "./store/agySandboxSync.js";
import { applyJournalCommand } from "./store/journal.js";
import { applyPeopleCommand } from "./store/people.js";
import { applyFlowCommand } from "./store/flows.js";
import { applyQuotaAutopilotCommand } from "./store/quotaAutopilot.js";
import { applySkillCommand } from "./store/skillInstaller.js";
import { applyWorldCommand } from "./store/worlds.js";
import { applyBackupCliCommand } from "./store/backup.js";
import { defaultCommandRunner } from "./setup/preflight.js";
import { runInitWizard } from "./setup/initWizard.js";
import {
  formatFleetSummary,
  formatSpawnUsage,
  listFleetProfiles,
  setFleetAgentPaused,
  spawnFleetAgent,
} from "./store/fleet.js";
import {
  formatFleetRelayHistory,
  readFleetRelayAudit,
  runFleetRelay,
} from "./store/fleetRelay.js";
import {
  formatCouncilUsage,
  parseCouncilArgs,
  runFleetCouncil,
} from "./store/fleetCouncil.js";
import { buildIdentitySystemPromptAppend } from "./store/memory.js";
import {
  getLatestPendingHatch,
  isOnboardingActive,
  readOnboardingState,
  skipOnboarding,
  startConversationalOnboarding,
} from "./store/onboarding.js";
import { applyPackCommand } from "./store/packs.js";
import { applyPresenceCommand } from "./store/proactive.js";
import { applyProfileEnv, getActiveProfile, parseProfileName, resolveProfilePaths } from "./store/profile.js";
import { applyWatchCommand, evaluateDueWatchProbes } from "./store/watchProbes.js";
import { SessionIndexDb } from "./store/sessionIndex.js";
import { createWorktree } from "./store/worktree.js";
import { getAllThemes } from "./themes/builtins.js";

function printHelp() {
  const themes = getAllThemes()
    .map((t) => t.id)
    .join(", ");
  const sections = SETUP_SECTIONS.join(" | ");
  console.log(`aeolus — Open-source workbench for Google Antigravity CLI (agy acp + OpenTUI)

Usage:
  aeolus [options]
  aeolus setup [section] [setup-options]
  aeolus onboard [list|<type>|status|reset|skip] Start or manage First-Breath chat onboarding
  aeolus embody [status|compile ...]    Design, animate & compile companion 8-frame pixel sprites
  aeolus presence [status|on|off|quiet|tz|interval|idle|cap|mode] Manage proactive companion/ops presence
  aeolus briefing [--card]              Daily briefing & optional 2x visual dashboard card
  aeolus remind [list|add|done|snooze]  Natural-language reminders & recurring nudges
  aeolus connect [list|link|toolkits]   1-click OAuth app connections via Composio
  aeolus project [list|add|use|rm]      Bookmark & switch between repos/workspaces
  aeolus tools [list|set|unset|test|mcp-install] Manage optional BYO tooling keys & health checks (0o600 vault)
  aeolus mcp [catalog|list|install|add|doctor] Manage vault-proxied MCP servers
  aeolus world [list|use|location|install|rm] Switch Living Worlds, sky location, labels & drop-in packs
  aeolus voice [status|mode|voice|test] Configure Voice Presence TTS & modes
  aeolus spawn <type> [name] [options]  1-command isolated specialist provisioning (auto-port + First-Breath)
  aeolus spawn [name] --from <pack>     Spawn a specialist directly from a curated, local, or GitHub pack
  aeolus pack [list|inspect|install|apply|export|rm] Browse, verify, install & share Specialist Packs
  aeolus doctor [--fix]                 Audit harness health & self-heal plugin, MCP tools & 0o600 perms
  aeolus memory [show|timeline|digest|threads|audit|undo] Inspect living memory, weekly digest & dream audit
  aeolus fleet [status|ask|council|relays|start|stop|pause|unpause|logs] View, coordinate & control all Aeolus agent profiles
  aeolus recall [<query>|save|add|sync|list|forget|auto] Zero-key local FTS5 Deep Recall knowledge vault
  aeolus mission [list|start|status|step|pause|resume|reply|cancel] Autonomous multi-step background missions
  aeolus init [--yes] [--pack <id>] [--check] Guided 45-second terminal onboarding & setup wizard
  aeolus discord [install|status|stop] [--set-discord-token <tok>] Native zero-dep Discord bot bridge
  aeolus journal [<entry>|today|week|habit ...] Companion journal & habit streak tracker
  aeolus people [list|add|promise|waiting|done ...] People & commitments continuity graph
  aeolus flow [list|add|toggle|history|rm] Event-driven zero-token automation pipelines
  aeolus quota [status|floor|warn|autopivot] Smart first-party agy quota floor & pool autopilot
  aeolus skill [list|catalog|pack|recipes|install|rm] Audited Tier 2 optional packs & skill installer (SG-01..12)
  aeolus backup [export|verify|import]   AES-256-GCM encrypted portable profile backup & migration
  aeolus sandbox [--dry-run]            Sync .aeolus/policy.json to native agy OS sandbox settings
  aeolus watch [list|add|run|tick|urgent|toggle|rm] Zero-token HTTP/command watch probes for ops triage
  aeolus daemon [install|start|stop|restart|status|logs|uninstall]
  aeolus remote [install|status|stop|logs|mic] [--telegram] [--tunnel auto|cloudflared-named|cloudflared|tailscale|none] [-d]
  aeolus gateway [install|status|stop|logs] [--web] [--set-token <token>] [--allow-user <tg_id>]
  aeolus search <query>                 Full-text FTS5 search across agy/hermes/claude/codex sessions
  aeolus insights                       Print pool, cache-hit, tool & workspace telemetry summary
  aeolus schedule [list|add|run|tick|rm] Manage scheduled agy -p cron automations
  aeolus kanban [list|ready|add|dep|move|rm] Manage durable SQLite Kanban DAG tasks
  aeolus pairing [list|approve|revoke|clear] Manage Telegram DM pairing codes & approved users
  aeolus webhook [list|add|rm]          Manage HMAC-SHA256 inbound webhook triggers
  aeolus plugin [install|validate|path]  Install or validate bundled aeolus-guard AGY plugin
  aeolus completion [bash|zsh|fish]     Print shell completion script
  aeolus upgrade                        Check for latest Aeolus release & print upgrade instructions
  aeolus <agy-cmd> [...]                Drop-in passthrough to stock agy (usage, login, models, -p, ...)

Options:
  --profile <name>            Isolate state/config/daemon under ~/.gemini/aeolus/profiles/<name>/
  --cwd <path>                Working directory for the session (default: current dir)
  --theme <id>                Pin initial theme (${themes})
  --preset <mode>             Eikon render preset: braille | d30 (default: braille)
  --model <id>                Startup model override (persisted via Config tab)
  --effort <level>            Reasoning effort: none|low|medium|high|xhigh|max
  --mode <mode>               Execution mode: default|accept-edits|auto|plan
  --resume, -r, --conversation <id>  Resume an existing Antigravity session ID
  -w, --worktree [name]       Launch inside an isolated git worktree branch (agy/<name>)
  --inline                    Run TUI in split-footer inline mode (preserves terminal scrollback)
  --process-per-session       Enable isolated ACP worker processes per workspace tab
  --sandbox                   Launch agy acp with terminal sandbox enabled
  --yolo                      Pass --dangerously-skip-permissions to agy acp
  --disable-telemetry         Pass --disable-telemetry to agy acp
  --no-default-customizations Disable built-in AGY default skills/agents
  --agent <name>              Start agy acp with a specific custom agent
  --add-dir <path>            Add extra workspace directory (repeatable)
  --ide-mcp-port <port>       Connect ACP to host IDE MCP server port
  --log-file <path>           Override ACP log file path
  --remote-control            Auto-start native agy remote-control on startup
  -v, --version               Print Aeolus version and runtime mode
  -h, --help                  Show this help

Setup Subcommand:
  aeolus setup [${sections}]
  --express             Fast ~10s setup (auth, aeolus-guard, elemental theme)
  --full                Full 6-section guided onboarding
  --quick               Configure missing/uncalibrated fields only
  --minimal             Write clean defaults (blank slate)
  --reset               Reset defaults after creating a timestamped backup
  --non-interactive     Print plain-text readiness report & exit (auto in non-TTY/CI)

Mobile & Remote Control (Cellular 5G/LTE + Background Daemon):
  aeolus daemon install       Install & start background hub (macOS launchd / Linux systemd --user)
  aeolus daemon status|logs|restart|stop|uninstall
  aeolus remote              Run iPhone Mobile Web Companion PWA + cellular HTTPS tunnel + QR code
  aeolus remote --telegram   Run Mobile Web PWA + Telegram Gateway together on one agy acp session
  aeolus gateway             Run Telegram Bot Gateway (non-blocking polling, inline Approve/Deny)
  --tunnel <mode>             Cellular HTTPS tunnel: auto | cloudflared-named | cloudflared | tailscale | none
  --tunnel-name <name>        Named Cloudflare Tunnel name/UUID (persistent HTTPS URL)
  --tunnel-url <https://...>  Public HTTPS base URL mapped to your named Cloudflare Tunnel
  --tunnel-token <token>      Cloudflare Zero Trust connector token (cloudflared tunnel run --token)
  -d, --detach                Detach and run in the background immediately
  --port, -p <port>           Local port for Mobile Web PWA (default: 8787)
  --host <ip>                 Bind address (default: 127.0.0.1 when tunneled, 0.0.0.0 with --no-tunnel)
  --no-tunnel                 Disable cellular HTTPS tunnel (bind locally / LAN only)
  --no-qr                     Suppress terminal QR code output
  --set-token <token>         Save @BotFather Telegram bot token locally (0600)
  --allow-user <ids>          Add numeric Telegram user ID(s) to allowlist (comma-separated)

Built by Ousia Research · https://ousiaresearch.xyz
`);
}

async function runInteractiveLogin(renderer: CliRenderer): Promise<{ ok: boolean; message: string }> {
  try {
    await renderer.suspend();
    const proc = Bun.spawnSync(["agy", "acp", "--login"], {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    await renderer.resume();
    return {
      ok: proc.exitCode === 0,
      message:
        proc.exitCode === 0
          ? "agy acp --login completed"
          : `agy acp --login exited with code ${proc.exitCode}`,
    };
  } catch (err) {
    try {
      await renderer.resume();
    } catch {
      // ignore
    }
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

interface BootstrapRootProps {
  opts: ParsedCliArgs;
  renderer: CliRenderer;
  startInSetup: boolean;
  explicitSetupCommand: boolean;
  onExit: (code?: number) => void;
}

function BootstrapRoot({
  opts,
  renderer,
  startInSetup,
  explicitSetupCommand,
  onExit,
}: BootstrapRootProps) {
  const [inSetup, setInSetup] = useState(startInSetup);
  const [resolvedTheme, setResolvedTheme] = useState<string | undefined>(opts.theme);
  const [resolvedPreset, setResolvedPreset] = useState<"braille" | "d30" | undefined>(opts.preset);

  if (inSetup) {
    return (
      <SetupWizard
        cwd={opts.cwd}
        variant="standalone"
        mode={opts.setup.mode ?? (explicitSetupCommand ? "reconfigure" : "first-run")}
        section={opts.setup.section}
        reset={opts.setup.reset}
        onRequestLogin={() => runInteractiveLogin(renderer)}
        onComplete={(result, action) => {
          if (action === "exit") {
            onExit(0);
            return;
          }
          setResolvedTheme(opts.theme ?? result.config.theme);
          setResolvedPreset(opts.preset ?? result.config.eikonPreset);
          setInSetup(false);
        }}
        onAbort={() => {
          if (explicitSetupCommand) {
            onExit(0);
          } else {
            // Bare first-run: allow skipping straight into Chat without mutating config
            setInSetup(false);
          }
        }}
      />
    );
  }

  return (
    <App
      cwd={opts.cwd}
      initialTheme={resolvedTheme}
      initialPreset={resolvedPreset}
      initialModel={opts.model}
      initialEffort={opts.effort}
      initialMode={opts.mode}
      autoRemoteControl={opts.remoteControl}
      resumeSessionId={opts.resumeSessionId}
      extraAcpArgs={opts.extraAcpArgs}
      onQuit={() => onExit(0)}
    />
  );
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2), process.cwd(), {
    stdinIsTTY: Boolean(process.stdin.isTTY),
  });
  if (opts.profile) {
    try {
      const normalized = parseProfileName(opts.profile);
      opts.profile = normalized;
      applyProfileEnv(normalized);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  } else if (process.env.AEOLUS_PROFILE || process.env.AEOLUS_HOME) {
    try {
      applyProfileEnv(process.env.AEOLUS_PROFILE);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  }
  if (opts.command === "help") {
    printHelp();
    process.exit(0);
  }
  if (opts.command === "version") {
    console.log(getAeolusVersionString());
    process.exit(0);
  }
  if (opts.command === "completion") {
    const shell = parseCompletionShell(opts.subArgs[0]);
    if (!shell) {
      console.error("Usage: aeolus completion <bash|zsh|fish>");
      process.exit(1);
    }
    process.stdout.write(generateShellCompletion(shell));
    process.exit(0);
  }
  if (opts.command === "upgrade") {
    const result = await checkForAeolusUpdate({ force: true });
    console.log(formatUpdateCheckSummary(result));
    process.exit(result.error ? 1 : 0);
  }
  if (opts.command === "webhook") {
    const action = (opts.subArgs[0] ?? "list").toLowerCase();
    if (action === "list") {
      const triggers = loadWebhookTriggers();
      if (triggers.length === 0) {
        console.log("No webhook triggers configured. Add one with: aeolus webhook add <name> <prompt>");
        process.exit(0);
      }
      for (const w of triggers) {
        const status = w.lastStatus ? ` · last=${w.lastStatus}` : "";
        console.log(
          `- ${w.id} (${w.name}) · POST /api/webhook/${w.id}${status} · cwd=${w.cwd}`,
        );
      }
      process.exit(0);
    }
    if (action === "add") {
      const name = opts.subArgs[1];
      const promptTemplate = opts.subArgs.slice(2).join(" ").trim();
      if (!name || !promptTemplate) {
        console.error('Usage: aeolus webhook add <name> "<prompt template>"');
        process.exit(1);
      }
      const created = createWebhookTrigger({
        name,
        promptTemplate,
        cwd: opts.cwd,
      });
      console.log(`✓ Created webhook '${created.id}' (POST /api/webhook/${created.id})`);
      console.log(`  Signing secret (HMAC-SHA256, saved 0600): ${created.secret}`);
      console.log(`  Header: X-Aeolus-Signature-256: sha256=<hmac> (or GitHub X-Hub-Signature-256)`);
      process.exit(0);
    }
    if (action === "rm" || action === "remove" || action === "delete") {
      const id = opts.subArgs[1];
      if (!id) {
        console.error("Usage: aeolus webhook rm <id>");
        process.exit(1);
      }
      const ok = removeWebhookTrigger(id);
      console.log(ok ? `✓ Removed webhook '${id}'` : `✖ Webhook '${id}' not found`);
      process.exit(ok ? 0 : 1);
    }
    console.error("Usage: aeolus webhook [list|add <name> <prompt>|rm <id>]");
    process.exit(1);
  }
  if (opts.command === "passthrough") {
    try {
      const proc = Bun.spawnSync(["agy", ...opts.passthroughArgs], {
        cwd: opts.cwd,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
        env: process.env,
      });
      process.exit(proc.exitCode ?? 1);
    } catch (err) {
      console.error(
        `aeolus: failed to invoke 'agy': ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(127);
    }
  }
  if (opts.command === "plugin") {
    const action = (opts.subArgs[0] ?? "install").toLowerCase();
    const pluginDir = resolveBundledPluginDir();
    if (action === "path") {
      console.log(pluginDir);
      return;
    }
    if (action === "validate") {
      const proc = Bun.spawnSync(["agy", "plugin", "validate", "--strict", pluginDir], {
        stdout: "inherit",
        stderr: "inherit",
      });
      process.exit(proc.exitCode);
    }
    const res = await installBundledTokenGuard();
    console.log(res.ok ? `✓ ${res.message}` : `✖ ${res.message}`);
    if (res.ok) {
      // Ensure token-guard.json exists with defaults if not yet initialized
      saveTokenGuardConfig(loadTokenGuardConfig());
    }
    process.exit(res.ok ? 0 : 1);
  }

  const savedStartupCfg = opts.command === "run" ? loadTuiConfig() : null;
  const effectiveWorktree = opts.worktree ?? (savedStartupCfg?.defaultWorktree ? true : undefined);
  if (effectiveWorktree) {
    const wtName = typeof effectiveWorktree === "string" ? effectiveWorktree : undefined;
    const created = createWorktree(opts.cwd, wtName);
    if (!created.ok || !created.path) {
      console.error(`Failed to create worktree: ${created.error ?? "unknown error"}`);
      process.exit(1);
    }
    opts.cwd = created.path;
  }

  if (opts.command === "onboard") {
    const action = (opts.subArgs[0] ?? "start").toLowerCase();
    let requestedType: string | undefined;
    for (let i = 0; i < opts.subArgs.length; i++) {
      const a = opts.subArgs[i]!;
      if ((a === "--type" || a === "--agent-type") && opts.subArgs[i + 1]) {
        requestedType = opts.subArgs[i + 1];
      } else if (a.startsWith("--type=")) {
        requestedType = a.slice("--type=".length);
      } else if (a.startsWith("--agent-type=")) {
        requestedType = a.slice("--agent-type=".length);
      }
    }

    if (action === "list" || action === "types") {
      console.log("Available Aeolus Agent Types:");
      for (const spec of listAgentTypes({ cwd: opts.cwd })) {
        console.log(`  ${formatAgentTypeCatalogLine(spec)}`);
      }
      console.log("\nDrop custom JSON specs into ~/.gemini/aeolus/agent-types/<id>.json or .aeolus/agent-types/<id>.json");
      return;
    }

    if (action === "status") {
      const state = readOnboardingState();
      const active = isOnboardingActive();
      const spec = resolveAgentTypeForDir(undefined, { cwd: opts.cwd });
      const identity = buildIdentitySystemPromptAppend();
      const pending = getLatestPendingHatch();
      const defParts: string[] = [];
      if (spec.defaults?.effort) defParts.push(`effort=${spec.defaults.effort}`);
      if (spec.defaults?.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
      console.log(`Aeolus Onboarding Status`);
      console.log(`  Profile: ${opts.profile ?? "default"}`);
      console.log(`  Agent type: ${spec.icon} ${spec.id} (${spec.label})`);
      if (defParts.length > 0) {
        console.log(`  Smart defaults: ${defParts.join(" · ")}`);
      }
      console.log(`  State: ${active ? "active (BOOTSTRAP.md armed)" : state?.status ?? "unseeded"}`);
      console.log(
        `  Core files: ${identity.filesLoaded.length > 0 ? identity.filesLoaded.map((f) => `${f.name} (${f.bytes}B)`).join(", ") : "(none yet)"}`,
      );
      if (pending) {
        console.log(`  Pending Hatch Card: ${pending.id} (${pending.files.map((f) => f.name).join(", ")})`);
      }
      console.log(`  Available agent types: ${listAgentTypes({ cwd: opts.cwd }).map((t) => t.id).join(", ")}`);
      return;
    }

    if (action === "skip") {
      skipOnboarding(undefined, { surface: "cli" });
      console.log("✓ Onboarding skipped and BOOTSTRAP.md archived (0 extra tokens).");
      return;
    }

    const positionalType =
      !requestedType && action !== "start" && action !== "reset" && !action.startsWith("-")
        ? action
        : requestedType;
    if (positionalType && !hasAgentType(positionalType, { cwd: opts.cwd })) {
      console.error(
        `Unknown agent type "${positionalType}". Available: ${listAgentTypes({ cwd: opts.cwd }).map((t) => t.id).join(", ")}`,
      );
      process.exit(1);
    }

    const res = startConversationalOnboarding(undefined, {
      agentType: positionalType,
      surface: "cli",
    });
    console.log(
      `🌬 First-Breath onboarding armed (${res.agentType}) -> ${res.bootstrapPath}`,
    );
    if (res.hadExistingIdentity) {
      console.log(
        "  Existing core files stay intact until you approve the new Hatch Card.",
      );
    }
    console.log("  Open Aeolus (TUI, Telegram, or PWA) and say hello to hatch.");
    return;
  }

  if (opts.command === "remote" || opts.command === "gateway" || opts.command === "daemon") {
    await runRemoteDaemon(opts);
    return;
  }

  if (opts.command === "pairing") {
    const store = new PairingStore();
    const action = (opts.subArgs[0] ?? "list").toLowerCase();
    const platform = (opts.subArgs[1] ?? "telegram").toLowerCase();
    if (action === "list") {
      const approved = store.listApproved(platform);
      const pending = store.listPending(platform);
      console.log(`Approved ${platform} users (${approved.length}):`);
      if (approved.length === 0) console.log("  (none)");
      for (const a of approved) {
        console.log(
          `  - ${a.userId}${a.username ? ` (@${a.username})` : ""} · approved ${new Date(a.approvedAt).toISOString()}`,
        );
      }
      console.log(`Pending ${platform} requests (${pending.length}):`);
      if (pending.length === 0) console.log("  (none)");
      for (const p of pending) {
        const minsLeft = Math.max(1, Math.ceil((p.expiresAt - Date.now()) / 60_000));
        console.log(
          `  - user_id=${p.userId}${p.username ? ` (@${p.username})` : ""} · expires in ${minsLeft}m`,
        );
      }
      return;
    }
    if (action === "approve") {
      const code = opts.subArgs[2] ?? opts.subArgs[1];
      const targetPlatform = opts.subArgs[2] ? platform : "telegram";
      if (!code) {
        console.error("Usage: aeolus pairing approve [telegram] <CODE>");
        process.exit(1);
      }
      const res = store.approveCode(targetPlatform, code);
      if (res.ok) {
        console.log(
          `✓ Approved ${targetPlatform} user ${res.entry.userId}${res.entry.username ? ` (@${res.entry.username})` : ""}`,
        );
        return;
      }
      console.error(
        res.reason === "locked_out"
          ? `✖ Pairing approval temporarily locked out (retry in ${res.retryAfterSec ?? 3600}s)`
          : "✖ Invalid or expired pairing code",
      );
      process.exit(1);
    }
    if (action === "revoke") {
      const userId = opts.subArgs[2] ?? opts.subArgs[1];
      const targetPlatform = opts.subArgs[2] ? platform : "telegram";
      if (!userId) {
        console.error("Usage: aeolus pairing revoke [telegram] <USER_ID>");
        process.exit(1);
      }
      const removed = store.revokeUser(targetPlatform, userId);
      console.log(removed ? `✓ Revoked ${targetPlatform} user ${userId}` : `User ${userId} not found.`);
      return;
    }
    if (action === "clear" || action === "clear-pending") {
      const cleared = store.clearPending(platform);
      console.log(`✓ Cleared ${cleared} pending ${platform} pairing request(s).`);
      return;
    }
    console.error("Usage: aeolus pairing [list|approve|revoke|clear] [telegram] [arg]");
    process.exit(1);
  }

  if (opts.command === "search") {
    const db = new SessionIndexDb();
    try {
      db.syncAllSources();
      const query = opts.subArgs.join(" ").trim();
      const hits = db.search(query, { limit: 20 });
      if (hits.length === 0) {
        console.log("No matches found.");
      } else {
        for (const h of hits) {
          console.log(`[${h.source}] ${h.updatedAt.slice(0, 10)} | ${h.title}`);
          console.log(`  ${h.snippet}`);
        }
      }
    } finally {
      db.close();
    }
    return;
  }

  if (opts.command === "insights") {
    const db = new SessionIndexDb();
    try {
      db.syncAllSources();
      const rep = db.computeInsights();
      console.log(`Sessions: ${rep.totalSessions} | Messages: ${rep.totalMessages} | Cache Hit: ${rep.tokens.cacheHitPct}%`);
      console.log(`Sources: agy=${rep.bySource.agy} hermes=${rep.bySource.hermes} claude=${rep.bySource.claude} codex=${rep.bySource.codex}`);
      console.log(`Pools: Gemini=${rep.poolBreakdown.gemini.sessions} | Claude/GPT=${rep.poolBreakdown.thirdParty.sessions} | Other=${rep.poolBreakdown.other.sessions}`);
      if (rep.topTools.length > 0) {
        console.log("Top tools:", rep.topTools.map((t) => `${t.name}(${t.count})`).join(", "));
      }
    } finally {
      db.close();
    }
    return;
  }

  if (opts.command === "spawn") {
    const positional: string[] = [];
    let port: number | undefined;
    let telegramToken: string | undefined;
    const allowUsers: string[] = [];
    let tunnelMode: TunnelMode | undefined;
    let installDaemon = false;
    let force = false;
    let packSource: string | undefined;
    let enableWatches = false;
    let enableSchedules = false;

    for (let i = 0; i < opts.subArgs.length; i++) {
      const a = opts.subArgs[i]!;
      if ((a === "--from" || a === "--pack") && opts.subArgs[i + 1]) {
        packSource = opts.subArgs[++i]!;
      } else if (a.startsWith("--from=")) {
        packSource = a.slice("--from=".length);
      } else if (a.startsWith("--pack=")) {
        packSource = a.slice("--pack=".length);
      } else if (a === "--enable-watches") {
        enableWatches = true;
      } else if (a === "--enable-schedules") {
        enableSchedules = true;
      } else if ((a === "--port" || a === "-p") && opts.subArgs[i + 1]) {
        const parsed = Number.parseInt(opts.subArgs[++i]!, 10);
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
      } else if (a.startsWith("--port=")) {
        const parsed = Number.parseInt(a.slice("--port=".length), 10);
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
      } else if ((a === "--telegram-token" || a === "--token") && opts.subArgs[i + 1]) {
        telegramToken = opts.subArgs[++i]!;
      } else if (a.startsWith("--telegram-token=")) {
        telegramToken = a.slice("--telegram-token=".length);
      } else if (a === "--allow-user" && opts.subArgs[i + 1]) {
        allowUsers.push(opts.subArgs[++i]!);
      } else if (a.startsWith("--allow-user=")) {
        allowUsers.push(a.slice("--allow-user=".length));
      } else if (a === "--tunnel" && opts.subArgs[i + 1]) {
        const tm = opts.subArgs[++i]!.toLowerCase();
        if (
          tm === "auto" ||
          tm === "cloudflared-named" ||
          tm === "cloudflared" ||
          tm === "tailscale" ||
          tm === "none"
        ) {
          tunnelMode = tm;
        }
      } else if (a === "--start" || a === "--daemon" || a === "--install") {
        installDaemon = true;
      } else if (a === "--force" || a === "-f") {
        force = true;
      } else if (!a.startsWith("-")) {
        positional.push(a);
      }
    }

    if (positional.length === 0 && !packSource) {
      console.log(formatSpawnUsage(opts.cwd));
      return;
    }

    const res = await spawnFleetAgent({
      agentType: packSource ? "" : positional[0]!,
      name: packSource ? positional[0] : positional[1],
      packSource,
      enableWatches,
      enableSchedules,
      cwd: opts.cwd,
      port,
      telegramToken,
      allowUsers: allowUsers.length > 0 ? allowUsers : undefined,
      tunnelMode,
      installDaemon,
      force,
    });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "pack") {
    const res = await applyPackCommand(opts.subArgs.join(" "), {
      cwd: opts.cwd,
      surface: "cli",
    });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "doctor") {
    const wantFix = opts.subArgs.some((a) => a === "--fix" || a === "fix" || a === "-f");
    if (wantFix) {
      const fixReport = await runDoctorAutoFix({ cwd: opts.cwd });
      console.log(formatDoctorFixReport(fixReport));
      if (!fixReport.ok) process.exit(1);
      return;
    }
    const report = await runCockpitDoctor({ cwd: opts.cwd });
    console.log(formatDoctorReportText(report));
    if (report.failCount > 0) process.exit(1);
    return;
  }

  if (opts.command === "init") {
    const res = await runInitWizard({
      subArgs: opts.subArgs,
      cwd: opts.cwd,
      profile: opts.profile,
    });
    if (res.exitCode !== 0) process.exit(res.exitCode);
    return;
  }

  if (opts.command === "project") {
    const res = applyProjectCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    console.log(res.rawPath ?? res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "recall") {
    const res = await applyRecallCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "journal") {
    const res = applyJournalCommand(opts.subArgs.join(" "));
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "people") {
    const res = applyPeopleCommand(opts.subArgs.join(" "));
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "flow") {
    const res = applyFlowCommand(opts.subArgs.join(" "));
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "quota") {
    const res = applyQuotaAutopilotCommand(opts.subArgs.join(" "), { dir: AEOLUS_DIR, profile: getActiveProfile() });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "skill") {
    const res = await applySkillCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "backup") {
    const res = applyBackupCliCommand(opts.subArgs);
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "sandbox") {
    const dryRun = opts.subArgs.includes("--dry-run") || opts.subArgs.includes("--check");
    const domains: string[] = [];
    for (let i = 0; i < opts.subArgs.length; i++) {
      if (opts.subArgs[i] === "--domain" && opts.subArgs[i + 1]) domains.push(opts.subArgs[++i]!);
    }
    const guardCfg = loadTokenGuardConfig();
    const sync = syncAeolusPolicyToAgySettings(
      {
        readPaths: [opts.cwd],
        writePaths: [opts.cwd],
        allowedDomains: domains,
        deniedCommands: guardCfg.denyRules,
        enableTerminalSandbox: true,
      },
      { dryRun },
    );
    console.log(
      dryRun
        ? `🔍 Dry-run OS sandbox sync (${sync.settingsPath}): +${sync.addedAllow} allow, +${sync.addedDeny} deny`
        : `✓ Synced OS sandbox rules to ${sync.settingsPath} (+${sync.addedAllow} allow, +${sync.addedDeny} deny)${sync.backupPath ? `\n  Backup: ${sync.backupPath}` : ""}`,
    );
    return;
  }

  if (opts.command === "mission") {
    const res = applyMissionCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    if (res.needsStep) {
      const stepped = await executeMissionStep(res.needsStep, {
        admission: { currentWorkspace: opts.cwd },
        invokeStep: createWarmMissionExecutor({ sandbox: true }),
      });
      if (stepped.ok) {
        console.log("\n" + formatMissionTelegramCard(stepped.mission, stepped.checkpoint));
      } else {
        console.error(`Mission step failed: ${stepped.error}`);
        process.exit(1);
      }
    }
    return;
  }

  if (opts.command === "connect") {
    const res = await applyConnectCommand(opts.subArgs.join(" "));
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "remind") {
    const res = applyRemindCommand(opts.subArgs.join(" "));
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "briefing") {
    const res = await applyBriefingCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    if (res.wantsCard && res.briefing) {
      const rendered = await renderVisualCardToPng(buildBriefingCardHtml(res.briefing), {
        cwd: opts.cwd,
        filenamePrefix: "briefing-card",
      });
      if (rendered.ok) {
        console.log(`\n🎨 Elemental briefing card saved → ${rendered.path} (${rendered.width}x${rendered.height} @2x)`);
      } else {
        console.log(`\n🎨 Visual card skipped: ${rendered.error}`);
      }
    }
    if (res.wantsVoice && res.speakText) {
      const synth = await synthesizeSpeech(res.speakText);
      if (synth.ok) {
        console.log(
          `\n🎙 Voice briefing synthesized (${synth.provider}, ${synth.audio.byteLength} bytes, .${synth.ext}).`,
        );
      } else {
        console.log(`\n🎙 Voice synthesis skipped: ${synth.error}`);
      }
    }
    return;
  }

  if (opts.command === "memory") {
    const sub = (opts.subArgs[0] ?? "digest").toLowerCase();
    const numArg = Number.parseInt(opts.subArgs[1] ?? "", 10);
    const days = Number.isFinite(numArg) && numArg > 0 ? numArg : undefined;
    if (sub === "show" || sub === "cat") {
      const memPath = join(AEOLUS_DIR, "MEMORY.md");
      if (!existsSync(memPath)) {
        console.log("MEMORY.md is empty — use `/remember <fact>` or `/onboard` to initialize.");
      } else {
        console.log(readFileSync(memPath, "utf8").trim() || "(MEMORY.md is empty)");
      }
      return;
    }
    if (sub === "timeline" || sub === "history") {
      console.log(formatMemoryTimeline(undefined, { days }));
      return;
    }
    if (sub === "digest" || sub === "weekly" || sub === "recap") {
      console.log(formatMemoryDigest(undefined, { days }));
      return;
    }
    if (sub === "audit" || sub === "log") {
      console.log(formatMemoryAuditReport());
      return;
    }
    if (sub === "threads" || sub === "arcs") {
      console.log(formatOpenThreadsReport());
      return;
    }
    if (sub === "undo" || sub === "revert") {
      const res = undoLastDreamWrite();
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }
    console.log(formatMemoryDigest(undefined, { days }));
    return;
  }

  if (opts.command === "fleet") {
    const action = (opts.subArgs[0] ?? "status").toLowerCase();
    const target = opts.subArgs[1]?.trim();

    if (action === "status" || action === "list" || action === "ls") {
      console.log(formatFleetSummary(listFleetProfiles({ cwd: opts.cwd }), { cwd: opts.cwd }));
      return;
    }

    if (action === "relays" || action === "audit" || action === "history") {
      const limit = Number.parseInt(opts.subArgs[1] ?? "15", 10);
      console.log(formatFleetRelayHistory(readFleetRelayAudit(undefined, Number.isFinite(limit) ? limit : 15)));
      return;
    }

    if (action === "council" || action === "deliberate") {
      const parsed = parseCouncilArgs(opts.subArgs.slice(1).join(" "));
      if (parsed.help || !parsed.question) {
        console.log(formatCouncilUsage());
        if (!parsed.help) process.exit(1);
        return;
      }
      const res = await runFleetCouncil({
        question: parsed.question,
        seats: parsed.seats.length > 0 ? parsed.seats : undefined,
        skipSynthesis: parsed.skipSynthesis,
        cwd: opts.cwd,
      });
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }

    if (action === "ask" || action === "relay" || action === "delegate") {
      const task = opts.subArgs.slice(2).join(" ").trim();
      if (!target || !task) {
        console.error("Usage: aeolus fleet ask <profile> <question or task>");
        process.exit(1);
      }
      const res = await runFleetRelay({
        targetProfile: target,
        task,
        cwd: opts.cwd,
      });
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }

    if (action === "pause" || action === "unpause") {
      if (!target) {
        console.error(`Usage: aeolus fleet ${action} <profile>`);
        process.exit(1);
      }
      const res = setFleetAgentPaused(target, action === "pause");
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }

    if (action === "start" || action === "stop" || action === "logs") {
      if (!target) {
        console.error(`Usage: aeolus fleet ${action} <profile>`);
        process.exit(1);
      }
      const isDefault = target.toLowerCase() === "default";
      const profile = isDefault ? undefined : parseProfileName(target);
      const paths = resolveProfilePaths({ profile });
      if (action === "logs") {
        console.log(readDaemonLogs(50, paths.stdoutLog, paths.stderrLog));
        return;
      }
      if (action === "stop") {
        const res = await stopDaemon({ profile });
        console.log(res.message);
        if (!res.ok) process.exit(1);
        return;
      }
      const cfg = loadRemoteConfig(paths.remoteConfigPath);
      const hasTg = Boolean(loadTelegramBotToken(paths.telegramTokenPath));
      const res = await installAndStartDaemon({
        cwd: cfg.daemonCwd || opts.cwd,
        profile,
        port: cfg.webPort,
        tunnelMode: cfg.tunnelMode,
        withWeb: true,
        withTelegram: hasTg,
        remoteConfigPath: paths.remoteConfigPath,
        stdoutLog: paths.stdoutLog,
        stderrLog: paths.stderrLog,
      });
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }

    console.log("Usage: aeolus fleet [status | ask <name> <prompt> | council <question> | relays | start <name> | stop <name> | pause <name> | unpause <name> | logs <name>]");
    return;
  }

  if (opts.command === "watch") {
    const outcome = applyWatchCommand(opts.subArgs.join(" "), { cwd: opts.cwd });
    if (outcome.runTarget) {
      const report = await evaluateDueWatchProbes({
        forceAll: outcome.runTarget === "all",
        targetNameOrId:
          outcome.runTarget === "all" || outcome.runTarget === "due"
            ? undefined
            : outcome.runTarget,
      });
      if (report.checkedCount === 0) {
        console.log("No matching watch probes to run.");
        return;
      }
      for (const r of report.results) {
        const icon = r.outcome.ok ? "🟢" : "🔴";
        const evTag = r.event ? ` [${r.event.eventType.toUpperCase()}]` : "";
        console.log(`${icon} ${r.probe.name} (${r.probe.kind}): ${r.outcome.summary}${evTag}`);
      }
      return;
    }
    console.log(outcome.message);
    if (!outcome.ok) process.exit(1);
    return;
  }

  if (opts.command === "embody") {
    const sub = (opts.subArgs[0] ?? "status").toLowerCase();
    if (sub === "status" || sub === "list") {
      const status = getEmbodyStatus({ workspaceDir: opts.cwd });
      console.log(formatEmbodyStatus(status));
      return;
    }
    if (sub === "compile") {
      const stateArg = (opts.subArgs[1] ?? "").toLowerCase();
      const keysPath = opts.subArgs[2] ?? "";
      const inbetweensPath = opts.subArgs[3];
      if (!isSpriteActivityState(stateArg) || !keysPath) {
        console.error(
          "Usage: aeolus embody compile <idle|thinking|working|listening|celebrating> <keys_2x2> [inbetweens_2x2]",
        );
        process.exit(1);
      }
      try {
        const res = compileSpriteSheet({ state: stateArg, keysPath, inbetweensPath });
        console.log(
          [
            `✓ Compiled ${res.state} (${res.frames} frames, ${(res.cycleMs / 1000).toFixed(2)}s, ${res.tileWidth}x${res.tileHeight})`,
            `  GIF:      ${res.gifPath}`,
            ...(res.mp4Path ? [`  MP4:      ${res.mp4Path}`] : ["  MP4:      skipped (ffmpeg not found)"]),
            `  Sheet:    ${res.sheetPath}`,
            `  Manifest: ${res.manifestPath}`,
          ].join("\n"),
        );
      } catch (err) {
        console.error(`✖ Embody compile failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
      return;
    }
    if (sub === "guide" || sub === "prompt") {
      console.log(buildEmbodyPrompt(opts.subArgs.slice(1).join(" "), { workspaceDir: opts.cwd }));
      return;
    }
    console.log(
      [
        "Usage: aeolus embody <command>",
        "  status                                     Show installed companion sprite states",
        "  compile <state> <keys_2x2> [inbetweens]    Slice, align & export .gif/.mp4/_sheet.png + manifest.json",
        "  guide [concept]                            Print guided /embody prompt",
      ].join("\n"),
    );
    return;
  }

  if (opts.command === "mcp-proxy") {
    const serverId = opts.subArgs[0]?.trim() ?? "";
    const code = await runAeolusMcpProxy(serverId, { dir: AEOLUS_DIR });
    if (code !== 0) process.exit(code);
    return;
  }

  if (opts.command === "mcp") {
    const rawMcpArgs = opts.subArgs
      .map((a) => (/[\s"'\\]/.test(a) || a.length === 0 ? `"${a.replace(/([\\"$])/g, "\\$1")}"` : a))
      .join(" ");
    const res = applyMcpCommand(rawMcpArgs, {
      dir: AEOLUS_DIR,
      profile: opts.profile ?? getActiveProfile(),
      scriptPath: `${import.meta.dir}/index.tsx`,
    });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "world") {
    const rawWorldArgs = opts.subArgs
      .map((a) => (/[\s"'\\]/.test(a) || a.length === 0 ? `"${a.replace(/([\\"$])/g, "\\$1")}"` : a))
      .join(" ");
    const res = await applyWorldCommand(rawWorldArgs, { dir: AEOLUS_DIR });
    console.log(res.message);
    if (!res.ok) process.exit(1);
    return;
  }

  if (opts.command === "mcp-tools") {
    await runAeolusMcpToolsServer({ cwd: opts.cwd });
    return;
  }

  if (opts.command === "tools") {
    const outcome = applyToolsCommand(opts.subArgs.join(" "));
    if (outcome.testTarget) {
      const results =
        outcome.testTarget === "all"
          ? await testAllToolConnectors({ dir: AEOLUS_DIR })
          : [await testToolConnector(outcome.testTarget, { dir: AEOLUS_DIR })];
      console.log(formatToolHealthReport(results));
      if (outcome.testTarget !== "all" && results[0]?.status === "error") {
        process.exit(1);
      }
      return;
    }
    if (outcome.mcpAction === "install") {
      const res = await installAeolusMcpToolsServer({
        scriptPath: `${import.meta.dir}/index.tsx`,
      });
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }
    if (outcome.mcpAction === "remove") {
      const res = await removeAeolusMcpToolsServer();
      console.log(res.message);
      if (!res.ok) process.exit(1);
      return;
    }
    console.log(outcome.message);
    if (!outcome.ok) process.exit(1);
    return;
  }

  if (opts.command === "voice") {
    const outcome = applyVoiceCommand(opts.subArgs.join(" "));
    if (outcome.triggerTestText) {
      const synth = await synthesizeSpeech(outcome.triggerTestText);
      if (!synth.ok) {
        console.error(`⚠ Voice test failed: ${synth.error}`);
        process.exit(1);
      }
      console.log(
        `✓ Voice synthesized via ${synth.provider} (${synth.voiceId}) · ${synth.audio.byteLength.toLocaleString()} bytes (${synth.mimeType}${synth.isOggOpus ? ", Telegram waveform-ready" : ""})`,
      );
      return;
    }
    console.log(outcome.message);
    if (!outcome.ok) process.exit(1);
    return;
  }

  if (opts.command === "presence") {
    const activeType = resolveAgentTypeForDir(undefined, { cwd: opts.cwd }).id;
    const outcome = applyPresenceCommand(opts.subArgs.join(" "), {
      defaultMode: activeType === "ops" ? "ops" : "companion",
    });
    if (outcome.triggerPing || outcome.triggerDream) {
      console.log(
        outcome.triggerDream
          ? "Manual dream consolidation runs inside an active TUI or remote session (`/memory dream` or `/presence dream now`)."
          : "Live proactive check-in pings run inside `aeolus remote` (use Telegram `/presence ping` or Web PWA `/presence`).",
      );
      return;
    }
    console.log(outcome.message);
    if (!outcome.ok) process.exit(1);
    return;
  }

  if (opts.command === "schedule") {
    const action = (opts.subArgs[0] ?? "list").toLowerCase();
    if (action === "list") {
      const list = loadSchedules();
      if (list.length === 0) console.log("No scheduled automations configured.");
      for (const j of list) {
        console.log(`${j.id} [${j.enabled ? "ON" : "OFF"}] (${j.cron}) ${j.name} — ${j.lastStatus}: ${j.prompt}`);
      }
    } else if (action === "add" && opts.subArgs.length >= 3) {
      const cron = opts.subArgs[1]!;
      const prompt = opts.subArgs.slice(2).join(" ");
      const created = addSchedule({ name: prompt.slice(0, 32), cron, prompt, cwd: opts.cwd });
      console.log(`Added schedule ${created.id} (${created.cron}): ${created.prompt}`);
    } else if (action === "rm" && opts.subArgs[1]) {
      console.log(removeSchedule(opts.subArgs[1]) ? "Removed." : "Not found.");
    } else if (action === "run" && opts.subArgs[1]) {
      const job = loadSchedules().find((j) => j.id === opts.subArgs[1] || j.name === opts.subArgs[1]);
      if (!job) {
        console.error("Schedule not found.");
        process.exit(1);
      }
      const res = await runScheduledAutomation(job);
      console.log(`[${res.outcome === "held_quota" ? res.outcome : res.job.lastStatus}] ${res.output}`);
    } else if (action === "tick") {
      const due = getDueSchedules(loadSchedules());
      for (const job of due) {
        const res = await runScheduledAutomation(job);
        console.log(res.outcome === "held_quota"
          ? `${job.id} [held_quota]: ${res.output}`
          : `${job.id} [${res.job.lastStatus}]: ${res.job.lastOutputPreview}`);
      }
      if (due.length === 0) console.log("No schedules due right now.");
    } else {
      console.log('Usage: aeolus schedule [list | add "<cron>" <prompt> | run <id> | tick | rm <id>]');
    }
    return;
  }

  if (opts.command === "kanban") {
    const store = new KanbanStore();
    try {
      const action = (opts.subArgs[0] ?? "list").toLowerCase();
      if (action === "list" || action === "ready") {
        const list = action === "ready" ? store.getReadyTasks() : store.listTasks();
        if (list.length === 0) console.log("No tasks.");
        for (const t of list) {
          const deps = t.dependsOn.length > 0 ? ` <- [${t.dependsOn.join(",")}]` : "";
          console.log(`${t.id} [${t.status}] P${t.priority} ${t.title}${deps}`);
        }
      } else if (action === "add" && opts.subArgs.length >= 2) {
        const task = store.createTask({ title: opts.subArgs.slice(1).join(" "), cwd: opts.cwd });
        console.log(`Created ${task.id}: ${task.title}`);
      } else if (action === "dep" && opts.subArgs[1] && opts.subArgs[2]) {
        store.addDependency(opts.subArgs[1], opts.subArgs[2]);
        console.log(`Linked ${opts.subArgs[1]} -> depends on ${opts.subArgs[2]}`);
      } else if (action === "move" && opts.subArgs[1] && opts.subArgs[2]) {
        const updated = store.updateStatus(opts.subArgs[1], opts.subArgs[2] as KanbanStatus);
        console.log(updated ? `Moved ${updated.id} -> ${updated.status}` : "Task not found.");
      } else if (action === "rm" && opts.subArgs[1]) {
        console.log(store.deleteTask(opts.subArgs[1]) ? "Deleted." : "Task not found.");
      } else {
        console.log("Usage: aeolus kanban [list|ready|add <title>|dep <id> <depId>|move <id> <status>|rm <id>]");
      }
    } finally {
      store.close();
    }
    return;
  }

  const explicitSetupCommand = opts.command === "setup";
  const autoFirstRun = opts.command === "run" && needsFirstRunSetup();

  // Clean non-interactive mode for `aeolus setup --non-interactive` or piped/CI shells
  if (explicitSetupCommand && isNonInteractiveSetup(opts.setup)) {
    const report = await runSetupPreflight({ cwd: opts.cwd });
    const formatted = formatNonInteractiveSetupReport(report);
    process.stdout.write(formatted.text);
    process.exit(formatted.exitCode);
  }

  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    enableMouseMovement: true,
    screenMode: opts.inline ? "split-footer" : "alternate-screen",
  });

  const cleanup = (code = 0) => {
    try {
      renderer.destroy();
    } catch {
      // ignore
    }
    process.exit(code);
  };
  process.once("SIGTERM", () => cleanup(0));

  createRoot(renderer).render(
    <BootstrapRoot
      opts={opts}
      renderer={renderer}
      startInSetup={explicitSetupCommand || (autoFirstRun && Boolean(process.stdin.isTTY))}
      explicitSetupCommand={explicitSetupCommand}
      onExit={cleanup}
    />,
  );
}

main().catch((err) => {
  console.error("Fatal aeolus error:", err);
  process.exit(1);
});
