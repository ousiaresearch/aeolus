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
  | "logs"
  | "mic";

export const REMOTE_DAEMON_ACTIONS: readonly RemoteDaemonAction[] = [
  "install",
  "uninstall",
  "start",
  "stop",
  "restart",
  "status",
  "logs",
  "mic",
];

export const AGY_PASSTHROUGH_SUBCOMMANDS = [
  "acp",
  "agent",
  "agents",
  "changelog",
  "conversations",
  "install",
  "login",
  "logout",
  "mcp",
  "mic-serve",
  "models",
  "plugins",
  "remote-control",
  "update",
  "usage",
] as const;

export const AGY_PASSTHROUGH_FLAGS = new Set<string>([
  "-p",
  "--print",
  "--prompt",
  "--output-format",
  "--input-format",
  "--json-schema",
  "--print-timeout",
  "--disable-slash-commands",
  "-c",
  "--continue",
  "-i",
  "--prompt-interactive",
  "--remote-agent",
  "--project",
  "--new-project",
  "--settings",
]);

const AGY_VALUE_FLAGS = new Set<string>([
  "--add-dir",
  "--agent",
  "--conversation",
  "--effort",
  "-i",
  "--prompt-interactive",
  "--input-format",
  "--json-schema",
  "--log-file",
  "--mode",
  "--model",
  "--output-format",
  "--print-timeout",
  "--project",
  "-r",
  "--resume",
  "--settings",
]);

const AEOLUS_RUN_VALUE_FLAGS = new Set<string>([
  "--profile",
  "--cwd",
  "--theme",
  "--preset",
  "--model",
  "--effort",
  "--mode",
  "--resume",
  "-r",
  "--conversation",
  "--ide-mcp-port",
  "--log-file",
  "--agent",
  "--add-dir",
]);

const AEOLUS_ONLY_VALUE_FLAGS = new Set<string>([
  "--profile",
  "--cwd",
  "--theme",
  "--preset",
  "--ide-mcp-port",
]);

const AEOLUS_ONLY_BOOL_FLAGS = new Set<string>([
  "--process-per-session",
  "--inline",
]);

const AEOLUS_NATIVE_PLUGIN_TARGETS = new Set<string>(["aeolus-guard", "bundled"]);

export interface ParseCliArgsOptions {
  stdinIsTTY?: boolean;
}

export interface ParsedCliArgs {
  command:
    | "run"
    | "init"
    | "setup"
    | "onboard"
    | "embody"
    | "presence"
    | "spawn"
    | "fleet"
    | "watch"
    | "tools"
    | "voice"
    | "pack"
    | "doctor"
    | "memory"
    | "briefing"
    | "remind"
    | "connect"
    | "project"
    | "recall"
    | "mission"
    | "journal"
    | "people"
    | "flow"
    | "quota"
    | "skill"
    | "backup"
    | "sandbox"
    | "mcp-tools"
    | "remote"
    | "gateway"
    | "daemon"
    | "search"
    | "insights"
    | "schedule"
    | "kanban"
    | "pairing"
    | "webhook"
    | "plugin"
    | "completion"
    | "upgrade"
    | "passthrough"
    | "version"
    | "help";
  cwd: string;
  profile?: string;
  theme?: string;
  preset?: "braille" | "d30";
  model?: string;
  effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  mode?: "default" | "accept-edits" | "auto" | "plan";
  remoteControl?: boolean;
  inline?: boolean;
  resumeSessionId?: string;
  worktree?: string | true;
  extraAcpArgs: string[];
  passthroughArgs: string[];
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
    withDiscord: boolean;
    withWeb: boolean;
    noQr: boolean;
    daemonChild: boolean;
    detach: boolean;
    setToken?: string;
    setDiscordToken?: string;
    allowUsers: string[];
    allowDiscordUsers: string[];
    allowDiscordGuilds: string[];
  };
}

export function isSetupSectionId(value: string): value is SetupSectionId {
  return (SETUP_SECTIONS as readonly string[]).includes(value);
}

function flagNameOf(arg: string): string {
  const eq = arg.indexOf("=");
  return eq >= 0 ? arg.slice(0, eq) : arg;
}

function flagInlineValue(arg: string): string | undefined {
  const eq = arg.indexOf("=");
  return eq >= 0 ? arg.slice(eq + 1) : undefined;
}

function isAgyPassthroughSubcommand(cmd: string): boolean {
  return (AGY_PASSTHROUGH_SUBCOMMANDS as readonly string[]).includes(cmd);
}

function shouldPassthroughPluginSubcommand(rest: string[]): boolean {
  if (rest.length === 0) return false;
  const sub = rest[0]!.toLowerCase();
  if (sub === "path") return false;
  if (sub === "install" || sub === "validate") {
    const target = rest[1];
    if (!target) return false;
    if (target.startsWith("-")) {
      // e.g. `aeolus plugin install --help` or `aeolus plugin validate --json` -> passthrough to agy
      return true;
    }
    return !AEOLUS_NATIVE_PLUGIN_TARGETS.has(target.toLowerCase());
  }
  // list, import, uninstall, enable, disable, link, help, --help, etc. -> passthrough to agy
  return true;
}

function sanitizeArgsForAgyPassthrough(args: string[]): {
  forwarded: string[];
  cwd?: string;
  profile?: string;
} {
  const forwarded: string[] = [];
  let cwd: string | undefined;
  let profile: string | undefined;
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (afterDoubleDash) {
      forwarded.push(a);
      continue;
    }
    if (a === "--") {
      afterDoubleDash = true;
      forwarded.push(a);
      continue;
    }

    const name = flagNameOf(a);
    const inlineVal = flagInlineValue(a);

    if (name === "--profile") {
      const val = inlineVal ?? args[i + 1];
      if (val && inlineVal === undefined) i++;
      if (val) profile = val;
      continue;
    }
    if (name === "--cwd") {
      const val = inlineVal ?? args[i + 1];
      if (val && inlineVal === undefined) i++;
      if (val) cwd = resolve(val);
      continue;
    }
    if (AEOLUS_ONLY_VALUE_FLAGS.has(name)) {
      if (inlineVal === undefined && args[i + 1] !== undefined) i++;
      continue;
    }
    if (AEOLUS_ONLY_BOOL_FLAGS.has(name)) {
      continue;
    }
    if (name === "--yolo") {
      forwarded.push("--dangerously-skip-permissions");
      continue;
    }
    if (name === "--no-default-customizations") {
      forwarded.push("--include-default-customizations=false");
      continue;
    }
    if (name === "-w" || name === "--worktree") {
      // Strip Aeolus-only worktree flag; leave following tokens intact unless inline
      continue;
    }

    forwarded.push(a);
    if (inlineVal === undefined && AGY_VALUE_FLAGS.has(name) && args[i + 1] !== undefined) {
      forwarded.push(args[++i]!);
    }
  }

  return { forwarded, cwd, profile };
}

function detectRunModePassthrough(args: string[]): {
  shouldPassthrough: boolean;
  hasExplicitPrintOrInteractive: boolean;
  hasHelpOrVersion: "help" | "version" | null;
} {
  let hasPassthroughFlag = false;
  let hasPositionalPrompt = false;
  let hasExplicitPrintOrInteractive = false;
  let hasHelpOrVersion: "help" | "version" | null = null;
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (afterDoubleDash) {
      hasPositionalPrompt = true;
      continue;
    }
    if (a === "--") {
      afterDoubleDash = true;
      continue;
    }
    const name = flagNameOf(a);
    const hasInline = a.includes("=");

    if (name === "-h" || name === "--help") {
      if (!hasHelpOrVersion) hasHelpOrVersion = "help";
      continue;
    }
    if (name === "-v" || name === "--version") {
      if (!hasHelpOrVersion) hasHelpOrVersion = "version";
      continue;
    }
    if (
      name === "-p" ||
      name === "--print" ||
      name === "--prompt" ||
      name === "-i" ||
      name === "--prompt-interactive"
    ) {
      hasPassthroughFlag = true;
      hasExplicitPrintOrInteractive = true;
      if (!hasInline && (name === "-i" || name === "--prompt-interactive") && args[i + 1] !== undefined) {
        i++;
      }
      continue;
    }
    if (AGY_PASSTHROUGH_FLAGS.has(name)) {
      hasPassthroughFlag = true;
      if (!hasInline && AGY_VALUE_FLAGS.has(name) && args[i + 1] !== undefined) {
        i++;
      }
      continue;
    }
    if (AEOLUS_RUN_VALUE_FLAGS.has(name)) {
      if (!hasInline && args[i + 1] !== undefined) {
        i++;
      }
      continue;
    }
    if (name === "-w" || name === "--worktree") {
      if (!hasInline && args[i + 1] && !args[i + 1]!.startsWith("-")) {
        i++;
      }
      continue;
    }
    if (a.startsWith("-")) {
      continue;
    }
    // Bare positional token (e.g. `aeolus "fix tests"`): treat as stock agy prompt
    hasPositionalPrompt = true;
  }

  return {
    shouldPassthrough: hasPassthroughFlag || hasPositionalPrompt,
    hasExplicitPrintOrInteractive,
    hasHelpOrVersion,
  };
}

export function parseCliArgs(
  argv: string[],
  baseCwd = process.cwd(),
  options?: ParseCliArgsOptions,
): ParsedCliArgs {
  const stdinIsTTY = options?.stdinIsTTY ?? true;
  let command: ParsedCliArgs["command"] = "run";
  let cwd = baseCwd;
  let profile: string | undefined;
  let theme: string | undefined;
  let preset: "braille" | "d30" | undefined;
  let model: string | undefined;
  let effort: ParsedCliArgs["effort"];
  let mode: ParsedCliArgs["mode"];
  let remoteControl: boolean | undefined;
  let inline: boolean | undefined;
  let resumeSessionId: string | undefined;
  let worktree: string | true | undefined;
  const extraAcpArgs: string[] = [];
  let passthroughArgs: string[] = [];
  const subArgs: string[] = [];
  const setup: ParsedCliArgs["setup"] = {
    reset: false,
    nonInteractive: false,
  };
  const remote: ParsedCliArgs["remote"] = {
    action: "run",
    withTelegram: false,
    withDiscord: false,
    withWeb: false,
    noQr: false,
    daemonChild: false,
    detach: false,
    allowUsers: [],
    allowDiscordUsers: [],
    allowDiscordGuilds: [],
  };

  const makeResult = (): ParsedCliArgs => ({
    command,
    cwd,
    profile,
    theme,
    preset,
    model,
    effort,
    mode,
    remoteControl,
    inline,
    resumeSessionId,
    worktree,
    extraAcpArgs,
    passthroughArgs,
    subArgs,
    setup,
    remote,
  });

  // Peel leading Aeolus global options (`--profile`, `--cwd`) that may precede any subcommand
  // e.g. `aeolus --profile work usage` or `aeolus --profile=work daemon status`
  let leadIdx = 0;
  while (leadIdx < argv.length) {
    const token = argv[leadIdx]!;
    const name = flagNameOf(token);
    const inlineVal = flagInlineValue(token);
    if (name === "--profile") {
      if (inlineVal !== undefined) {
        if (inlineVal) profile = inlineVal;
        leadIdx += 1;
        continue;
      }
      if (argv[leadIdx + 1]) {
        profile = argv[leadIdx + 1];
        leadIdx += 2;
        continue;
      }
    } else if (name === "--cwd") {
      if (inlineVal !== undefined) {
        if (inlineVal) cwd = resolve(inlineVal);
        leadIdx += 1;
        continue;
      }
      if (argv[leadIdx + 1]) {
        cwd = resolve(argv[leadIdx + 1]!);
        leadIdx += 2;
        continue;
      }
    }
    break;
  }

  const effectiveArgv = argv.slice(leadIdx);
  const first = effectiveArgv[0];

  // Stock `agy` subcommand passthrough — checked BEFORE `-h`/`--help` so `aeolus mcp --help` forwards to `agy`
  if (first && isAgyPassthroughSubcommand(first)) {
    command = "passthrough";
    passthroughArgs = effectiveArgv.slice();
    return makeResult();
  }
  if (first === "help") {
    const target = effectiveArgv[1];
    if (target && (isAgyPassthroughSubcommand(target) || target === "plugin")) {
      command = "passthrough";
      passthroughArgs = effectiveArgv.slice();
      return makeResult();
    }
    command = "help";
    return makeResult();
  }
  if (first === "plugin" && shouldPassthroughPluginSubcommand(effectiveArgv.slice(1))) {
    command = "passthrough";
    passthroughArgs = effectiveArgv.slice();
    return makeResult();
  }

  let startIdx = 0;
  if (first === "setup") {
    command = "setup";
    startIdx = 1;
    if (effectiveArgv[1] && !effectiveArgv[1].startsWith("-") && isSetupSectionId(effectiveArgv[1].toLowerCase())) {
      setup.section = effectiveArgv[1].toLowerCase() as SetupSectionId;
      startIdx = 2;
    }
  } else if (first === "remote") {
    command = "remote";
    remote.withWeb = true;
    startIdx = 1;
    if (
      effectiveArgv[1] &&
      !effectiveArgv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(effectiveArgv[1].toLowerCase())
    ) {
      remote.action = effectiveArgv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (first === "gateway" || first === "telegram") {
    command = "gateway";
    remote.withTelegram = true;
    startIdx = 1;
    if (
      effectiveArgv[1] &&
      !effectiveArgv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(effectiveArgv[1].toLowerCase())
    ) {
      remote.action = effectiveArgv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (first === "discord") {
    command = "gateway";
    remote.withDiscord = true;
    startIdx = 1;
    if (
      effectiveArgv[1] &&
      !effectiveArgv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(effectiveArgv[1].toLowerCase())
    ) {
      remote.action = effectiveArgv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (first === "daemon") {
    command = "daemon";
    remote.withWeb = true;
    remote.withTelegram = true;
    remote.action = "status";
    startIdx = 1;
    if (
      effectiveArgv[1] &&
      !effectiveArgv[1].startsWith("-") &&
      (REMOTE_DAEMON_ACTIONS as readonly string[]).includes(effectiveArgv[1].toLowerCase())
    ) {
      remote.action = effectiveArgv[1].toLowerCase() as RemoteDaemonAction;
      startIdx = 2;
    }
  } else if (
    first === "init" ||
    first === "onboard" ||
    first === "embody" ||
    first === "presence" ||
    first === "spawn" ||
    first === "fleet" ||
    first === "watch" ||
    first === "tools" ||
    first === "voice" ||
    first === "pack" ||
    first === "doctor" ||
    first === "memory" ||
    first === "briefing" ||
    first === "remind" ||
    first === "connect" ||
    first === "project" ||
    first === "recall" ||
    first === "mission" ||
    first === "journal" ||
    first === "people" ||
    first === "flow" ||
    first === "quota" ||
    first === "skill" ||
    first === "backup" ||
    first === "sandbox" ||
    first === "mcp-tools" ||
    first === "search" ||
    first === "insights" ||
    first === "schedule" ||
    first === "kanban" ||
    first === "pairing" ||
    first === "webhook" ||
    first === "plugin" ||
    first === "completion" ||
    first === "upgrade"
  ) {
    command = first;
    startIdx = 1;
  }

  // Top-level `run` mode: check for stock `agy` passthrough flags, positional prompt, or piped stdin
  if (command === "run") {
    const runProbe = detectRunModePassthrough(effectiveArgv);
    if (!runProbe.shouldPassthrough && runProbe.hasHelpOrVersion) {
      command = runProbe.hasHelpOrVersion;
      return makeResult();
    }
    if (runProbe.shouldPassthrough || !stdinIsTTY) {
      const sanitized = sanitizeArgsForAgyPassthrough(effectiveArgv);
      if (sanitized.cwd) cwd = sanitized.cwd;
      if (sanitized.profile) profile = sanitized.profile;
      const forwarded = sanitized.forwarded;
      // When piped stdin invokes `aeolus` without `-p`/`--print`/`--prompt`, enter agy print mode automatically
      if (!stdinIsTTY && !runProbe.hasExplicitPrintOrInteractive && !runProbe.shouldPassthrough) {
        forwarded.unshift("-p");
      }
      command = "passthrough";
      passthroughArgs = forwarded;
      return makeResult();
    }
  }

  for (let i = startIdx; i < effectiveArgv.length; i++) {
    const a = effectiveArgv[i]!;
    const name = flagNameOf(a);
    const inlineVal = flagInlineValue(a);
    if (a === "-h" || a === "--help") {
      command = "help";
      return makeResult();
    } else if (a === "-v" || a === "--version") {
      command = "version";
      return makeResult();
    } else if (name === "--profile" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      profile = inlineVal ?? effectiveArgv[++i];
    } else if (name === "--cwd" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      cwd = resolve((inlineVal ?? effectiveArgv[++i])!);
    } else if (a === "-w" || a === "--worktree") {
      if (effectiveArgv[i + 1] && !effectiveArgv[i + 1]!.startsWith("-")) {
        worktree = effectiveArgv[++i];
      } else {
        worktree = true;
      }
    } else if (name === "--theme" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      theme = inlineVal ?? effectiveArgv[++i];
    } else if (name === "--preset" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      const p = inlineVal ?? effectiveArgv[++i];
      if (p === "braille" || p === "d30") preset = p;
    } else if (name === "--model" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      model = inlineVal ?? effectiveArgv[++i];
    } else if (name === "--effort" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      const e = (inlineVal ?? effectiveArgv[++i])!.toLowerCase();
      if (e === "none" || e === "low" || e === "medium" || e === "high" || e === "xhigh" || e === "max") {
        effort = e;
      }
    } else if (name === "--mode" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      const m = (inlineVal ?? effectiveArgv[++i])!.toLowerCase();
      if (m === "default" || m === "accept-edits" || m === "auto" || m === "plan") {
        mode = m;
      }
    } else if (a === "--remote-control") {
      remoteControl = true;
    } else if (a === "--inline") {
      inline = true;
    } else if (
      (name === "--resume" || name === "-r" || name === "--conversation") &&
      (inlineVal !== undefined || effectiveArgv[i + 1])
    ) {
      resumeSessionId = inlineVal ?? effectiveArgv[++i];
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
    } else if (name === "--ide-mcp-port" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      const p = Number.parseInt((inlineVal ?? effectiveArgv[++i])!, 10);
      if (Number.isFinite(p) && p > 0 && p <= 65535) {
        extraAcpArgs.push("--ide-mcp-port", String(p));
      }
    } else if (name === "--log-file" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      extraAcpArgs.push("--log-file", resolve((inlineVal ?? effectiveArgv[++i])!));
    } else if (name === "--agent" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      extraAcpArgs.push("--agent", (inlineVal ?? effectiveArgv[++i])!);
    } else if (name === "--add-dir" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
      extraAcpArgs.push("--add-dir", resolve((inlineVal ?? effectiveArgv[++i])!));
    } else if (
      command === "init" ||
      command === "onboard" ||
      command === "embody" ||
      command === "presence" ||
      command === "spawn" ||
      command === "fleet" ||
      command === "watch" ||
      command === "tools" ||
      command === "voice" ||
      command === "pack" ||
      command === "doctor" ||
      command === "memory" ||
      command === "briefing" ||
      command === "remind" ||
      command === "connect" ||
      command === "project" ||
      command === "recall" ||
      command === "mission" ||
      command === "journal" ||
      command === "people" ||
      command === "flow" ||
      command === "quota" ||
      command === "skill" ||
      command === "backup" ||
      command === "sandbox" ||
      command === "mcp-tools" ||
      command === "search" ||
      command === "insights" ||
      command === "schedule" ||
      command === "kanban" ||
      command === "pairing" ||
      command === "webhook" ||
      command === "plugin" ||
      command === "completion" ||
      command === "upgrade"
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
      if ((name === "--port" || name === "-p") && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        const parsed = Number.parseInt((inlineVal ?? effectiveArgv[++i])!, 10);
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) remote.port = parsed;
      } else if (name === "--host" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.host = inlineVal ?? effectiveArgv[++i];
      } else if (name === "--tunnel" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        const tm = (inlineVal ?? effectiveArgv[++i])!.toLowerCase();
        if (
          tm === "auto" ||
          tm === "cloudflared-named" ||
          tm === "cloudflared" ||
          tm === "tailscale" ||
          tm === "none"
        ) {
          remote.tunnelMode = tm;
        }
      } else if (name === "--tunnel-name" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.tunnelName = inlineVal ?? effectiveArgv[++i];
      } else if (name === "--tunnel-url" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.tunnelUrl = inlineVal ?? effectiveArgv[++i];
      } else if (name === "--tunnel-token" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.tunnelToken = inlineVal ?? effectiveArgv[++i];
      } else if (a === "--no-tunnel") {
        remote.tunnelMode = "none";
      } else if (a === "--telegram") {
        remote.withTelegram = true;
      } else if (a === "--discord") {
        remote.withDiscord = true;
      } else if (a === "--web") {
        remote.withWeb = true;
      } else if (a === "--no-qr") {
        remote.noQr = true;
      } else if (a === "--daemon-child") {
        remote.daemonChild = true;
      } else if (a === "-d" || a === "--detach" || a === "--bg") {
        remote.detach = true;
      } else if (name === "--set-token" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.setToken = inlineVal ?? effectiveArgv[++i];
      } else if (name === "--set-discord-token" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        remote.setDiscordToken = inlineVal ?? effectiveArgv[++i];
      } else if (name === "--allow-user" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        for (const id of (inlineVal ?? effectiveArgv[++i])!.split(",")) {
          const t = id.trim();
          if (t) remote.allowUsers.push(t);
        }
      } else if (name === "--allow-discord-user" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        for (const id of (inlineVal ?? effectiveArgv[++i])!.split(",")) {
          const t = id.trim();
          if (t) remote.allowDiscordUsers.push(t);
        }
      } else if (name === "--allow-discord-guild" && (inlineVal !== undefined || effectiveArgv[i + 1])) {
        for (const id of (inlineVal ?? effectiveArgv[++i])!.split(",")) {
          const t = id.trim();
          if (t) remote.allowDiscordGuilds.push(t);
        }
      }
    }
  }

  return makeResult();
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
