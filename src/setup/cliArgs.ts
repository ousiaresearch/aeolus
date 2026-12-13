import { resolve } from "node:path";
import { formatBucketSummary } from "../store/quota.js";
import { fmtTokens } from "../utils/format.js";
import type { PreflightReport } from "./preflight.js";

export const SETUP_SECTIONS = [
  "auth",
  "plugin",
  "theme",
  "model",
  "identity",
  "mcp",
  "import",
] as const;

export type SetupSectionId = (typeof SETUP_SECTIONS)[number];
export type SetupMode = "first-run" | "express" | "full" | "quick" | "reconfigure" | "minimal";

export type RemoteDaemonAction =
  | "run"
  | "install"
  | "uninstall"
  | "start"
  | "stop"
  | "restart"
  | "status"
  | "logs";

export const REMOTE_DAEMON_ACTIONS: readonly RemoteDaemonAction[] = [
  "install",
  "uninstall",
  "start",
  "stop",
  "restart",
  "status",
  "logs",
];

export interface ParsedCliArgs {
  command:
    | "run"
    | "setup"
    | "remote"
    | "gateway"
    | "daemon"
    | "search"
    | "insights"
    | "schedule"
    | "kanban"
    | "plugin"
    | "version"
    | "help";
  cwd: string;
  theme?: string;
  preset?: "braille" | "d30";
  model?: string;
  effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  mode?: "default" | "accept-edits" | "auto" | "plan";
  remoteControl?: boolean;
  resumeSessionId?: string;
  worktree?: string | true;
  extraAcpArgs: string[];
  subArgs: string[];
  setup: {
    section?: SetupSectionId;
    mode?: SetupMode;
    reset: boolean;
    nonInteractive: boolean;
  };
  remote: {
    action: RemoteDaemonAction;
    port?: number;
    host?: string;
    tunnelMode?: "auto" | "cloudflared-named" | "cloudflared" | "tailscale" | "none";
    tunnelName?: string;
    tunnelUrl?: string;
    tunnelToken?: string;
    withTelegram: boolean;
    withWeb: boolean;
    noQr: boolean;
    daemonChild: boolean;
    detach: boolean;
    setToken?: string;
    allowUsers: string[];
  };
}

export function isSetupSectionId(value: string): value is SetupSectionId {
  return (SETUP_SECTIONS as readonly string[]).includes(value);
}

export function parseCliArgs(argv: string[], baseCwd = process.cwd()): ParsedCliArgs {
  let command: ParsedCliArgs["command"] = "run";
  let cwd = baseCwd;
  let theme: string | undefined;
  let preset: "braille" | "d30" | undefined;
  let model: string | undefined;
  let effort: ParsedCliArgs["effort"];
  let mode: ParsedCliArgs["mode"];
  let remoteControl: boolean | undefined;
  let resumeSessionId: string | undefined;
  let worktree: string | true | undefined;
  const extraAcpArgs: string[] = [];
  const subArgs: string[] = [];
  const setup: ParsedCliArgs["setup"] = {
    reset: false,
    nonInteractive: false,
  };
  const remote: ParsedCliArgs["remote"] = {
    action: "run",
    withTelegram: false,
    withWeb: false,
    noQr: false,
    daemonChild: false,
    detach: false,
    allowUsers: [],
  };

  let startIdx = 0;
  if (argv[0] === "setup") {
    command = "setup";
    startIdx = 1;
    if (argv[1] && !argv[1].startsWith("-") && isSetupSectionId(argv[1].toLowerCase())) {
      setup.section = argv[1].toLowerCase() as SetupSectionId;
      startIdx = 2;
    }
  } else if (argv[0] === "remote") {
    command = "remote";
    remote.withWeb = true;
    startIdx = 1;
    if (
      argv[1] &&
      !argv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(argv[1].toLowerCase())
    ) {
      remote.action = argv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (argv[0] === "gateway" || argv[0] === "telegram") {
    command = "gateway";
    remote.withTelegram = true;
    startIdx = 1;
    if (
      argv[1] &&
      !argv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(argv[1].toLowerCase())
    ) {
      remote.action = argv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (argv[0] === "daemon") {
    command = "daemon";
    remote.withWeb = true;
    remote.withTelegram = true;
    remote.action = "status";
    startIdx = 1;
    if (
      argv[1] &&
      !argv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(argv[1].toLowerCase())
    ) {
      remote.action = argv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (
    argv[0] === "search" ||
    argv[0] === "insights" ||
    argv[0] === "schedule" ||
    argv[0] === "kanban" ||
    argv[0] === "plugin"
  ) {
    command = argv[0];
    startIdx = 1;
  }

  for (let i = startIdx; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      command = "help";
      return {
        command,
        cwd,
        theme,
        preset,
        model,
        effort,
        mode,
        remoteControl,
        resumeSessionId,
        worktree,
        extraAcpArgs,
        subArgs,
        setup,
        remote,
      };
    } else if (a === "-v" || a === "--version") {
      command = "version";
      return {
        command,
        cwd,
        theme,
        preset,
        model,
        effort,
        mode,
        remoteControl,
        resumeSessionId,
        worktree,
        extraAcpArgs,
        subArgs,
        setup,
        remote,
      };
    } else if (a === "--cwd" && argv[i + 1]) {
      cwd = resolve(argv[++i]);
    } else if (a === "-w" || a === "--worktree") {
      if (argv[i + 1] && !argv[i + 1].startsWith("-")) {
        worktree = argv[++i];
      } else {
        worktree = true;
      }
    } else if (a === "--theme" && argv[i + 1]) {
      theme = argv[++i];
    } else if (a === "--preset" && argv[i + 1]) {
      const p = argv[++i];
      if (p === "braille" || p === "d30") preset = p;
    } else if (a === "--model" && argv[i + 1]) {
      model = argv[++i];
    } else if (a === "--effort" && argv[i + 1]) {
      const e = argv[++i].toLowerCase();
      if (e === "none" || e === "low" || e === "medium" || e === "high" || e === "xhigh" || e === "max") {
        effort = e;
      }
    } else if (a === "--mode" && argv[i + 1]) {
      const m = argv[++i].toLowerCase();
      if (m === "default" || m === "accept-edits" || m === "auto" || m === "plan") {
        mode = m;
      }
    } else if (a === "--remote-control") {
      remoteControl = true;
    } else if ((a === "--resume" || a === "-r") && argv[i + 1]) {
      resumeSessionId = argv[++i];
    } else if (a === "--sandbox") {
      extraAcpArgs.push("--sandbox");
    } else if (a === "--process-per-session") {
      extraAcpArgs.push("--process-per-session");
    } else if (a === "--yolo" || a === "--dangerously-skip-permissions") {
      extraAcpArgs.push("--dangerously-skip-permissions");
    } else if (a === "--disable-telemetry") {
      extraAcpArgs.push("--disable-telemetry");
    } else if (a === "--no-default-customizations") {
      extraAcpArgs.push("--include-default-customizations=false");
    } else if (a === "--ide-mcp-port" && argv[i + 1]) {
      const p = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(p) && p > 0 && p <= 65535) {
        extraAcpArgs.push("--ide-mcp-port", String(p));
      }
    } else if (a === "--log-file" && argv[i + 1]) {
      extraAcpArgs.push("--log-file", resolve(argv[++i]));
    } else if (a === "--agent" && argv[i + 1]) {
      extraAcpArgs.push("--agent", argv[++i]);
    } else if (a === "--add-dir" && argv[i + 1]) {
      extraAcpArgs.push("--add-dir", resolve(argv[++i]));
    } else if (
      command === "search" ||
      command === "insights" ||
      command === "schedule" ||
      command === "kanban" ||
      command === "plugin"
    ) {
      subArgs.push(a);
    } else if (command === "setup") {
      if (a === "--express") setup.mode = "express";
      else if (a === "--full") setup.mode = "full";
      else if (a === "--quick") setup.mode = "quick";
      else if (a === "--minimal") setup.mode = "minimal";
      else if (a === "--reset") setup.reset = true;
      else if (a === "--non-interactive" || a === "--ci") setup.nonInteractive = true;
      else if (!a.startsWith("-") && !setup.section && isSetupSectionId(a.toLowerCase())) {
        setup.section = a.toLowerCase() as SetupSectionId;
      }
    } else if (command === "remote" || command === "gateway" || command === "daemon") {
      if ((a === "--port" || a === "-p") && argv[i + 1]) {
        const parsed = Number.parseInt(argv[++i], 10);
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) remote.port = parsed;
      } else if (a === "--host" && argv[i + 1]) {
        remote.host = argv[++i];
      } else if (a === "--tunnel" && argv[i + 1]) {
        const tm = argv[++i].toLowerCase();
        if (
          tm === "auto" ||
          tm === "cloudflared-named" ||
          tm === "cloudflared" ||
          tm === "tailscale" ||
          tm === "none"
        ) {
          remote.tunnelMode = tm;
        }
      } else if (a === "--tunnel-name" && argv[i + 1]) {
        remote.tunnelName = argv[++i];
      } else if (a === "--tunnel-url" && argv[i + 1]) {
        remote.tunnelUrl = argv[++i];
      } else if (a === "--tunnel-token" && argv[i + 1]) {
        remote.tunnelToken = argv[++i];
      } else if (a === "--no-tunnel") {
        remote.tunnelMode = "none";
      } else if (a === "--telegram") {
        remote.withTelegram = true;
      } else if (a === "--web") {
        remote.withWeb = true;
      } else if (a === "--no-qr") {
        remote.noQr = true;
      } else if (a === "--daemon-child") {
        remote.daemonChild = true;
      } else if (a === "-d" || a === "--detach" || a === "--bg") {
        remote.detach = true;
      } else if (a === "--set-token" && argv[i + 1]) {
        remote.setToken = argv[++i];
      } else if (a === "--allow-user" && argv[i + 1]) {
        for (const id of argv[++i].split(",")) {
          const t = id.trim();
          if (t) remote.allowUsers.push(t);
        }
      }
    }
  }

  return {
    command,
    cwd,
    theme,
    preset,
    model,
    effort,
    mode,
    remoteControl,
    resumeSessionId,
    worktree,
    extraAcpArgs,
    subArgs,
    setup,
    remote,
  };
}

export function isNonInteractiveSetup(
  opts: ParsedCliArgs["setup"],
  stdinIsTTY: boolean = Boolean(process.stdin.isTTY),
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    opts.nonInteractive ||
    !stdinIsTTY ||
    env.AEOLUS_NONINTERACTIVE === "1" ||
    env.CI === "true"
  );
}

/**
 * Clean plain-text diagnostics and next-step commands for CI, piped shells,
 * or `aeolus setup --non-interactive` (never attempts to launch OpenTUI).
 */
export function formatNonInteractiveSetupReport(report: PreflightReport): {
  text: string;
  exitCode: 0 | 1;
} {
  const lines: string[] = [];
  const nextSteps: string[] = [];

  lines.push("aeolus setup — non-interactive readiness check");
  lines.push("────────────────────────────────────────────────────────────");

  if (report.agyBinary.found) {
    lines.push(
      `  ✓ agy binary      ${report.agyBinary.version ?? "found"} (${report.agyBinary.path})`,
    );
  } else {
    lines.push("  ✖ agy binary      not found on PATH");
    nextSteps.push("Install Antigravity CLI (agy) and verify `which agy`.");
  }

  if (report.authenticated) {
    const g = `Gemini ${formatBucketSummary(report.quota.gemini?.weekly ?? report.quota.gemini?.fiveHour)}`;
    const c = `Claude/GPT ${formatBucketSummary(report.quota.thirdParty?.weekly ?? report.quota.thirdParty?.fiveHour)}`;
    lines.push(`  ✓ First-party auth active (${g} | ${c})`);
  } else {
    lines.push(`  ⚠ First-party auth ${report.quota.error ?? "not verified"}`);
    nextSteps.push("agy acp --login");
  }

  if (report.plugin.installed && report.plugin.enabled) {
    lines.push(
      `  ✓ aeolus-guard installed${report.plugin.version ? ` v${report.plugin.version}` : ""} (soft ${fmtTokens(report.currentTokenGuard.softContextPinTokens)} / hard ${fmtTokens(report.currentTokenGuard.hardContextPinTokens)})`,
    );
  } else {
    lines.push("  ⚠ aeolus-guard not installed or disabled");
    nextSteps.push("aeolus plugin install");
  }

  lines.push(
    `  ● Theme / Eikon   ${report.currentConfig.theme} · ${report.currentConfig.eikonPreset} · autoMorph=${report.currentConfig.autoThemeByModel ? "on" : "off"} · ${report.eikonCatalogCount} .eikon assets`,
  );

  const existingIdentity = report.identityFiles.filter((f) => f.exists);
  const idTokens = existingIdentity.reduce((acc, f) => acc + f.tokens, 0);
  if (existingIdentity.length > 0) {
    lines.push(
      `  ✓ Identity files  ${existingIdentity.map((f) => f.name).join(", ")} (~${idTokens} tok)`,
    );
  } else {
    lines.push("  ○ Identity files  none configured (0 extra cached tokens)");
  }

  const activeHeavyMcps = report.mcpServers.filter((m) => !m.disabled && m.heavyHint);
  if (report.mcpServers.length === 0) {
    lines.push("  ○ MCP servers     none configured");
  } else if (activeHeavyMcps.length > 0) {
    lines.push(
      `  ⚠ MCP hygiene     ${report.mcpServers.length} configured (${activeHeavyMcps.map((m) => m.name).join(", ")} active with high tool budget)`,
    );
    for (const m of activeHeavyMcps) {
      nextSteps.push(`agy mcp disable ${m.name}   # ${m.heavyHint}`);
    }
  } else {
    lines.push(`  ✓ MCP hygiene     ${report.mcpServers.length} configured, no heavy warnings`);
  }

  const detectedForeign = report.foreignAgents.filter((a) => a.exists);
  if (detectedForeign.length > 0) {
    lines.push(
      `  ○ Foreign agents  ${detectedForeign.map((a) => `${a.id} (${a.skillCount} skills, ${a.sessionCount} sessions)`).join(" · ")} [non-secret scan]`,
    );
  }

  lines.push("────────────────────────────────────────────────────────────");
  if (nextSteps.length > 0) {
    lines.push("Suggested next commands:");
    for (const step of nextSteps) {
      lines.push(`  $ ${step}`);
    }
  } else {
    lines.push("All core checks ready. Run `aeolus` in an interactive terminal to launch.");
  }

  const ok = report.agyBinary.found && report.authenticated;
  return {
    text: lines.join("\n") + "\n",
    exitCode: ok ? 0 : 1,
  };
}
