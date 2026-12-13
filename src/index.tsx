import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { useState } from "react";
import { App } from "./App.js";
import { runRemoteDaemon } from "./remote/runner.js";
import {
  formatNonInteractiveSetupReport,
  isNonInteractiveSetup,
  parseCliArgs,
  SETUP_SECTIONS,
  type ParsedCliArgs,
} from "./setup/cliArgs.js";
import { needsFirstRunSetup } from "./setup/configBackup.js";
import { runSetupPreflight } from "./setup/preflight.js";
import { SetupWizard } from "./setup/SetupWizard.js";
import { createWorktree } from "./store/worktree.js";
import { getAllThemes } from "./themes/builtins.js";

function printHelp() {
  const themes = getAllThemes()
    .map((t) => t.id)
    .join(", ");
  const sections = SETUP_SECTIONS.join(" | ");
  console.log(`agy-tui — Antigravity Elemental OpenTUI Cockpit (agy acp + Risomorphism-1911)

Usage:
  agy-tui [options]
  agy-tui setup [section] [setup-options]
  agy-tui daemon [install|start|stop|restart|status|logs|uninstall]
  agy-tui remote [install|status|stop|logs] [--telegram] [--tunnel auto|cloudflared|tailscale|none] [-d]
  agy-tui gateway [install|status|stop|logs] [--web] [--set-token <token>] [--allow-user <tg_id>]

Options:
  --cwd <path>          Working directory for the session (default: current dir)
  --theme <id>          Pin initial theme (${themes})
  --preset <mode>       Eikon render preset: braille | d30 (default: braille)
  --resume, -r <id>     Resume an existing Antigravity session ID
  -w, --worktree [name] Launch inside an isolated git worktree branch (agy/<name>)
  --sandbox             Launch agy acp with terminal sandbox enabled
  --yolo                Pass --dangerously-skip-permissions to agy acp
  --agent <name>        Start agy acp with a specific custom agent
  --add-dir <path>      Add extra workspace directory (repeatable)
  -h, --help            Show this help

Setup Subcommand:
  agy-tui setup [${sections}]
  --express             Fast ~10s setup (auth, token-guard, elemental theme)
  --full                Full 6-section guided onboarding
  --quick               Configure missing/uncalibrated fields only
  --minimal             Write clean defaults (blank slate)
  --reset               Reset defaults after creating a timestamped backup
  --non-interactive     Print plain-text readiness report & exit (auto in non-TTY/CI)

Mobile & Remote Control (Cellular 5G/LTE + Background Daemon):
  agy-tui daemon install      Install & start macOS launchd background hub (PWA + Cellular HTTPS + Telegram)
  agy-tui daemon status|logs|restart|stop|uninstall
  agy-tui remote              Run iPhone Mobile Web Companion PWA + cellular HTTPS tunnel + QR code
  agy-tui remote --telegram   Run Mobile Web PWA + Telegram Gateway together on one agy acp session
  agy-tui gateway             Run Telegram Bot Gateway (non-blocking polling, inline Approve/Deny)
  --tunnel <mode>             Cellular HTTPS tunnel: auto (default) | cloudflared | tailscale | none
  -d, --detach                Detach and run in the background immediately
  --port, -p <port>           Local port for Mobile Web PWA (default: 8787)
  --host <ip>                 Bind address (default: 127.0.0.1 when tunneled, 0.0.0.0 with --no-tunnel)
  --set-token <token>         Save @BotFather Telegram bot token locally (0600)
  --allow-user <ids>          Add numeric Telegram user ID(s) to allowlist (comma-separated)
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
      resumeSessionId={opts.resumeSessionId}
      extraAcpArgs={opts.extraAcpArgs}
      onQuit={() => onExit(0)}
    />
  );
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.command === "help") {
    printHelp();
    process.exit(0);
  }

  if (opts.worktree) {
    const wtName = typeof opts.worktree === "string" ? opts.worktree : undefined;
    const created = createWorktree(opts.cwd, wtName);
    if (!created.ok || !created.path) {
      console.error(`Failed to create worktree: ${created.error ?? "unknown error"}`);
      process.exit(1);
    }
    opts.cwd = created.path;
  }

  if (opts.command === "remote" || opts.command === "gateway" || opts.command === "daemon") {
    await runRemoteDaemon(opts);
    return;
  }

  const explicitSetupCommand = opts.command === "setup";
  const autoFirstRun = opts.command === "run" && needsFirstRunSetup();

  // Clean non-interactive mode for `agy-tui setup --non-interactive` or piped/CI shells
  if (explicitSetupCommand && isNonInteractiveSetup(opts.setup)) {
    const report = await runSetupPreflight({ cwd: opts.cwd });
    const formatted = formatNonInteractiveSetupReport(report);
    process.stdout.write(formatted.text);
    process.exit(formatted.exitCode);
  }

  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    enableMouseMovement: true,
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
  console.error("Fatal agy-tui error:", err);
  process.exit(1);
});
