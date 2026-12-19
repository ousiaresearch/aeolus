import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AcpAvailableCommand } from "../acp/types.js";
import { AEOLUS_DIR, type DiscoveredItem } from "./discovery.js";

export type SlashCommandSource = "cockpit" | "agy" | "skill";
export type SlashBusyPolicy = "dispatch" | "reject" | "interrupt_then_dispatch";

export interface SlashCommandEntry {
  cmd: string;
  usage?: string;
  desc: string;
  source: SlashCommandSource;
  /** Behavior when invoked while AGY is mid-turn (thinking/working/tool_use). */
  busyPolicy?: SlashBusyPolicy;
  /** When true, pressing Tab inserts a trailing space ready for an argument. */
  insertSpace?: boolean;
  /** When true, pressing Enter on the bare command inserts a space instead of firing an error. */
  requiresArg?: boolean;
}

export const BUNDLES_CONFIG_PATH = join(AEOLUS_DIR, "bundles.json");

export interface SkillBundleMap {
  [bundleName: string]: string[];
}

/**
 * Retired or cross-harness alias hints (inspired by Hermes `RETIRED_COMMANDS`).
 */
export const RETIRED_COMMANDS: Record<string, string> = {
  "/reset": "Use `/new` (fresh session) or `/clear` (clear transcript).",
  "/status": "Use `/doctor` for a full diagnostic audit or `/context` for token/quota status.",
  "/telegram": "Use `/remote` to manage Telegram Gateway & iPhone PWA, or run `aeolus gateway`.",
  "/stop": "Press `Esc` (or `Ctrl+C` with nothing selected) to cancel the active turn, or `/pause` for ESTOP.",
};

export function getRetiredCommandHint(cmd: string): string | null {
  return RETIRED_COMMANDS[cmd.trim().toLowerCase()] ?? null;
}

export function loadSkillBundles(bundlesPath = BUNDLES_CONFIG_PATH): SkillBundleMap {
  if (!existsSync(bundlesPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(bundlesPath, "utf8")) as Record<string, unknown>;
    const out: SkillBundleMap = {};
    for (const [name, steps] of Object.entries(parsed)) {
      if (Array.isArray(steps)) {
        const clean = steps.map((s) => String(s).trim()).filter(Boolean);
        if (clean.length > 0) out[name.toLowerCase()] = clean;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export const COCKPIT_SLASH_COMMANDS: SlashCommandEntry[] = [
  {
    cmd: "/model",
    usage: "[name]",
    desc: "Open model picker or switch active model",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/mode",
    usage: "[mode]",
    desc: "Switch execution mode (default | accept-edits | auto | plan)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/effort",
    usage: "[level]",
    desc: "Set reasoning effort (none | low | medium | high | xhigh | max)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/pivot",
    usage: "[model]",
    desc: "Pivot across Gemini & Claude/GPT first-party quota pools",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/pin",
    usage: "<softK> [hardK]",
    desc: "Update aeolus-guard soft/hard context pin thresholds (e.g. /pin 160 240)",
    source: "cockpit",
    insertSpace: true,
    requiresArg: true,
  },
  {
    cmd: "/logs",
    desc: "Open ACP & stderr Diagnostics Drawer (Alt+L)",
    source: "cockpit",
  },
  {
    cmd: "/mcp",
    usage: "[catalog|list|install <id>|add <name> ...|enable|disable|rm <id>|doctor]",
    desc: "Manage vault-proxied MCP servers: catalog, list, install, add, enable, disable, rm, doctor",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/spawn",
    usage: "<profile> [specialist]",
    desc: "Spawn an isolated specialist Aeolus fleet profile",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/dream",
    usage: "[run|status|undo]",
    desc: "Run or inspect Dream Memory consolidation",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/setup",
    usage: "[section|--quick|--express]",
    desc: "Open interactive setup wizard (auth | plugin | theme | model | identity | mcp | import)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/theme",
    usage: "[id]",
    desc: "Switch or list elemental themes (e.g. /theme carbon-6)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/eikon",
    usage: "[id|auto]",
    desc: "Open Eikon Studio or pin an .eikon (e.g. /eikon neon-10)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/preset",
    usage: "[braille|d30]",
    desc: "Switch Risomorphism Eikon preset: braille ↔ d30",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/morph",
    desc: "Toggle auto-morphing theme & Eikon per active Gemini model",
    source: "cockpit",
  },
  {
    cmd: "/new",
    desc: "Start a fresh ACP session",
    source: "cockpit",
  },
  {
    cmd: "/clear",
    desc: "Clear transcript and start fresh",
    source: "cockpit",
  },
  {
    cmd: "/fork",
    desc: "Fork the current conversation into a new session",
    source: "cockpit",
  },
  {
    cmd: "/sessions",
    desc: "Open the live Sessions tab to resume or fork",
    source: "cockpit",
  },
  {
    cmd: "/context",
    desc: "Open the Context & Token Breakdown Visualizer",
    source: "cockpit",
  },
  {
    cmd: "/thought",
    desc: "Toggle the Thought Cloud overlay",
    source: "cockpit",
  },
  {
    cmd: "/sidebar",
    desc: "Toggle the right Eikon Stage rail",
    source: "cockpit",
  },
  {
    cmd: "/sound",
    desc: "Toggle macOS turn-complete sound chimes",
    source: "cockpit",
  },
  {
    cmd: "/copy",
    usage: "[last|code|all|raw]",
    desc: "Copy last response, fenced code block, or transcript to clipboard (pbcopy + OSC 52)",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/mouse",
    desc: "Toggle TUI mouse capture ON/off (turn off for native OS terminal drag-select)",
    source: "cockpit",
  },
  {
    cmd: "/remote",
    desc: "Open Mobile & Remote Control Hub (Telegram Gateway, iPhone PWA & native agy remote-control)",
    source: "cockpit",
  },
  {
    cmd: "/pause",
    usage: "[on|off]",
    desc: "Toggle global ESTOP across TUI, Telegram & Mobile PWA (halts prompts & tool approvals)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/doctor",
    desc: "Audit CLI, quota pools, plugin hook SHA-256 drift, MCP security & configs",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/remember",
    usage: "<fact>",
    desc: "Append a durable secret-redacted fact to ~/.gemini/aeolus/MEMORY.md",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
    requiresArg: true,
  },
  {
    cmd: "/soul",
    usage: "[show|edit]",
    desc: "Inspect ~/.gemini/aeolus/SOUL.md identity & cached token budget",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/onboard",
    usage: "[list|<type>|status|approve|view|skip]",
    desc: "Start, review, or activate First-Breath conversational identity onboarding",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/presence",
    usage: "[status|on|off|dream on|off|now|quiet <HH:MM-HH:MM|off>|tz <IANA>|interval <m>|cap <n>|mode <companion|ops>]",
    desc: "Configure proactive companion/ops check-ins, dream consolidation & quiet hours",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/briefing",
    usage: "[--voice|--days N|schedule <HH:MM> [--voice] [--weekdays] [--evening]|status|off]",
    desc: "Instant zero-token daily briefing + recurring morning/evening voice ritual",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/remind",
    usage: "[in 30m <text>|tomorrow at 9am <text>|every weekday at 9am <text>|list|snooze <id>|cancel <id>]",
    desc: "Set or manage zero-token natural-language reminders with optional voice delivery",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/connect",
    usage: "[list|<app>|search <app> [query]|disconnect <app|id>]",
    desc: "Connect 250+ OAuth apps (Gmail, Notion, Calendar, Slack, Spotify…) via Composio",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/project",
    usage: "[list|add <name> [path]|<name>|rm <name>]",
    desc: "Bookmark and switch between repos/game workspaces with git status & per-project memory",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/recall",
    usage: "[<query>|save <note>|add <file|url>|sync|list|forget <id>|auto on|off]",
    desc: "Zero-key local FTS5 Deep Recall knowledge vault & automatic memory retrieval",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/mission",
    usage: "[list|start <goal> [--steps N] [--every Nm]|status <id>|pause|resume|reply <id> <msg>|cancel <id>]",
    desc: "Manage disk-checkpointed autonomous background missions on first-party agy quota",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/journal",
    usage: "[<entry>|today|week|streaks|habit add|done|rm <name>|voice on|off]",
    desc: "Companion journal, voice-to-vault reflections & daily/weekday habit streaks",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/people",
    usage: "[list|add <Name> [--rel <role>]|note <Name> <text>|promise|waiting <Name> <text>|done <id>]",
    desc: "People & commitments continuity graph linked into Deep Recall and Daily Briefing",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/flow",
    usage: "[list|add <name> on <trigger> -> <action>|toggle <id>|history|rm <id>]",
    desc: "Zero-token event-driven automation flows (watch/webhook/mission -> actions)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/quota",
    usage: "[status|floor <pct>|reserve <pool> <pct> <HH:MM>-<HH:MM> <tz> date=<YYYY-MM-DD>|preview|release|cancel|budget <pool> <pct|off>|on|off]",
    desc: "Smart first-party agy quota floor, timed session reserve, weekly background cap & dry-run preview",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/work",
    usage: "[status|inspect <id>|pause <id>|cancel <id>|release <pool>|dismiss <id> [gen]]",
    desc: "Owner-scoped Work view from the run ledger (running, waiting for quota, needs you, upcoming, done)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/skill",
    usage: "[list|catalog [--all]|pack [list|install|rm] <pack>|recipes|install <id|url|git:owner/repo[@ref]> [--scope workspace] [--force]|rm <name>]",
    desc: "Security-audited Tier 2 optional skill packs & skill installer (SG-01..12 fail-closed)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/world",
    usage: "[list|use <id>|location <lat>,<lon> [label]|location clear|labels on|off|install <dir|git:owner/repo[@ref]> [--allow-script]|rm <id>]",
    desc: "Switch Living Worlds, sky location, labels & drop-in packs",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/hub",
    desc: "Open Live TUI Mission Control overlay (Missions, Recall, Journal, Flows, Quota, Projects) [Alt+H]",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: false,
  },
  {
    cmd: "/memory",
    usage: "[show|dream|audit|threads|undo|remember <fact>]",
    desc: "Inspect MEMORY.md, run dream consolidation, audit auto-writes, or undo last dream",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/chemistry",
    usage: "[show|boundary <rule>|taste <pref>|rhythm <habit>|add <note>|clear-dream]",
    desc: "Inspect or update CHEMISTRY.md (working rhythms, sparring taste & explicit boundaries)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/gaze",
    usage: "[status|now|on|off|interval <min>|reset]",
    desc: "Ambient Workbench Gaze — zero-token delta watch over registered /projects, /watch & host health",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/sparks",
    usage: "[list|add <title> :: <note>|open <id>|dismiss <id>|proofs on|off]",
    desc: "Inspect or manage autonomous Dream Sparks (SPARKS.md + sandboxed interactive proofs)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/pack",
    usage: "[list|inspect <id|path|url>|install <id|path|url>|apply <id>|export [file] [--include-soul]|rm <id>]",
    desc: "Browse, inspect, install, apply & export Shareable Specialist Packs",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/fleet",
    usage: "[status|ask <name> <prompt>|council [--with a,b] <question>|relays|spawn <type> [name]|pause <name>|unpause <name>]",
    desc: "View, delegate between, convene specialist councils, spawn, or pause your Aeolus fleet",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/watch",
    usage: "[list|add <name> <url|cmd> [--urgent] [--every <m>]|run [name]|urgent <name> on|off|toggle <name>|rm <name>]",
    desc: "Manage zero-token HTTP/command watch probes (wakes agent only on failure/change)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/tools",
    usage: "[list|set <alias|KEY> <value>|unset <alias|KEY>|test [connector]|keys]",
    desc: "Manage optional BYO tooling API keys & run live connector health tests (0o600 vault)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/voice",
    usage: "[status|mirror|always|checkins|off|provider <name>|voice <id>|speed <n>|text on|off|test]",
    desc: "Configure Voice Presence (voice-note replies via ElevenLabs/OpenAI/edge-tts/local)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/handoff",
    usage: "[note]",
    desc: "Write a secret-redacted .agy/handoffs/ checkpoint for seamless continuation",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/distill",
    desc: "Extract durable facts from recent turns into MEMORY.md (headless Gemini Hydrogen)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/btw",
    usage: "<question>",
    desc: "Ephemeral side-question via prefix-sharing ACP fork (never pollutes history)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
    requiresArg: true,
  },
  {
    cmd: "/init",
    desc: "Generate or tighten a cache-frugal AGENTS.md (<80 lines) for this workspace",
    source: "cockpit",
    busyPolicy: "reject",
  },
  {
    cmd: "/review",
    usage: "[cross|staged|<focus>]",
    desc: "Headless code review over git diff (use `cross` for Gemini ↔ Claude/GPT pool)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/bg",
    usage: "[<cmd>|stop <id>]",
    desc: "Run, list, or stop background shell commands in this workspace",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/steer",
    usage: "<instruction>",
    desc: "Interrupt active turn and immediately steer AGY with a new instruction",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
    requiresArg: true,
  },
  {
    cmd: "/verify",
    usage: "[<cmd>]",
    desc: "Zero-token local test/typecheck verification + update verify-on-stop ledger",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/diff",
    desc: "Open the interactive Session Diff Drawer (split/unified + inline comments)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/artifact",
    usage: "[<name>]",
    desc: "Review session artifacts with line numbers, inline comments & Approve/Revise",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/artifacts",
    usage: "[<name>]",
    desc: "Alias for /artifact (inspect, comment on, and approve session artifacts)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/pr",
    usage: "[list|create|review <num>]",
    desc: "GitHub Pull Request workflows (list open PRs, draft/create, or review)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/ci",
    usage: "[status|fix]",
    desc: "Inspect GitHub PR CI checks or auto-diagnose & fix failing checks",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/lsp",
    usage: "[<file-filter>]",
    desc: "Run real project compiler/LSP diagnostics (tsc, pyright, go vet, cargo check)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/batch",
    usage: "<task1 | task2 ...> | --from-kanban [--max 3]",
    desc: "Fan out parallel isolated git-worktree agy -p workers (view in /agents)",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/memsearch",
    usage: "<query>",
    desc: "Hybrid semantic + BM25 search across MEMORY.md, project memory, handoffs & Aletheia",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/term",
    desc: "Open the embedded interactive PTY terminal drawer inside the cockpit",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/rollback",
    usage: "[list|<index|sha>]",
    desc: "List or restore workspace files to a shadow-git checkpoint",
    source: "cockpit",
    busyPolicy: "reject",
    insertSpace: true,
  },
  {
    cmd: "/rewind",
    usage: "[--new|--files]",
    desc: "Restore last checkpoint + trim local view (--new starts clean ACP context; --files keeps chat)",
    source: "cockpit",
    busyPolicy: "reject",
  },
  {
    cmd: "/undo",
    usage: "[--new|--files]",
    desc: "Alias for /rewind (restore checkpoint + trim view; --new for clean ACP context)",
    source: "cockpit",
    busyPolicy: "reject",
  },
  {
    cmd: "/worktree",
    usage: "[list|create <name>|remove <name>]",
    desc: "Manage isolated git worktrees for parallel safe editing",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/pending",
    usage: "[approve <id>|reject <id>|clear]",
    desc: "Review & approve staged writes to MEMORY.md / SKILL.md",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/guardian",
    usage: "[off|advisory|smart]",
    desc: "Set optional Gemini 4 Hydrogen approval guardian mode",
    source: "cockpit",
    busyPolicy: "dispatch",
    insertSpace: true,
  },
  {
    cmd: "/prompt",
    desc: "Compose current draft in external $EDITOR (Ctrl+G)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/stash",
    usage: "[pop|list|clear]",
    desc: "Stash or restore draft prompt (Ctrl+S)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/focus",
    desc: "Toggle distraction-free focus mode (hide sidebar, header chrome & thought cloud)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/density",
    usage: "[comfortable|compact]",
    desc: "Toggle chat vertical density between comfortable and compact",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/details",
    desc: "Toggle expanded tool-call & diff details across chat messages",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/goal",
    usage: "<objective> [--freeze f1,f2] [--verify cmd] [--wait-pid pid] [--max n] | status|verify|stop",
    desc: "Standing autonomous goal contract with SHA-256 anti-cheat freeze gates & PID wait barriers",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/loop",
    usage: "<prompt> [--max n] [--base 5s] [--max-delay 5m] | status|stop",
    desc: "Self-paced exponential-backoff autonomous loop (LOOP_COMPLETE sentinel, ESTOP-gated)",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/search",
    usage: "[query]",
    desc: "Unified bun:sqlite FTS5 search across agy, hermes, claude & codex transcripts",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/insights",
    desc: "Session analytics dashboard (first-party pool split, cache hit %, top tools & workspaces)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/save",
    usage: "[md|json|html] [path]",
    desc: "Export current session transcript to secret-redacted Markdown, JSON, or HTML",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/refine",
    usage: "[focus]",
    desc: "Background review fork that distills lessons & stages MEMORY.md/SKILL.md pending writes",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/skills",
    usage: "[audit|lint|curator]",
    desc: "Open the Skills tab, or run skills_guard audit, authoring linter, or Skills Curator",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/verbose",
    usage: "[off|compact|normal|verbose]",
    desc: "Set tool & transcript verbosity level (cycles compact/verbose with no arg)",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/curator",
    desc: "Open Skills Lifecycle Curator (audit grades, lint, .tar.gz backup + .archive/)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/agents",
    usage: "[stop-all]",
    desc: "Open Live Subagents, Workspace Tabs & Background Process Dock (with stop fan-out)",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/tab",
    usage: "new [path] | list | <n> | close",
    desc: "Manage concurrent isolated workspace tabs (agy acp --process-per-session)",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/schedule",
    usage: "list | add \"<cron>\" <prompt> | run <id> | toggle <id> | rm <id>",
    desc: "Manage scheduled headless agy -p cron automations (ESTOP-gated)",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/kanban",
    usage: "[add <title> | dep <id> <depId> | move <id> <status> | ready | rm <id>]",
    desc: "Open durable SQLite Kanban DAG board with cycle detection & ready queue",
    source: "cockpit",
    insertSpace: true,
    busyPolicy: "dispatch",
  },
  {
    cmd: "/wake",
    usage: "[on|off]",
    desc: "Toggle macOS caffeinate -i wake lock to prevent idle sleep during long runs",
    source: "cockpit",
    busyPolicy: "dispatch",
  },
  {
    cmd: "/imagine",
    usage: "<prompt> [--provider native|openai|fal]",
    desc: "Generate an image zero-key via native agy image-generator (Nano Banana) or optional BYO provider",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/embody",
    usage: "[concept | status | compile <state> <keys_2x2> [inbetweens_2x2]]",
    desc: "Design, animate & compile your companion's 8-frame pixel-art sprite pack on first-party agy quota",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/swarm",
    usage: "<goal> | status | model <name> <model>",
    desc: "Launch or steer a native agy multi-agent /swarm on the shared board",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/workflow",
    usage: "<parallel/pipeline task>",
    desc: "Run a native agy Python run_workflow fan-out or staged pipeline",
    source: "cockpit",
    insertSpace: true,
  },
  {
    cmd: "/usage",
    desc: "Zero-LLM-call native agy ACP /usage (cumulative session tokens & refreshed quota)",
    source: "agy",
  },
  {
    cmd: "/help",
    desc: "Open the Command Palette (Ctrl+K)",
    source: "cockpit",
  },
  {
    cmd: "/quit",
    desc: "Exit aeolus cleanly",
    source: "cockpit",
  },
];

export const DEFAULT_AGY_SLASH_COMMANDS: SlashCommandEntry[] = [
  {
    cmd: "/compact",
    usage: "[focus]",
    desc: "Summarize and compact conversation context to free tokens",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/plan",
    usage: "[task]",
    desc: "Plan a complex task step-by-step before execution",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/goal",
    usage: "[objective]",
    desc: "Run an extra-thorough long-running goal loop",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/grill-me",
    usage: "[topic]",
    desc: "Align on a design plan through an interactive interview",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/boost",
    usage: "[task]",
    desc: "Deep thinking, strategic planning & rigorous verification",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/teamwork",
    usage: "[project]",
    desc: "Coordinate a team of autonomous agents together",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/learn",
    usage: "[rule]",
    desc: "Persist a learned preference or setup for future sessions",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/schedule",
    usage: "[prompt]",
    desc: "Schedule a one-shot timer or recurring cron instruction",
    source: "agy",
    insertSpace: true,
  },
  {
    cmd: "/browser",
    usage: "[task]",
    desc: "Run a web browsing or browser automation task",
    source: "agy",
    insertSpace: true,
  },
];

function normalizeSlashName(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "";
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

const DEFAULT_BUSY_REJECT_COMMANDS = new Set([
  "/new",
  "/clear",
  "/fork",
  "/model",
  "/mode",
  "/pivot",
  "/compact",
  "/plan",
  "/init",
  "/goal",
  "/boost",
  "/grill-me",
  "/teamwork",
  "/rollback",
  "/rewind",
  "/undo",
]);

/**
 * Resolve the declarative busy-state policy for any slash command while AGY is mid-turn.
 */
export function getSlashBusyPolicy(
  cmd: string,
  catalog: SlashCommandEntry[],
): SlashBusyPolicy {
  const lower = cmd.trim().toLowerCase();
  if (lower === "/quit" || lower === "/exit") return "interrupt_then_dispatch";
  const match = catalog.find((c) => c.cmd.toLowerCase() === lower);
  if (match?.busyPolicy) return match.busyPolicy;
  if (DEFAULT_BUSY_REJECT_COMMANDS.has(lower)) return "reject";
  if (match?.source === "cockpit") return "dispatch";
  return "reject";
}

export function buildSlashCommandCatalog(
  availableCommands: AcpAvailableCommand[],
  skills: DiscoveredItem[],
  bundles: SkillBundleMap = loadSkillBundles(),
): SlashCommandEntry[] {
  const catalog: SlashCommandEntry[] = [];
  const seen = new Set<string>();

  const pushUnique = (entry: SlashCommandEntry) => {
    const cmd = normalizeSlashName(entry.cmd);
    if (!cmd || cmd === "/") return;
    const key = cmd.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    catalog.push({ ...entry, cmd });
  };

  // 1. Cockpit-native commands (handled locally by aeolus)
  for (const c of COCKPIT_SLASH_COMMANDS) {
    pushUnique(c);
  }

  // 2. Live ACP commands announced by agy acp (available_commands_update)
  for (const acpCmd of availableCommands) {
    const cmd = normalizeSlashName(acpCmd.name);
    if (!cmd) continue;
    const fallback = DEFAULT_AGY_SLASH_COMMANDS.find(
      (d) => d.cmd.toLowerCase() === cmd.toLowerCase(),
    );
    pushUnique({
      cmd,
      usage: fallback?.usage,
      desc: acpCmd.description?.trim() || fallback?.desc || "Antigravity ACP command",
      source: "agy",
      insertSpace: fallback?.insertSpace ?? true,
    });
  }

  // 3. Built-in Antigravity slash commands (fallback if ACP hasn't sent them yet)
  for (const d of DEFAULT_AGY_SLASH_COMMANDS) {
    pushUnique(d);
  }

  // 4. Discovered local skills (/skill-name)
  for (const skill of skills) {
    const cmd = normalizeSlashName(skill.name);
    if (!cmd) continue;
    pushUnique({
      cmd,
      usage: "[args]",
      desc: skill.description?.trim() || `Invoke ${skill.name} skill`,
      source: "skill",
      insertSpace: true,
    });
  }

  // 5. User-defined Skill Bundles (~/.gemini/aeolus/bundles.json)
  for (const [name, steps] of Object.entries(bundles)) {
    pushUnique({
      cmd: `/bundle:${name}`,
      desc: `Run bundle (${steps.join(" → ")})`,
      source: "skill",
      busyPolicy: "dispatch",
    });
  }

  return catalog;
}

export function filterSlashCommands(
  draft: string,
  catalog: SlashCommandEntry[],
): SlashCommandEntry[] {
  if (!draft.startsWith("/") || draft.includes(" ")) {
    return [];
  }

  const query = draft.slice(1).toLowerCase();
  if (!query) {
    return catalog;
  }

  const exact: SlashCommandEntry[] = [];
  const prefix: SlashCommandEntry[] = [];
  const nameContains: SlashCommandEntry[] = [];
  const descContains: SlashCommandEntry[] = [];

  for (const entry of catalog) {
    const bare = entry.cmd.slice(1).toLowerCase();
    const desc = entry.desc.toLowerCase();
    const usage = (entry.usage ?? "").toLowerCase();

    if (bare === query) {
      exact.push(entry);
    } else if (bare.startsWith(query)) {
      prefix.push(entry);
    } else if (bare.includes(query)) {
      nameContains.push(entry);
    } else if (desc.includes(query) || usage.includes(query)) {
      descContains.push(entry);
    }
  }

  return [...exact, ...prefix, ...nameContains, ...descContains];
}

export interface SlashWindow {
  start: number;
  end: number;
  items: SlashCommandEntry[];
  hasAbove: boolean;
  hasBelow: boolean;
  aboveCount: number;
  belowCount: number;
}

export function getVisibleSlashWindow(
  matches: SlashCommandEntry[],
  selectedIndex: number,
  maxVisible = 8,
): SlashWindow {
  const total = matches.length;
  if (total === 0) {
    return {
      start: 0,
      end: 0,
      items: [],
      hasAbove: false,
      hasBelow: false,
      aboveCount: 0,
      belowCount: 0,
    };
  }

  const safeIdx = Math.max(0, Math.min(selectedIndex, total - 1));
  const windowSize = Math.min(maxVisible, total);

  let start = 0;
  if (total > windowSize) {
    // Keep selected item comfortably framed near the middle/bottom of the window
    start = Math.max(0, Math.min(safeIdx - Math.floor(windowSize / 2), total - windowSize));
  }
  const end = start + windowSize;

  return {
    start,
    end,
    items: matches.slice(start, end),
    hasAbove: start > 0,
    hasBelow: end < total,
    aboveCount: start,
    belowCount: total - end,
  };
}
