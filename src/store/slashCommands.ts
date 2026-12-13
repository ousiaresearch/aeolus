import type { AcpAvailableCommand } from "../acp/types.js";
import type { DiscoveredItem } from "./discovery.js";

export type SlashCommandSource = "cockpit" | "agy" | "skill";

export interface SlashCommandEntry {
  cmd: string;
  usage?: string;
  desc: string;
  source: SlashCommandSource;
  /** When true, pressing Tab inserts a trailing space ready for an argument. */
  insertSpace?: boolean;
  /** When true, pressing Enter on the bare command inserts a space instead of firing an error. */
  requiresArg?: boolean;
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
    desc: "Update agy-token-guard soft/hard context pin thresholds (e.g. /pin 160 240)",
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
    cmd: "/skills",
    desc: "Open the Skills, Agents, Rules, Hooks & MCP tab",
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
    insertSpace: true,
  },
  {
    cmd: "/help",
    desc: "Open the Command Palette (Ctrl+K)",
    source: "cockpit",
  },
  {
    cmd: "/quit",
    desc: "Exit agy-tui cleanly",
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

export function buildSlashCommandCatalog(
  availableCommands: AcpAvailableCommand[],
  skills: DiscoveredItem[],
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

  // 1. Cockpit-native commands (handled locally by agy-tui)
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
