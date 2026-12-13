import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { resolve } from "node:path";
import { App } from "./App.js";
import { getAllThemes } from "./themes/builtins.js";

function parseArgs(argv: string[]) {
  let cwd = process.cwd();
  let theme: string | undefined;
  let preset: "braille" | "d30" | undefined;
  let resumeSessionId: string | undefined;
  const extraAcpArgs: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      const themes = getAllThemes().map((t) => t.id).join(", ");
      console.log(`agy-tui — Antigravity Elemental OpenTUI Cockpit (agy acp + Risomorphism-1911)

Usage: agy-tui [options]

Options:
  --cwd <path>          Working directory for the session (default: current dir)
  --theme <id>          Pin initial theme (${themes})
  --preset <mode>       Eikon render preset: braille | d30 (default: braille)
  --resume, -r <id>     Resume an existing Antigravity session ID
  --sandbox             Launch agy acp with terminal sandbox enabled
  --yolo                Pass --dangerously-skip-permissions to agy acp
  --agent <name>        Start agy acp with a specific custom agent
  --add-dir <path>      Add extra workspace directory (repeatable)
  -h, --help            Show this help
`);
      process.exit(0);
    } else if (a === "--cwd" && argv[i + 1]) {
      cwd = resolve(argv[++i]);
    } else if (a === "--theme" && argv[i + 1]) {
      theme = argv[++i];
    } else if (a === "--preset" && argv[i + 1]) {
      const p = argv[++i];
      if (p === "braille" || p === "d30") preset = p;
    } else if ((a === "--resume" || a === "-r") && argv[i + 1]) {
      resumeSessionId = argv[++i];
    } else if (a === "--sandbox") {
      extraAcpArgs.push("--sandbox");
    } else if (a === "--yolo" || a === "--dangerously-skip-permissions") {
      extraAcpArgs.push("--dangerously-skip-permissions");
    } else if (a === "--agent" && argv[i + 1]) {
      extraAcpArgs.push("--agent", argv[++i]);
    } else if (a === "--add-dir" && argv[i + 1]) {
      extraAcpArgs.push("--add-dir", resolve(argv[++i]));
    }
  }

  return { cwd, theme, preset, resumeSessionId, extraAcpArgs };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    enableMouseMovement: true,
  });

  const cleanup = () => {
    try {
      renderer.destroy();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.once("SIGTERM", cleanup);

  createRoot(renderer).render(
    <App
      cwd={opts.cwd}
      initialTheme={opts.theme}
      initialPreset={opts.preset}
      resumeSessionId={opts.resumeSessionId}
      extraAcpArgs={opts.extraAcpArgs}
    />,
  );
}

main().catch((err) => {
  console.error("Fatal agy-tui error:", err);
  process.exit(1);
});
