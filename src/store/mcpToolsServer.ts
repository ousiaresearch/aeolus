import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AEOLUS_VERSION } from "../runtime/embeddedBundle.js";
import { AEOLUS_DIR } from "./discovery.js";
import { compileSpriteSheet, type EmbodyAlignMode } from "./embody.js";
import { isSpriteActivityState } from "../remote/spriteActivity.js";
import { probeAeolusMcpToolsRegistration } from "../setup/preflight.js";
import { formatFleetSummary, listFleetProfiles } from "./fleet.js";
import { buildDailyBriefing, formatDailyBriefing } from "./briefing.js";
import { runFleetCouncil } from "./fleetCouncil.js";
import { runFleetRelay, type FleetRelayExecutor } from "./fleetRelay.js";
import { scanPromptSecurity } from "./memory.js";
import { BASE_AEOLUS_DIR, getActiveProfile } from "./profile.js";
import { redactSecrets } from "./redact.js";
import {
  addNaturalReminder,
  cancelReminder,
  formatReminderList,
  snoozeReminder,
} from "./reminders.js";
import {
  createComposioConnectLink,
  executeComposioTool,
  listComposioConnectedAccounts,
  searchComposioTools,
} from "./composio.js";
import { formatProjectList } from "./projects.js";
import {
  applyRecallCommand,
  ingestRecallFile,
  ingestRecallText,
  ingestRecallUrl,
  searchRecallVault,
  syncRecallSources,
  validatePublicRecallUrl,
} from "./deepRecall.js";
import { applyMissionCommand, listMissions } from "./missions.js";
import { applyJournalCommand } from "./journal.js";
import { applyPeopleCommand } from "./people.js";
import { applyFlowCommand } from "./flows.js";
import { runBrowserAction, type BrowserInteractStep } from "./browserCdp.js";
import {
  buildBriefingCardHtml,
  buildDiagramCardHtml,
  buildSummaryCardHtml,
  renderVisualCardToPng,
  resolveActiveVisualTheme,
  type DiagramEdge,
  type DiagramNode,
  type VisualCardSection,
} from "./visualCards.js";
import { formatToolVaultSummary, getToolSecret } from "./toolVault.js";

/**
 * Built-in Zero-Dependency MCP Stdio Tool Server (`aeolus mcp-tools`).
 *
 * Exposes Aeolus Tool Vault connectors as first-class MCP tools directly to `agy`:
 * - `aeolus_web_search`     (Exa / Tavily / Brave — auto-routes across configured keys)
 * - `aeolus_scrape_url`     (Firecrawl when configured, or SSRF-guarded zero-key fetch fallback)
 * - `aeolus_calendar_agenda`(Private .ics calendar URL — zero OAuth)
 * - `aeolus_send_email`     (Resend transactional email)
 * - `aeolus_linear_issues`  (Linear GraphQL issue list/create)
 * - `aeolus_fleet_status`   (Zero-key live multi-agent fleet inspection)
 * - `aeolus_fleet_ask`      (Inter-agent delegation with hop limits & attribution)
 * - `aeolus_vault_status`   (Safe masked connector status)
 *
 * Security invariants:
 * - Reads API keys directly from `tool-secrets.json` / env OUTSIDE the LLM prompt.
 * - Scrubs all outputs with `redactSecrets` so raw credentials can never leak back.
 * - Guards outbound scraping against loopback/private-network SSRF targets.
 */

export const AEOLUS_MCP_SERVER_NAME = "aeolus-tools";
export const AEOLUS_MCP_SERVER_VERSION = AEOLUS_VERSION;

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  annotations: McpToolAnnotations;
  _meta?: {
    ui?: {
      resourceUri: string;
    };
  };
}

export interface McpUiResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export const AEOLUS_MCP_UI_RESOURCES: readonly McpUiResource[] = [
  {
    uri: "ui://aeolus/briefing",
    name: "Aeolus Daily Briefing Card",
    description: "Interactive Elemental dark-mode Daily Briefing card for Antigravity App inline/aux_pane.",
    mimeType: "text/html;profile=mcp-app",
  },
  {
    uri: "ui://aeolus/missions",
    name: "Aeolus Autonomous Missions Dashboard",
    description: "Live Autonomous Missions status & worktree overview widget for Antigravity App.",
    mimeType: "text/html;profile=mcp-app",
  },
];

export interface McpToolCallResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpToolRuntimeOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  homeDir?: string;
  fetchFn?: typeof fetch;
  fleetRelayExecFn?: FleetRelayExecutor;
  now?: Date;
}

export const AEOLUS_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "aeolus_web_search",
    description:
      "Search the web and research sources using your configured Aeolus Tool Vault key (auto-routes Exa -> Tavily -> Brave -> Perplexity Sonar).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query string." },
        numResults: {
          type: "number",
          description: "Number of results to return (1-10, default 5).",
        },
        provider: {
          type: "string",
          enum: ["auto", "exa", "tavily", "brave", "perplexity"],
          description: "Optional provider override (default: auto).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "aeolus_scrape_url",
    description:
      "Fetch a public http(s) URL as clean readable Markdown/text (Firecrawl -> Jina Reader -> zero-key HTML fallback), or run Firecrawl site map, structured extract, or web search.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http:// or https:// URL to fetch (required for scrape/map/extract)." },
        mode: {
          type: "string",
          enum: ["scrape", "map", "extract", "search"],
          description: "Operation mode: 'scrape' (default), 'map', 'extract', or 'search'.",
        },
        prompt: {
          type: "string",
          description: "Structured extraction prompt (used when mode='extract').",
        },
        query: {
          type: "string",
          description: "Search query (used when mode='search', or optional filter for mode='map').",
        },
        limit: {
          type: "number",
          description: "Maximum URLs or results for mode='map' or mode='search' (default 10).",
        },
        maxChars: {
          type: "number",
          description: "Maximum characters to return (default 8000, max 20000).",
        },
      },
    },
  },
  {
    name: "aeolus_calendar_agenda",
    description:
      "Read upcoming events from your private CALENDAR_ICS_URL feed (zero-OAuth .ics calendar).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        daysAhead: {
          type: "number",
          description: "How many days ahead to look (1-30, default 3).",
        },
      },
    },
  },
  {
    name: "aeolus_send_email",
    description: "Send an email via Resend (requires RESEND_API_KEY in Aeolus Tool Vault).",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email address." },
        subject: { type: "string", description: "Email subject line." },
        text: { type: "string", description: "Plain-text email body." },
        from: {
          type: "string",
          description: "Optional sender address (defaults to RESEND_FROM_EMAIL or Resend sandbox).",
        },
      },
      required: ["to", "subject", "text"],
    },
  },
  {
    name: "aeolus_linear_issues",
    description:
      "List recent/matching Linear issues or create a new issue (requires LINEAR_API_KEY in Aeolus Tool Vault).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "create"],
          description: "Operation to perform (default: list).",
        },
        query: {
          type: "string",
          description: "Optional text filter when listing issues.",
        },
        limit: {
          type: "number",
          description: "Max issues to return (1-25, default 10).",
        },
        title: { type: "string", description: "Issue title (required for create)." },
        description: { type: "string", description: "Optional issue markdown description." },
        teamId: {
          type: "string",
          description: "Optional Linear team ID (auto-uses first team if omitted).",
        },
      },
    },
  },
  {
    name: "aeolus_fleet_status",
    description:
      "Inspect all Aeolus agent profiles on this host (roles, live PIDs, ports, presence, open threads, ESTOP state).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "aeolus_fleet_ask",
    description:
      "Delegate a scoped question or task to another Aeolus specialist profile on this host (e.g. ops -> engineer, companion -> game-playtester). Enforces hop limits, cycle detection, ESTOP guards, and secret-redacted attribution.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Target Aeolus profile name (e.g. 'engineer', 'playtester', 'researcher', 'default').",
        },
        task: {
          type: "string",
          description: "Concise, self-contained question or task to delegate to the target specialist.",
        },
        context: {
          type: "string",
          description: "Optional brief background context relevant to the task.",
        },
      },
      required: ["profile", "task"],
    },
  },
  {
    name: "aeolus_fleet_council",
    description:
      "Convene an independent parallel Multi-Specialist Council (2–4 fleet profiles or built-in starter lenses) on first-party agy quota, then synthesize Consensus, Sharpest Disagreements, and a Recommended Next Move.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "The architectural, product, game-design, or operational decision to deliberate.",
        },
        seats: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional 2–4 fleet profile names or starter-pack IDs (e.g. ['code-reviewer', 'incident-sre', 'chief-of-staff']). Omit to auto-pick best-fit specialists.",
        },
        context: {
          type: "string",
          description: "Optional brief background context for all specialists.",
        },
        skipSynthesis: {
          type: "boolean",
          description: "If true, skip the moderator synthesis pass and return independent briefs only.",
        },
      },
      required: ["question"],
    },
  },
  {
    name: "aeolus_daily_briefing",
    description:
      "Build a deterministic, zero-token Daily Briefing summarizing open threads, recent memory wins, failing watch probes, pending writes, fleet status/relays, briefing schedules, and voice readiness.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://aeolus/briefing" } },
    inputSchema: {
      type: "object",
      properties: {
        days: {
          type: "number",
          description: "Number of recent days for the memory digest window (default: 1).",
        },
        period: {
          type: "string",
          description: "Optional period override: 'morning', 'afternoon', or 'evening'.",
        },
      },
    },
  },
  {
    name: "aeolus_generate_image",
    description:
      "Generate an image (game sprite, concept art, diagram, or illustration) using OpenAI (OPENAI_API_KEY) or Fal.ai Flux (FAL_KEY) from the Tool Vault, save it locally as PNG, and return its path for sharing.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Detailed visual description of the image to generate.",
        },
        provider: {
          type: "string",
          description: "Optional provider override: 'auto' (default), 'openai', or 'fal'.",
        },
        size: {
          type: "string",
          description: "Optional image size: '1024x1024' (default), '1536x1024', or '1024x1536'.",
        },
        filename: {
          type: "string",
          description: "Optional short basename without directories (e.g. 'boss-sprite').",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "aeolus_github",
    description:
      "Inspect or create GitHub issues, pull requests, and workflow runs for a repository using GITHUB_TOKEN from the Tool Vault (or local `gh` CLI auth).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "'issues_list' | 'issue_create' | 'prs_list' | 'runs_list' (default: 'issues_list').",
        },
        repo: {
          type: "string",
          description: "Repository in 'owner/name' format (optional if GITHUB_REPO env/vault or local git remote is set).",
        },
        title: { type: "string", description: "Issue title (for issue_create)." },
        body: { type: "string", description: "Optional issue body (for issue_create)." },
        state: { type: "string", description: "'open' | 'closed' | 'all' (default: 'open')." },
        limit: { type: "number", description: "Max items to return (1-20, default: 10)." },
      },
    },
  },
  {
    name: "aeolus_notes",
    description:
      "Zero-key local Obsidian / Markdown notes vault tool: list, search, read, write, or append notes safely inside NOTES_DIR (or this profile's notes/ folder).",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "'list' | 'search' | 'read' | 'write' | 'append' (default: 'list').",
        },
        path: {
          type: "string",
          description: "Relative note path inside the vault (e.g. 'ideas/boss-fight.md').",
        },
        query: {
          type: "string",
          description: "Search term (for action='search').",
        },
        content: {
          type: "string",
          description: "Markdown content to write or append.",
        },
      },
    },
  },
  {
    name: "aeolus_notify_channel",
    description:
      "Post a message or alert to Discord, Slack, ntfy, or Pushover using credentials from the 0o600 Tool Vault.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        channel: {
          type: "string",
          enum: ["auto", "discord", "slack", "ntfy", "pushover"],
          description: "'discord' | 'slack' | 'ntfy' | 'pushover' | 'auto' (default: 'auto').",
        },
        message: {
          type: "string",
          description: "Message text to post (secret-scrubbed automatically).",
        },
        title: {
          type: "string",
          description: "Optional heading/title for the notification.",
        },
      },
      required: ["message"],
    },
  },
  {
    name: "aeolus_remind",
    description:
      "Set, list, snooze, or cancel natural-language reminders (e.g. 'in 30m check the build', 'tomorrow at 9am', 'every friday at 4pm wrap-up'). Delivered automatically by the 24/7 daemon with optional voice notes.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "'add' | 'list' | 'snooze' | 'cancel' (default: 'add' if input is provided, else 'list').",
        },
        input: {
          type: "string",
          description: "Natural-language reminder phrase (for action='add') or ID/text to cancel.",
        },
        id: {
          type: "string",
          description: "Reminder ID prefix (for snooze/cancel).",
        },
        minutes: {
          type: "number",
          description: "Snooze duration in minutes (default: 15).",
        },
        voice: {
          type: "boolean",
          description: "If true, deliver this reminder with a spoken voice note when due.",
        },
      },
    },
  },
  {
    name: "aeolus_composio_apps",
    description:
      "List connected Composio OAuth apps (Gmail, Calendar, Notion, Slack, Drive, Spotify & 250+ apps) or generate a 1-click OAuth connect link for a new app.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "'list' (default) or 'connect'.",
        },
        app: {
          type: "string",
          description: "App slug to connect or filter by (e.g. 'gmail', 'googlecalendar', 'notion', 'slack', 'spotify').",
        },
      },
    },
  },
  {
    name: "aeolus_composio_search",
    description:
      "Search available Composio tool slugs for a connected app or fetch the exact parameter schema of a specific tool slug (loads schemas on demand to save context).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        toolkit: {
          type: "string",
          description: "App toolkit slug (e.g. 'gmail', 'notion', 'googlecalendar', 'slack').",
        },
        search: {
          type: "string",
          description: "Optional keyword search (e.g. 'send email', 'create page', 'events').",
        },
        slug: {
          type: "string",
          description: "Optional exact Composio tool slug (e.g. 'GMAIL_FETCH_EMAILS') to inspect its input schema.",
        },
        limit: { type: "number", description: "Max tools to return (1-25, default: 10)." },
      },
    },
  },
  {
    name: "aeolus_composio_exec",
    description:
      "Execute any Composio OAuth tool slug (e.g. GMAIL_FETCH_EMAILS, NOTION_SEARCH_NOTION_PAGE, GOOGLECALENDAR_EVENTS_LIST) using this profile's connected Composio account.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        toolSlug: {
          type: "string",
          description: "Exact Composio tool slug (discover with aeolus_composio_search first).",
        },
        arguments: {
          type: "object",
          description: "JSON arguments object matching the tool's input schema.",
        },
        connectedAccountId: {
          type: "string",
          description: "Optional explicit connected account ID (ca_...).",
        },
      },
      required: ["toolSlug"],
    },
  },
  {
    name: "aeolus_weather",
    description:
      "Zero-key live weather & 3-day forecast for any city or location (powered by Open-Meteo; no API key required).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        location: {
          type: "string",
          description: "City or place name (e.g. 'Wilmington, Delaware', 'Tokyo', 'London').",
        },
        units: {
          type: "string",
          description: "'fahrenheit' (default) or 'celsius'.",
        },
      },
      required: ["location"],
    },
  },
  {
    name: "aeolus_rss",
    description:
      "Zero-key SSRF-guarded RSS/Atom feed reader for Hacker News, Reddit feeds, dev blogs, Steam/game patch notes, or GitHub release feeds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public HTTP/HTTPS RSS or Atom feed URL.",
        },
        limit: {
          type: "number",
          description: "Max entries to return (1-20, default: 8).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "aeolus_projects",
    description:
      "List bookmarked project workspaces (repos/games) with detected stack, git branch, dirty count, and project memory indicators.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "aeolus_recall",
    description:
      "Zero-key local FTS5 Deep Recall knowledge vault. Search past chats/notes/docs, save durable notes, ingest local files or public URLs, sync profile memory/handoffs, or inspect vault stats.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["search", "save", "ingest_file", "ingest_url", "sync", "list", "stats", "forget"],
          description: "Vault operation to perform (default: search).",
        },
        query: {
          type: "string",
          description: "Search query (for action='search').",
        },
        text: {
          type: "string",
          description: "Note content to save (for action='save').",
        },
        title: {
          type: "string",
          description: "Optional title for saved note or ingested file.",
        },
        path: {
          type: "string",
          description: "Local file path to ingest (for action='ingest_file').",
        },
        url: {
          type: "string",
          description: "Public HTTP/HTTPS URL to ingest (for action='ingest_url').",
        },
        id: {
          type: "string",
          description: "Recall item ID (for action='forget').",
        },
        limit: {
          type: "number",
          description: "Max hits to return (1-20, default: 6).",
        },
      },
    },
  },
  {
    name: "aeolus_mission",
    description:
      "Manage disk-checkpointed Autonomous Missions running on first-party agy quota (start, list, status, pause, resume, reply to blocker, cancel).",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    _meta: { ui: { resourceUri: "ui://aeolus/missions" } },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "start", "status", "pause", "resume", "reply", "cancel"],
          description: "Mission action (default: list).",
        },
        goal: {
          type: "string",
          description: "Mission objective (for action='start').",
        },
        id: {
          type: "string",
          description: "Mission ID (for status/pause/resume/reply/cancel).",
        },
        reply: {
          type: "string",
          description: "Operator reply text to unblock a waiting mission (for action='reply').",
        },
        maxSteps: {
          type: "number",
          description: "Step budget cap 1-25 (for action='start', default: 8).",
        },
        intervalMinutes: {
          type: "number",
          description: "Minutes between autonomous ticks (for action='start', default: 5).",
        },
      },
    },
  },
  {
    name: "aeolus_journal",
    description:
      "Companion Journal & Habits tracker. Log dated reflections, review today/week entries, track daily/weekday habit streaks, or toggle voice-note auto-capture.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["today", "week", "add", "streaks", "habit_add", "habit_done", "habit_rm"],
          description: "Journal action (default: today).",
        },
        text: {
          type: "string",
          description: "Journal entry text (for action='add') or habit name (for habit_* actions).",
        },
        cadence: {
          type: "string",
          enum: ["daily", "weekdays"],
          description: "Habit cadence (for action='habit_add').",
        },
      },
    },
  },
  {
    name: "aeolus_people",
    description:
      "People & Commitments Continuity Graph. Track key people cards, context notes, and open promises owed by or to you.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "show", "add", "note", "promise", "waiting", "done", "rm"],
          description: "People/commitment action (default: list).",
        },
        name: {
          type: "string",
          description: "Person name or commitment ID (for action='done').",
        },
        text: {
          type: "string",
          description: "Note or commitment text.",
        },
        relationship: {
          type: "string",
          description: "Optional relationship/role label (for action='add').",
        },
        dueDate: {
          type: "string",
          description: "Optional target date/label (for promise/waiting).",
        },
      },
    },
  },
  {
    name: "aeolus_browser",
    description:
      "Zero-dependency headless Chrome CDP tool. Inspect live URLs, run click/fill/assert steps, harvest console/runtime errors, and capture PNG screenshots (SSRF-safe; localhost requires allowLocalhost=true).",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["screenshot", "inspect", "interact"],
          description: "Browser operation (default: screenshot).",
        },
        url: {
          type: "string",
          description: "Target http:// or https:// URL.",
        },
        allowLocalhost: {
          type: "boolean",
          description: "Explicit opt-in for localhost/127.0.0.1 dev servers (default: false).",
        },
        fullPage: {
          type: "boolean",
          description: "Capture full scrollable page height (default: false).",
        },
        width: { type: "number", description: "Viewport width in px (320-2560, default: 1280)." },
        height: { type: "number", description: "Viewport height in px (240-2560, default: 800)." },
        waitMs: { type: "number", description: "Post-load settle delay in ms (default: 350)." },
        steps: {
          type: "array",
          description: "Interaction steps for action='interact' ({ op: click|fill|wait|assert_text, selector?, value?, ms? }).",
          items: { type: "object" },
        },
      },
      required: ["url"],
    },
  },
  {
    name: "aeolus_render",
    description:
      "Render an offline 2x retina PNG visual card styled with the user's active Aeolus elemental theme (briefing_card, diagram, or summary card) ready to send via <aeolus-send-file>.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["briefing_card", "diagram", "card"],
          description: "Card type to render (default: card).",
        },
        title: { type: "string", description: "Card title." },
        subtitle: { type: "string", description: "Optional subtitle." },
        theme: { type: "string", description: "Optional Aeolus theme ID override (e.g. neon, vellum-light, or 'ousia' editorial plate)." },
        mermaidLike: {
          type: "string",
          description: "Simple arrow diagram lines (e.g. 'A[Input] --> B[Process]') for kind='diagram'.",
        },
        nodes: { type: "array", items: { type: "object" }, description: "Structured diagram nodes." },
        edges: { type: "array", items: { type: "object" }, description: "Structured diagram edges." },
        badges: { type: "array", items: { type: "string" }, description: "Optional badge pills for kind='card'." },
        sections: { type: "array", items: { type: "object" }, description: "Sections ({ heading, items }) for kind='card'." },
      },
    },
  },
  {
    name: "aeolus_flow",
    description:
      "Manage event-driven automation flows (/flow): list, add, toggle, view history, or remove trigger->action pipelines.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        args: {
          type: "string",
          description: "Flow command arguments (e.g. 'list', 'history', or 'add prod on watch_fail -> notify {{source}}').",
        },
      },
    },
  },
  {
    name: "aeolus_embody_compile",
    description:
      "Compile a 2x2 pixel-art keypose sheet (and optional 2x2 in-betweens sheet for 8-frame loops) into aligned .gif, .mp4, lossless _sheet.png, and manifest.json inside the active profile's sprites/ directory.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        state: {
          type: "string",
          enum: ["idle", "thinking", "working", "listening", "celebrating"],
          description: "Companion animation state name.",
        },
        keysPath: {
          type: "string",
          description: "Absolute path to the 2x2 keypose sprite sheet image (.png or .jpg).",
        },
        inbetweensPath: {
          type: "string",
          description: "Optional absolute path to the matching 2x2 in-between/breakdown sheet for silky 8-frame loops.",
        },
        mode: {
          type: "string",
          enum: ["auto", "grounded", "jump_arc"],
          description: "Alignment mode ('auto' uses jump_arc for celebrating and grounded for all other states).",
        },
        characterName: {
          type: "string",
          description: "Optional companion character name stored in manifest.json.",
        },
        sigil: {
          type: "string",
          description: "Optional single-glyph companion sigil stored in manifest.json.",
        },
        prefix: {
          type: "string",
          description: "Optional filename prefix (e.g. 'helios'; defaults to 'companion').",
        },
        description: {
          type: "string",
          description: "Optional short description of the animation cycle.",
        },
      },
      required: ["state", "keysPath"],
    },
  },
  {
    name: "aeolus_youtube_transcript",
    description:
      "Zero-key YouTube transcript extraction from a watch/youtu.be/shorts URL or 11-character video ID.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "YouTube video URL (watch, youtu.be, shorts, embed) or 11-character video ID.",
        },
        lang: {
          type: "string",
          description: "Preferred transcript language code (default: 'en').",
        },
        maxChars: {
          type: "number",
          description: "Maximum characters of transcript text to return (default 18000, max 50000).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "aeolus_reading_list",
    description:
      "List, search, or save articles & bookmarks in Readwise Reader (READWISE_TOKEN) or Raindrop.io (RAINDROP_TOKEN).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          enum: ["auto", "readwise", "raindrop"],
          description: "Reading list provider (default: 'auto').",
        },
        action: {
          type: "string",
          enum: ["list", "search", "save"],
          description: "Action to perform: 'list' (default), 'search', or 'save'.",
        },
        query: { type: "string", description: "Search query (used with action='search')." },
        url: { type: "string", description: "Public http(s) URL to save (required for action='save')." },
        title: { type: "string", description: "Optional title when saving a URL." },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags when saving a URL.",
        },
        limit: { type: "number", description: "Maximum number of items to return (1-50, default 10)." },
      },
    },
  },
  {
    name: "aeolus_todoist",
    description:
      "List, add, or complete personal tasks in Todoist using TODOIST_API_TOKEN from the 0o600 Tool Vault.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "add", "complete"],
          description: "Action to perform: 'list' (default), 'add', or 'complete'.",
        },
        content: { type: "string", description: "Task content/title (required for action='add')." },
        due_string: {
          type: "string",
          description: "Natural-language due date (e.g. 'tomorrow 9am', 'every friday').",
        },
        priority: {
          type: "number",
          description: "Todoist priority 1 (normal) to 4 (urgent).",
        },
        task_id: {
          type: "string",
          description: "Task ID to mark complete (required for action='complete').",
        },
        filter: {
          type: "string",
          description: "Optional Todoist filter query for action='list' (e.g. 'today | overdue').",
        },
      },
    },
  },
  {
    name: "aeolus_vault_status",
    description:
      "Check which optional BYO tooling connectors are configured in this profile's Tool Vault (masked, never exposes secrets).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

export function listAeolusMcpTools(): readonly McpToolDefinition[] {
  return AEOLUS_MCP_TOOLS;
}

function makeTextResult(text: string, isError = false): McpToolCallResult {
  return {
    content: [{ type: "text", text: redactSecrets(text) }],
    ...(isError ? { isError: true } : {}),
  };
}

/**
 * Basic SSRF protection: blocks non-http(s) protocols, localhost, loopback, link-local,
 * cloud metadata IPs, and RFC1918 private network ranges.
 */
export function isPublicHttpUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `Unsupported protocol "${parsed.protocol}" (only http/https allowed)` };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0.0.0.0" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("169.254.") ||
    host.startsWith("192.168.") ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^::ffff:/i.test(host) ||
    host.startsWith("fe80:")
  ) {
    return { ok: false, reason: `Blocked private/loopback host "${host}"` };
  }
  const m172 = host.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number.parseInt(m172[1]!, 10);
    if (second >= 16 && second <= 31) {
      return { ok: false, reason: `Blocked private RFC1918 host "${host}"` };
    }
  }
  return { ok: true, url: parsed };
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = 20_000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runWebSearchTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) return makeTextResult("Error: `query` is required.", true);
  const numResults = Math.min(
    10,
    Math.max(1, typeof args.numResults === "number" ? Math.round(args.numResults) : 5),
  );
  const pref = typeof args.provider === "string" ? args.provider.toLowerCase() : "auto";
  const fetchFn = opts.fetchFn ?? fetch;
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };

  const exaKey = getToolSecret("EXA_API_KEY", vaultOpts)?.value;
  const tavilyKey = getToolSecret("TAVILY_API_KEY", vaultOpts)?.value;
  const braveKey = getToolSecret("BRAVE_API_KEY", vaultOpts)?.value;
  const perplexityKey = getToolSecret("PERPLEXITY_API_KEY", vaultOpts)?.value;

  const order: Array<"exa" | "tavily" | "brave" | "perplexity"> =
    pref === "exa" || pref === "tavily" || pref === "brave" || pref === "perplexity"
      ? [pref]
      : (["exa", "tavily", "brave", "perplexity"] as const).filter((p) =>
          p === "exa"
            ? Boolean(exaKey)
            : p === "tavily"
              ? Boolean(tavilyKey)
              : p === "brave"
                ? Boolean(braveKey)
                : Boolean(perplexityKey),
        );

  if (order.length === 0) {
    return makeTextResult(
      "No search provider key is configured yet. Add one with `/tools set exa <key>`, `/tools set tavily <key>`, `/tools set brave <key>`, or `/tools set perplexity <key>`.",
      true,
    );
  }

  const errors: string[] = [];
  for (const provider of order) {
    try {
      if (provider === "exa") {
        if (!exaKey) throw new Error("EXA_API_KEY not configured");
        const res = await fetchWithTimeout(fetchFn, "https://api.exa.ai/search", {
          method: "POST",
          headers: {
            "x-api-key": exaKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query,
            numResults,
            contents: { highlights: { numSentences: 3 } },
          }),
        });
        if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
        const data = (await res.json()) as {
          results?: Array<{
            title?: string;
            url?: string;
            publishedDate?: string;
            highlights?: string[];
            text?: string;
          }>;
        };
        const items = data.results ?? [];
        if (items.length === 0) return makeTextResult(`No Exa search results for "${query}".`);
        const lines = [
          `Exa search results for "${query}" (${items.length}):`,
          "",
          ...items.map((r, idx) => {
            const snippet = (r.highlights?.[0] ?? r.text ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
            const date = r.publishedDate ? ` (${r.publishedDate.slice(0, 10)})` : "";
            return `${idx + 1}. **${r.title || "Untitled"}**${date}\n   ${r.url || ""}${snippet ? `\n   ${snippet}` : ""}`;
          }),
        ];
        return makeTextResult(lines.join("\n"));
      }

      if (provider === "tavily") {
        if (!tavilyKey) throw new Error("TAVILY_API_KEY not configured");
        const res = await fetchWithTimeout(fetchFn, "https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: tavilyKey,
            query,
            max_results: numResults,
            include_answer: true,
          }),
        });
        if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
        const data = (await res.json()) as {
          answer?: string;
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        const items = data.results ?? [];
        const lines: string[] = [`Tavily search results for "${query}" (${items.length}):`];
        if (data.answer) lines.push("", `Summary: ${data.answer.trim()}`);
        lines.push("");
        for (let i = 0; i < items.length; i++) {
          const r = items[i]!;
          const snippet = (r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
          lines.push(`${i + 1}. **${r.title || "Untitled"}**\n   ${r.url || ""}${snippet ? `\n   ${snippet}` : ""}`);
        }
        return makeTextResult(lines.join("\n").trim());
      }

      if (provider === "brave") {
        if (!braveKey) throw new Error("BRAVE_API_KEY not configured");
        const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${numResults}`;
        const res = await fetchWithTimeout(fetchFn, url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": braveKey,
          },
        });
        if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
        const data = (await res.json()) as {
          web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
        };
        const items = data.web?.results ?? [];
        if (items.length === 0) return makeTextResult(`No Brave search results for "${query}".`);
        const lines = [
          `Brave search results for "${query}" (${items.length}):`,
          "",
          ...items.map((r, idx) => {
            const snippet = (r.description ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
            return `${idx + 1}. **${r.title || "Untitled"}**\n   ${r.url || ""}${snippet ? `\n   ${snippet}` : ""}`;
          }),
        ];
        return makeTextResult(lines.join("\n"));
      }

      if (provider === "perplexity") {
        if (!perplexityKey) throw new Error("PERPLEXITY_API_KEY not configured");
        const res = await fetchWithTimeout(fetchFn, "https://api.perplexity.ai/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${perplexityKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "sonar",
            messages: [{ role: "user", content: query }],
          }),
        });
        if (!res.ok) throw new Error(`Perplexity HTTP ${res.status}`);
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          citations?: string[];
        };
        const answer = (data.choices?.[0]?.message?.content ?? "").trim();
        const citations = Array.isArray(data.citations)
          ? data.citations.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          : [];
        return makeTextResult(
          JSON.stringify(
            {
              provider: "perplexity",
              answer: answer || "(No answer returned by Perplexity Sonar)",
              citations,
            },
            null,
            2,
          ),
        );
      }
    } catch (err) {
      errors.push(`${provider}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return makeTextResult(`Search failed: ${errors.join(" | ")}`, true);
}

function stripHtmlToReadableText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const JINA_READER_MAX_BYTES = 120 * 1024;

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body || typeof res.body.getReader !== "function") {
    const full = await res.text();
    return full.length > maxBytes ? full.slice(0, maxBytes) : full;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      out += decoder.decode(slice, { stream: true });
      total += slice.byteLength;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    out += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return out;
}

function validateSafeScrapeUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const recallCheck = validatePublicRecallUrl(rawUrl);
  if (!recallCheck.ok) return recallCheck;
  return isPublicHttpUrl(rawUrl);
}

async function runScrapeUrlTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const modeRaw = typeof args.mode === "string" ? args.mode.trim().toLowerCase() : "scrape";
  if (modeRaw !== "scrape" && modeRaw !== "map" && modeRaw !== "extract" && modeRaw !== "search") {
    return makeTextResult(
      `Error: unsupported mode "${modeRaw}". Expected 'scrape', 'map', 'extract', or 'search'.`,
      true,
    );
  }

  const maxChars = Math.min(
    20_000,
    Math.max(500, typeof args.maxChars === "number" ? Math.round(args.maxChars) : 8000),
  );
  const fetchFn = opts.fetchFn ?? fetch;
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };

  const firecrawlKey = getToolSecret("FIRECRAWL_API_KEY", vaultOpts)?.value;

  if (modeRaw === "map" || modeRaw === "extract" || modeRaw === "search") {
    if (!firecrawlKey) {
      return makeTextResult(
        `Firecrawl mode "${modeRaw}" requires FIRECRAWL_API_KEY. Configure it with \`/tools set firecrawl <FIRECRAWL_API_KEY>\`.`,
        true,
      );
    }

    if (modeRaw === "map") {
      const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
      const urlCheck = validateSafeScrapeUrl(rawUrl);
      if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);
      const limit = Math.min(50, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 20));
      const searchFilter = typeof args.query === "string" ? args.query.trim() : "";
      try {
        const res = await fetchWithTimeout(fetchFn, "https://api.firecrawl.dev/v1/map", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${firecrawlKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            url: urlCheck.url.toString(),
            limit,
            ...(searchFilter ? { search: searchFilter } : {}),
          }),
        });
        if (!res.ok) return makeTextResult(`Firecrawl map failed: HTTP ${res.status}`, true);
        const data = (await res.json()) as { links?: string[]; data?: string[] };
        const links = (Array.isArray(data.links) ? data.links : Array.isArray(data.data) ? data.data : []).slice(0, limit);
        const out = JSON.stringify({ provider: "firecrawl", mode: "map", url: urlCheck.url.toString(), count: links.length, links }, null, 2);
        return makeTextResult(out.length > maxChars ? `${out.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]` : out);
      } catch (err) {
        return makeTextResult(`Firecrawl map failed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
    }

    if (modeRaw === "extract") {
      const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
      const urlCheck = validateSafeScrapeUrl(rawUrl);
      if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (!prompt) {
        return makeTextResult("Error: `prompt` is required when `mode` is 'extract'.", true);
      }
      try {
        const res = await fetchWithTimeout(fetchFn, "https://api.firecrawl.dev/v1/extract", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${firecrawlKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            urls: [urlCheck.url.toString()],
            prompt,
          }),
        });
        if (!res.ok) return makeTextResult(`Firecrawl extract failed: HTTP ${res.status}`, true);
        const data = (await res.json()) as { data?: unknown; success?: boolean; status?: string };
        const out = JSON.stringify(
          { provider: "firecrawl", mode: "extract", url: urlCheck.url.toString(), data: data.data ?? data },
          null,
          2,
        );
        return makeTextResult(out.length > maxChars ? `${out.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]` : out);
      } catch (err) {
        return makeTextResult(`Firecrawl extract failed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
    }

    // modeRaw === "search"
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) {
      return makeTextResult("Error: `query` is required when `mode` is 'search'.", true);
    }
    const limit = Math.min(20, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 5));
    try {
      const res = await fetchWithTimeout(fetchFn, "https://api.firecrawl.dev/v1/search", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${firecrawlKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, limit }),
      });
      if (!res.ok) return makeTextResult(`Firecrawl search failed: HTTP ${res.status}`, true);
      const body = (await res.json()) as {
        data?: Array<{ title?: string; url?: string; description?: string; markdown?: string }>;
      };
      const items = (Array.isArray(body.data) ? body.data : []).slice(0, limit);
      const out = JSON.stringify(
        {
          provider: "firecrawl",
          mode: "search",
          query,
          count: items.length,
          results: items.map((item) => ({
            title: item.title ?? "",
            url: item.url ?? "",
            description: (item.description ?? item.markdown ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
          })),
        },
        null,
        2,
      );
      return makeTextResult(out.length > maxChars ? `${out.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]` : out);
    } catch (err) {
      return makeTextResult(`Firecrawl search failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  }

  // modeRaw === "scrape"
  const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
  const urlCheck = validateSafeScrapeUrl(rawUrl);
  if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);

  if (firecrawlKey) {
    try {
      const res = await fetchWithTimeout(fetchFn, "https://api.firecrawl.dev/v1/scrape", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${firecrawlKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: urlCheck.url.toString(),
          formats: ["markdown"],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          data?: { markdown?: string; metadata?: { title?: string } };
        };
        const md = (data.data?.markdown ?? "").trim();
        if (md) {
          const title = data.data?.metadata?.title ? `# ${data.data.metadata.title}\n\n` : "";
          const out = `${title}${md}`;
          return makeTextResult(
            out.length > maxChars ? `${out.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]` : out,
          );
        }
      }
    } catch {
      // Fall through to Jina Reader / zero-key direct fetch
    }
  } else {
    // Try Jina Reader (zero-key fallback or optional JINA_API_KEY) before raw HTML fetch+strip
    try {
      const jinaKey = getToolSecret("JINA_API_KEY", vaultOpts)?.value;
      const jinaHeaders: Record<string, string> = {
        Accept: "text/markdown",
        ...(jinaKey ? { Authorization: `Bearer ${jinaKey}` } : {}),
      };
      const jinaRes = await fetchWithTimeout(
        fetchFn,
        `https://r.jina.ai/${urlCheck.url.toString()}`,
        {
          method: "GET",
          headers: jinaHeaders,
        },
        15_000,
      );
      if (jinaRes.ok) {
        const jinaContentType = (jinaRes.headers.get("content-type") ?? "").toLowerCase();
        const jinaText = (await readBoundedText(jinaRes, JINA_READER_MAX_BYTES)).trim();
        const looksLikeHtml =
          jinaContentType.includes("text/html") || /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(jinaText);
        if (jinaText && !looksLikeHtml) {
          return makeTextResult(
            jinaText.length > maxChars
              ? `${jinaText.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]`
              : jinaText,
          );
        }
      }
    } catch {
      // Fall through to zero-key direct HTML fetch+strip
    }
  }

  try {
    const res = await fetchWithTimeout(fetchFn, urlCheck.url.toString(), {
      method: "GET",
      headers: {
        "User-Agent": "Aeolus/0.1 (+https://github.com/ousiaresearch/aeolus-agent)",
        Accept: "text/markdown,text/plain,text/html;q=0.9,*/*;q=0.5",
      },
    });
    if (!res.ok) {
      return makeTextResult(`Fetch failed: HTTP ${res.status} ${res.statusText}`, true);
    }
    const contentType = res.headers.get("content-type") ?? "";
    const raw = await res.text();
    const cleaned = contentType.includes("html") ? stripHtmlToReadableText(raw) : raw.trim();
    const out =
      cleaned.length > maxChars
        ? `${cleaned.slice(0, maxChars)}\n\n…[truncated at ${maxChars} chars]`
        : cleaned;
    return makeTextResult(out || "(Page returned empty readable text)");
  } catch (err) {
    return makeTextResult(`Scrape failed: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

export interface ParsedIcsEvent {
  summary: string;
  start: Date;
  end?: Date;
  allDay: boolean;
  location?: string;
}

function parseIcsDateValue(raw: string): { date: Date; allDay: boolean } | null {
  const clean = raw.trim();
  // All-day: YYYYMMDD
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    const d = new Date(
      Date.UTC(
        Number.parseInt(dateOnly[1]!, 10),
        Number.parseInt(dateOnly[2]!, 10) - 1,
        Number.parseInt(dateOnly[3]!, 10),
        0,
        0,
        0,
      ),
    );
    return Number.isNaN(d.getTime()) ? null : { date: d, allDay: true };
  }
  // Date-time: YYYYMMDDTHHMMSS(Z)?
  const dt = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (dt) {
    const year = Number.parseInt(dt[1]!, 10);
    const month = Number.parseInt(dt[2]!, 10) - 1;
    const day = Number.parseInt(dt[3]!, 10);
    const hour = Number.parseInt(dt[4]!, 10);
    const min = Number.parseInt(dt[5]!, 10);
    const sec = Number.parseInt(dt[6]!, 10);
    const d = dt[7]
      ? new Date(Date.UTC(year, month, day, hour, min, sec))
      : new Date(year, month, day, hour, min, sec);
    return Number.isNaN(d.getTime()) ? null : { date: d, allDay: false };
  }
  return null;
}

export function parseIcsCalendarEvents(
  icsText: string,
  windowStart: Date,
  windowEnd: Date,
): ParsedIcsEvent[] {
  // RFC 5545 line unfolding: CRLF + single space/tab continues previous line
  const unfolded = icsText.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
  const lines = unfolded.split("\n");
  const events: ParsedIcsEvent[] = [];

  let inEvent = false;
  let summary = "";
  let location = "";
  let start: { date: Date; allDay: boolean } | null = null;
  let end: { date: Date; allDay: boolean } | null = null;

  const flush = () => {
    if (start && summary) {
      const evEnd = end?.date ?? new Date(start.date.getTime() + (start.allDay ? 86_400_000 : 3_600_000));
      if (evEnd.getTime() >= windowStart.getTime() && start.date.getTime() <= windowEnd.getTime()) {
        events.push({
          summary: summary.replace(/\\,/g, ",").replace(/\\n/g, " ").trim(),
          start: start.date,
          ...(end ? { end: end.date } : {}),
          allDay: start.allDay,
          ...(location ? { location: location.replace(/\\,/g, ",").trim() } : {}),
        });
      }
    }
    summary = "";
    location = "";
    start = null;
    end = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      inEvent = true;
      summary = "";
      location = "";
      start = null;
      end = null;
      continue;
    }
    if (trimmed === "END:VEVENT") {
      if (inEvent) flush();
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const keyPart = trimmed.slice(0, colon).toUpperCase();
    const val = trimmed.slice(colon + 1);
    const propName = keyPart.split(";")[0];
    if (propName === "SUMMARY") summary = val;
    else if (propName === "LOCATION") location = val;
    else if (propName === "DTSTART") start = parseIcsDateValue(val);
    else if (propName === "DTEND") end = parseIcsDateValue(val);
  }

  return events.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export async function fetchUpcomingCalendarAgenda(
  opts?: McpToolRuntimeOptions & { daysAhead?: number; maxEvents?: number },
): Promise<{ ok: true; events: ParsedIcsEvent[]; formatted: string } | { ok: false; error: string }> {
  const vaultOpts = {
    dir: opts?.dir ?? AEOLUS_DIR,
    rootDir: opts?.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts?.fallbackToRoot,
    includeEnv: opts?.includeEnv,
    env: opts?.env,
  };
  const icsSecret = getToolSecret("CALENDAR_ICS_URL", vaultOpts);
  if (!icsSecret) {
    return {
      ok: false,
      error: "CALENDAR_ICS_URL is not configured. Run `/tools set calendar <PRIVATE_ICS_URL>`.",
    };
  }
  const urlCheck = isPublicHttpUrl(icsSecret.value);
  if (!urlCheck.ok) {
    return { ok: false, error: `Invalid CALENDAR_ICS_URL: ${urlCheck.reason}` };
  }
  const daysAhead = Math.min(30, Math.max(1, Math.round(opts?.daysAhead ?? 3)));
  const maxEvents = Math.min(30, Math.max(1, Math.round(opts?.maxEvents ?? 15)));
  const now = opts?.now ?? new Date();
  const windowEnd = new Date(now.getTime() + daysAhead * 86_400_000);
  const fetchFn = opts?.fetchFn ?? fetch;

  try {
    const res = await fetchWithTimeout(fetchFn, urlCheck.url.toString(), {
      method: "GET",
      headers: { Accept: "text/calendar, text/plain" },
    });
    if (!res.ok) return { ok: false, error: `Calendar fetch HTTP ${res.status}` };
    const text = await res.text();
    const events = parseIcsCalendarEvents(text, now, windowEnd).slice(0, maxEvents);
    if (events.length === 0) {
      return {
        ok: true,
        events: [],
        formatted: `No upcoming calendar events in the next ${daysAhead} day(s).`,
      };
    }
    const lines = [
      `Upcoming calendar agenda (next ${daysAhead} day(s), ${events.length} event(s)):`,
      ...events.map((ev) => {
        const when = ev.allDay
          ? `${ev.start.toISOString().slice(0, 10)} (all day)`
          : ev.start.toISOString().replace("T", " ").slice(0, 16) + " UTC";
        const loc = ev.location ? ` @ ${ev.location}` : "";
        return `- ${when}: **${ev.summary}**${loc}`;
      }),
    ];
    return { ok: true, events, formatted: lines.join("\n") };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function runSendEmailTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const to = typeof args.to === "string" ? args.to.trim() : "";
  const subject = typeof args.subject === "string" ? args.subject.trim() : "";
  const text = typeof args.text === "string" ? args.text.trim() : "";
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return makeTextResult("Error: valid recipient email `to` is required.", true);
  }
  if (!subject || !text) {
    return makeTextResult("Error: `subject` and `text` are required.", true);
  }

  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const resendKey = getToolSecret("RESEND_API_KEY", vaultOpts)?.value;
  if (!resendKey) {
    return makeTextResult(
      "RESEND_API_KEY is not configured. Add it via `/tools set resend <RESEND_API_KEY>`.",
      true,
    );
  }
  const from =
    (typeof args.from === "string" && args.from.trim()) ||
    getToolSecret("RESEND_FROM_EMAIL", vaultOpts)?.value ||
    "Aeolus <onboarding@resend.dev>";

  const fetchFn = opts.fetchFn ?? fetch;
  try {
    const res = await fetchWithTimeout(fetchFn, "https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text: text.slice(0, 16_000) }),
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => "")).slice(0, 240);
      return makeTextResult(`Resend HTTP ${res.status}: ${errBody || res.statusText}`, true);
    }
    const data = (await res.json()) as { id?: string };
    return makeTextResult(`✓ Email sent to ${to} (Resend ID: ${data.id ?? "unknown"}).`);
  } catch (err) {
    return makeTextResult(`Email send failed: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

async function runLinearIssuesTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const linearKey = getToolSecret("LINEAR_API_KEY", vaultOpts)?.value;
  if (!linearKey) {
    return makeTextResult(
      "LINEAR_API_KEY is not configured. Add it via `/tools set linear <LINEAR_API_KEY>`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const action = typeof args.action === "string" ? args.action.toLowerCase() : "list";

  const gql = async (query: string, variables?: Record<string, unknown>) => {
    const res = await fetchWithTimeout(fetchFn, "https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        Authorization: linearKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`Linear HTTP ${res.status}`);
    const body = (await res.json()) as { data?: Record<string, unknown>; errors?: Array<{ message: string }> };
    if (body.errors?.length) throw new Error(body.errors[0]!.message);
    return body.data ?? {};
  };

  try {
    if (action === "create") {
      const title = typeof args.title === "string" ? args.title.trim() : "";
      if (!title) return makeTextResult("Error: `title` is required when creating a Linear issue.", true);
      const description = typeof args.description === "string" ? args.description.trim() : undefined;
      let teamId = typeof args.teamId === "string" ? args.teamId.trim() : "";
      if (!teamId) {
        const teamData = (await gql("query { teams(first: 1) { nodes { id name } } }")) as {
          teams?: { nodes?: Array<{ id: string }> };
        };
        teamId = teamData.teams?.nodes?.[0]?.id ?? "";
        if (!teamId) return makeTextResult("No Linear team found for this API key.", true);
      }
      const created = (await gql(
        `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier title url } } }`,
        { input: { teamId, title, ...(description ? { description } : {}) } },
      )) as { issueCreate?: { success?: boolean; issue?: { identifier?: string; title?: string; url?: string } } };
      const iss = created.issueCreate?.issue;
      return makeTextResult(
        `✓ Created Linear issue ${iss?.identifier ?? ""}: **${iss?.title ?? title}**${iss?.url ? `\n${iss.url}` : ""}`,
      );
    }

    const limit = Math.min(25, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 10));
    const filterText = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
    const data = (await gql(
      `query($first: Int!) { issues(first: $first, orderBy: updatedAt) { nodes { identifier title url state { name } } } }`,
      { first: filterText ? Math.min(50, limit * 3) : limit },
    )) as {
      issues?: {
        nodes?: Array<{ identifier?: string; title?: string; url?: string; state?: { name?: string } }>;
      };
    };
    let nodes = data.issues?.nodes ?? [];
    if (filterText) {
      nodes = nodes.filter(
        (n) =>
          (n.title ?? "").toLowerCase().includes(filterText) ||
          (n.identifier ?? "").toLowerCase().includes(filterText),
      );
    }
    nodes = nodes.slice(0, limit);
    if (nodes.length === 0) return makeTextResult("No matching Linear issues found.");
    const lines = [
      `Linear issues (${nodes.length}):`,
      ...nodes.map(
        (n) =>
          `- **${n.identifier ?? "?"}** [${n.state?.name ?? "Unknown"}] ${n.title ?? "Untitled"}${n.url ? ` — ${n.url}` : ""}`,
      ),
    ];
    return makeTextResult(lines.join("\n"));
  } catch (err) {
    return makeTextResult(`Linear request failed: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

async function runGenerateImageTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (!prompt) return makeTextResult("Error: `prompt` is required for aeolus_generate_image.", true);
  const sec = scanPromptSecurity(prompt);
  if (!sec.safe) {
    return makeTextResult(`Image prompt blocked by security scan (${sec.findings.join(", ")}).`, true);
  }

  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const openaiKey = getToolSecret("OPENAI_API_KEY", vaultOpts)?.value;
  const falKey = getToolSecret("FAL_KEY", vaultOpts)?.value;
  const pref = typeof args.provider === "string" ? args.provider.toLowerCase() : "auto";
  const provider =
    pref === "openai"
      ? openaiKey
        ? "openai"
        : null
      : pref === "fal"
        ? falKey
          ? "fal"
          : null
        : openaiKey
          ? "openai"
          : falKey
            ? "fal"
            : null;

  if (!provider) {
    return makeTextResult(
      "No image generation provider configured. Store an optional key via `/tools set openai <KEY>` or `/tools set fal <FAL_KEY>`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const rawName = typeof args.filename === "string" ? args.filename.trim() : "";
  const safeBase =
    rawName
      .replace(/\.png$/i, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || `aeolus-img-${Date.now()}`;
  const outDir = opts.cwd ? join(opts.cwd, ".aeolus", "generated") : join(opts.dir ?? AEOLUS_DIR, "generated");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${safeBase}.png`);

  try {
    let bytes: Uint8Array;
    if (provider === "openai") {
      const sizeRaw = typeof args.size === "string" ? args.size.trim() : "1024x1024";
      const size = ["1024x1024", "1536x1024", "1024x1536"].includes(sizeRaw)
        ? sizeRaw
        : "1024x1024";
      const res = await fetchWithTimeout(fetchFn, "https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: "gpt-image-1", prompt, size, n: 1 }),
      }, 60_000);
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        return makeTextResult(`OpenAI image error (HTTP ${res.status}): ${txt.slice(0, 220)}`, true);
      }
      const data = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      const first = data.data?.[0];
      if (first?.b64_json) {
        bytes = new Uint8Array(Buffer.from(first.b64_json, "base64"));
      } else if (first?.url) {
        const chk = isPublicHttpUrl(first.url);
        if (!chk.ok) return makeTextResult(`Blocked unsafe image URL: ${chk.reason}`, true);
        const dl = await fetchWithTimeout(fetchFn, chk.url.toString(), { method: "GET" }, 30_000);
        if (!dl.ok) return makeTextResult(`Image download failed (HTTP ${dl.status}).`, true);
        bytes = new Uint8Array(await dl.arrayBuffer());
      } else {
        return makeTextResult("OpenAI returned no image payload.", true);
      }
    } else {
      const res = await fetchWithTimeout(fetchFn, "https://fal.run/fal-ai/flux/schnell", {
        method: "POST",
        headers: {
          Authorization: `Key ${falKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt, num_images: 1 }),
      }, 60_000);
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        return makeTextResult(`Fal.ai image error (HTTP ${res.status}): ${txt.slice(0, 220)}`, true);
      }
      const data = (await res.json()) as { images?: Array<{ url?: string }> };
      const imgUrl = data.images?.[0]?.url;
      if (!imgUrl) return makeTextResult("Fal.ai returned no image URL.", true);
      const chk = isPublicHttpUrl(imgUrl);
      if (!chk.ok) return makeTextResult(`Blocked unsafe image URL: ${chk.reason}`, true);
      const dl = await fetchWithTimeout(fetchFn, chk.url.toString(), { method: "GET" }, 30_000);
      if (!dl.ok) return makeTextResult(`Image download failed (HTTP ${dl.status}).`, true);
      bytes = new Uint8Array(await dl.arrayBuffer());
    }

    writeFileSync(outPath, bytes);
    return makeTextResult(
      [
        `🎨 Generated image via **${provider}** (${bytes.byteLength} bytes)`,
        `- Saved to: \`${outPath}\``,
        `- To send directly to the user on Telegram/PWA, emit: \`<aeolus-send-file path="${outPath}" />\``,
      ].join("\n"),
    );
  } catch (err) {
    return makeTextResult(
      `Image generation error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function runGithubTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const ghToken = getToolSecret("GITHUB_TOKEN", vaultOpts)?.value;
  const repo = typeof args.repo === "string" ? args.repo.trim() : "";
  if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return makeTextResult(
      "Error: `repo` in 'owner/name' format is required for aeolus_github (e.g. 'ousiaresearch/aeolus-agent').",
      true,
    );
  }
  if (!ghToken) {
    return makeTextResult(
      "GITHUB_TOKEN is not configured in the Tool Vault. Store it via `/tools set github <GITHUB_TOKEN>`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const action = typeof args.action === "string" ? args.action.toLowerCase() : "issues_list";
  const state = typeof args.state === "string" ? args.state.toLowerCase() : "open";
  const limit = Math.min(20, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 10));
  const headers: Record<string, string> = {
    Authorization: `Bearer ${ghToken}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "aeolus-mcp-tools",
    "Content-Type": "application/json",
  };

  try {
    if (action === "issue_create") {
      const title = typeof args.title === "string" ? args.title.trim() : "";
      const body = typeof args.body === "string" ? args.body.trim() : "";
      if (!title) return makeTextResult("Error: `title` is required for issue_create.", true);
      const res = await fetchWithTimeout(fetchFn, `https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title, ...(body ? { body } : {}) }),
      });
      if (!res.ok) return makeTextResult(`GitHub HTTP ${res.status}`, true);
      const created = (await res.json()) as { number?: number; title?: string; html_url?: string };
      return makeTextResult(
        `✓ Created GitHub issue #${created.number ?? "?"}: **${created.title ?? title}**\n${created.html_url ?? ""}`,
      );
    }

    if (action === "prs_list") {
      const res = await fetchWithTimeout(
        fetchFn,
        `https://api.github.com/repos/${repo}/pulls?state=${encodeURIComponent(state)}&per_page=${limit}`,
        { method: "GET", headers },
      );
      if (!res.ok) return makeTextResult(`GitHub HTTP ${res.status}`, true);
      const prs = (await res.json()) as Array<{ number: number; title: string; state: string; html_url: string; user?: { login?: string } }>;
      if (!prs.length) return makeTextResult(`No ${state} PRs in \`${repo}\`.`);
      return makeTextResult(
        [
          `🔀 **GitHub PRs (${repo}, ${state})**`,
          ...prs.map((p) => `- #${p.number} **${p.title}** (@${p.user?.login ?? "?"}) — ${p.html_url}`),
        ].join("\n"),
      );
    }

    if (action === "runs_list") {
      const res = await fetchWithTimeout(
        fetchFn,
        `https://api.github.com/repos/${repo}/actions/runs?per_page=${limit}`,
        { method: "GET", headers },
      );
      if (!res.ok) return makeTextResult(`GitHub HTTP ${res.status}`, true);
      const body = (await res.json()) as {
        workflow_runs?: Array<{ name?: string; status?: string; conclusion?: string; head_branch?: string; html_url?: string }>;
      };
      const runs = body.workflow_runs ?? [];
      if (!runs.length) return makeTextResult(`No recent GitHub Actions runs in \`${repo}\`.`);
      return makeTextResult(
        [
          `⚙ **GitHub Actions Runs (${repo})**`,
          ...runs.map(
            (r) =>
              `- **${r.name ?? "workflow"}** [${r.head_branch ?? "?"}]: \`${r.conclusion ?? r.status ?? "?"}\` — ${r.html_url ?? ""}`,
          ),
        ].join("\n"),
      );
    }

    const res = await fetchWithTimeout(
      fetchFn,
      `https://api.github.com/repos/${repo}/issues?state=${encodeURIComponent(state)}&per_page=${limit}`,
      { method: "GET", headers },
    );
    if (!res.ok) return makeTextResult(`GitHub HTTP ${res.status}`, true);
    const issues = (await res.json()) as Array<{ number: number; title: string; pull_request?: unknown; html_url: string }>;
    const pureIssues = issues.filter((i) => !i.pull_request);
    if (!pureIssues.length) return makeTextResult(`No ${state} issues in \`${repo}\`.`);
    return makeTextResult(
      [
        `📋 **GitHub Issues (${repo}, ${state})**`,
        ...pureIssues.map((i) => `- #${i.number} **${i.title}** — ${i.html_url}`),
      ].join("\n"),
    );
  } catch (err) {
    return makeTextResult(
      `GitHub tool error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

function resolveSafeNotePath(vaultRoot: string, relPath: string): string | null {
  const cleaned = relPath.trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0") || cleaned.includes("..")) return null;
  const normalized = cleaned.endsWith(".md") || cleaned.endsWith(".txt") ? cleaned : `${cleaned}.md`;
  const rootReal = existsSync(vaultRoot) ? realpathSync(vaultRoot) : resolve(vaultRoot);
  const target = resolve(rootReal, normalized);
  const rel = relative(rootReal, target);
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) return null;
  if (existsSync(target)) {
    const targetReal = realpathSync(target);
    const realRel = relative(rootReal, targetReal);
    if (!realRel || realRel.startsWith("..") || realRel.startsWith("/")) return null;
    return targetReal;
  }
  return target;
}

function walkNoteFiles(rootDir: string, maxFiles = 120): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    if (out.length >= maxFiles || !existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= maxFiles) return;
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name)) {
        out.push(full);
      }
    }
  };
  visit(rootDir);
  return out.sort();
}

function runNotesTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): McpToolCallResult {
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const customRoot =
    getToolSecret("NOTES_DIR", vaultOpts)?.value ??
    getToolSecret("OBSIDIAN_VAULT", vaultOpts)?.value;
  const rawVaultRoot = resolve(customRoot?.trim() || join(opts.dir ?? AEOLUS_DIR, "notes"));
  mkdirSync(rawVaultRoot, { recursive: true });
  const vaultRoot = realpathSync(rawVaultRoot);

  const action = typeof args.action === "string" ? args.action.toLowerCase() : "list";
  const relPath = typeof args.path === "string" ? args.path : "";
  const query = typeof args.query === "string" ? args.query.trim() : "";
  const content = typeof args.content === "string" ? args.content : "";

  if (action === "list") {
    const files = walkNoteFiles(vaultRoot, 60).map((f) => relative(vaultRoot, f));
    if (files.length === 0) {
      return makeTextResult(`📓 Notes vault (\`${vaultRoot}\`) is empty. Write your first note with action="write".`);
    }
    return makeTextResult(
      [`📓 **Notes Vault** (${files.length} file(s))`, ...files.map((f) => `- \`${f}\``)].join("\n"),
    );
  }

  if (action === "search") {
    if (!query) return makeTextResult("Error: `query` is required for notes search.", true);
    const qLower = query.toLowerCase();
    const hits: string[] = [];
    for (const file of walkNoteFiles(vaultRoot, 120)) {
      if (hits.length >= 12) break;
      try {
        if (statSync(file).size > 256_000) continue;
        const body = readFileSync(file, "utf8");
        const rel = relative(vaultRoot, file);
        const idx = body.toLowerCase().indexOf(qLower);
        if (idx >= 0 || rel.toLowerCase().includes(qLower)) {
          const snippet =
            idx >= 0
              ? body
                  .slice(Math.max(0, idx - 40), Math.min(body.length, idx + 100))
                  .replace(/\s+/g, " ")
                  .trim()
              : "(filename match)";
          hits.push(`- \`${rel}\`: ${snippet}`);
        }
      } catch {
        // skip unreadable file
      }
    }
    if (hits.length === 0) return makeTextResult(`No notes matching "${query}".`);
    return makeTextResult([`🔍 **Notes matching "${query}"**`, ...hits].join("\n"));
  }

  const target = resolveSafeNotePath(vaultRoot, relPath);
  if (!target) {
    return makeTextResult("Error: invalid or unsafe note `path` (must be relative inside the notes vault).", true);
  }

  if (action === "read") {
    if (!existsSync(target)) return makeTextResult(`Note \`${relative(vaultRoot, target)}\` not found.`, true);
    const body = readFileSync(target, "utf8").slice(0, 12_000);
    return makeTextResult(`📓 **${relative(vaultRoot, target)}**\n\n${body}`);
  }

  if (action === "write" || action === "append") {
    if (!content.trim()) return makeTextResult("Error: `content` is required for write/append.", true);
    const sec = scanPromptSecurity(content);
    if (!sec.safe) {
      return makeTextResult(`Note write blocked by security scan (${sec.findings.join(", ")}).`, true);
    }
    mkdirSync(dirname(target), { recursive: true });
    const safeBody = redactSecrets(content);
    if (action === "append" && existsSync(target)) {
      const prev = readFileSync(target, "utf8");
      const sep = prev.endsWith("\n") || !prev ? "" : "\n";
      writeFileSync(target, `${prev}${sep}${safeBody}\n`, "utf8");
    } else {
      writeFileSync(target, `${safeBody}\n`, "utf8");
    }
    return makeTextResult(
      `✓ ${action === "append" ? "Appended to" : "Saved"} note \`${relative(vaultRoot, target)}\`.`,
    );
  }

  return makeTextResult(`Unknown notes action "${action}". Use list, search, read, write, or append.`, true);
}

async function runNotifyChannelTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const message = typeof args.message === "string" ? args.message.trim() : "";
  if (!message) return makeTextResult("Error: `message` is required for aeolus_notify_channel.", true);
  const title = typeof args.title === "string" ? args.title.trim() : "";
  const channelPref = typeof args.channel === "string" ? args.channel.toLowerCase().trim() : "auto";

  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const discordUrl = getToolSecret("DISCORD_WEBHOOK_URL", vaultOpts)?.value;
  const slackUrl = getToolSecret("SLACK_WEBHOOK_URL", vaultOpts)?.value;
  const ntfyUrl = getToolSecret("NTFY_URL", vaultOpts)?.value;
  const ntfyToken = getToolSecret("NTFY_TOKEN", vaultOpts)?.value;
  const pushoverToken = getToolSecret("PUSHOVER_TOKEN", vaultOpts)?.value;
  const pushoverUser = getToolSecret("PUSHOVER_USER", vaultOpts)?.value;

  type NotifyTarget = "discord" | "slack" | "ntfy" | "pushover";
  let targetChannel: NotifyTarget | null = null;

  if (channelPref === "discord") {
    targetChannel = discordUrl ? "discord" : null;
  } else if (channelPref === "slack") {
    targetChannel = slackUrl ? "slack" : null;
  } else if (channelPref === "ntfy") {
    targetChannel = ntfyUrl ? "ntfy" : null;
  } else if (channelPref === "pushover") {
    if (pushoverToken && !pushoverUser) {
      return makeTextResult(
        "Pushover requires both PUSHOVER_TOKEN and PUSHOVER_USER. Set it via `/tools set PUSHOVER_USER <user_key>`.",
        true,
      );
    }
    targetChannel = pushoverToken && pushoverUser ? "pushover" : null;
  } else if (channelPref === "auto" || channelPref === "") {
    if (discordUrl) targetChannel = "discord";
    else if (slackUrl) targetChannel = "slack";
    else if (ntfyUrl) targetChannel = "ntfy";
    else if (pushoverToken && pushoverUser) targetChannel = "pushover";
  } else {
    return makeTextResult(
      `Unsupported channel "${channelPref}". Expected 'discord', 'slack', 'ntfy', 'pushover', or 'auto'.`,
      true,
    );
  }

  if (!targetChannel) {
    return makeTextResult(
      "No notification channel configured. Store one via `/tools set discord <URL>`, `/tools set slack <URL>`, `/tools set ntfy <TOPIC_URL>`, or `/tools set pushover <APP_TOKEN>` + `PUSHOVER_USER`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;

  if (targetChannel === "ntfy") {
    const urlCheck = validateSafeScrapeUrl(ntfyUrl!);
    if (!urlCheck.ok) {
      return makeTextResult(`Blocked invalid ntfy URL: ${urlCheck.reason}`, true);
    }
    const headers: Record<string, string> = {
      "Content-Type": "text/plain; charset=utf-8",
    };
    if (title) headers.Title = redactSecrets(title).replace(/[\r\n]+/g, " ").slice(0, 120);
    if (ntfyToken) headers.Authorization = `Bearer ${ntfyToken}`;
    const body = redactSecrets(message).slice(0, 4000);
    try {
      const res = await fetchWithTimeout(fetchFn, urlCheck.url.toString(), {
        method: "POST",
        headers,
        body,
      });
      if (!res.ok) return makeTextResult(`ntfy HTTP ${res.status}`, true);
      return makeTextResult("✓ Posted update to **ntfy**.");
    } catch (err) {
      return makeTextResult(
        `ntfy delivery error: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }
  }

  if (targetChannel === "pushover") {
    const payload: Record<string, string> = {
      token: pushoverToken!,
      user: pushoverUser!,
      message: redactSecrets(message).slice(0, 1024),
    };
    if (title) payload.title = redactSecrets(title).slice(0, 250);
    try {
      const res = await fetchWithTimeout(fetchFn, "https://api.pushover.net/1/messages.json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return makeTextResult(`Pushover HTTP ${res.status}`, true);
      return makeTextResult("✓ Posted update to **pushover**.");
    } catch (err) {
      return makeTextResult(
        `Pushover delivery error: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }
  }

  const rawUrl = targetChannel === "discord" ? discordUrl! : slackUrl!;
  const urlCheck = isPublicHttpUrl(rawUrl);
  if (!urlCheck.ok || urlCheck.url.protocol !== "https:") {
    return makeTextResult("Blocked invalid webhook URL (must be a public HTTPS URL).", true);
  }
  const host = urlCheck.url.hostname.toLowerCase();
  if (
    targetChannel === "discord" &&
    !(host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com"))
  ) {
    return makeTextResult("Discord webhook URL must point to discord.com.", true);
  }
  if (targetChannel === "slack" && host !== "hooks.slack.com") {
    return makeTextResult("Slack webhook URL must point to hooks.slack.com.", true);
  }

  const scrubbed = redactSecrets(title ? `**${title}**\n${message}` : message).slice(0, 1900);
  const payload = targetChannel === "discord" ? { content: scrubbed } : { text: scrubbed };

  try {
    const res = await fetchWithTimeout(fetchFn, urlCheck.url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return makeTextResult(`${targetChannel} webhook HTTP ${res.status}`, true);
    return makeTextResult(`✓ Posted update to **${targetChannel}**.`);
  } catch (err) {
    return makeTextResult(
      `Webhook delivery error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function runWeatherTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const location = typeof args.location === "string" ? args.location.trim() : "";
  if (!location) return makeTextResult("Error: `location` is required for aeolus_weather.", true);
  const units = typeof args.units === "string" && args.units.toLowerCase().startsWith("c")
    ? "celsius"
    : "fahrenheit";
  const unitSym = units === "celsius" ? "°C" : "°F";
  const fetchFn = opts.fetchFn ?? fetch;

  try {
    const geoRes = await fetchWithTimeout(
      fetchFn,
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`,
      { method: "GET" },
    );
    if (!geoRes.ok) return makeTextResult(`Weather geocoding failed (HTTP ${geoRes.status}).`, true);
    const geo = (await geoRes.json()) as {
      results?: Array<{ name: string; admin1?: string; country?: string; latitude: number; longitude: number }>;
    };
    const place = geo.results?.[0];
    if (!place) return makeTextResult(`Could not locate "${location}" for weather.`, true);

    const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=${units}&forecast_days=3&timezone=auto`;
    const wxRes = await fetchWithTimeout(fetchFn, wxUrl, { method: "GET" });
    if (!wxRes.ok) return makeTextResult(`Weather forecast failed (HTTP ${wxRes.status}).`, true);
    const wx = (await wxRes.json()) as {
      current?: { temperature_2m?: number; apparent_temperature?: number; wind_speed_10m?: number; weather_code?: number };
      daily?: { time?: string[]; temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: number[] };
    };
    const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
    const cur = wx.current;
    const lines = [
      `🌤 **Weather — ${label}**`,
      `- Now: **${cur?.temperature_2m ?? "?"}${unitSym}** (feels like ${cur?.apparent_temperature ?? "?"}${unitSym}, wind ${cur?.wind_speed_10m ?? "?"} km/h)`,
    ];
    const days = wx.daily?.time ?? [];
    for (let i = 0; i < Math.min(3, days.length); i++) {
      lines.push(
        `- ${days[i]}: ${wx.daily?.temperature_2m_min?.[i] ?? "?"}–${wx.daily?.temperature_2m_max?.[i] ?? "?"}${unitSym} (precip ${wx.daily?.precipitation_probability_max?.[i] ?? 0}%)`,
      );
    }
    return makeTextResult(lines.join("\n"));
  } catch (err) {
    return makeTextResult(
      `Weather error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function runRssTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
  if (!rawUrl) return makeTextResult("Error: `url` is required for aeolus_rss.", true);
  const check = isPublicHttpUrl(rawUrl);
  if (!check.ok) return makeTextResult(`Blocked RSS URL: ${check.reason}`, true);
  const limit = Math.min(20, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 8));
  const fetchFn = opts.fetchFn ?? fetch;

  try {
    const res = await fetchWithTimeout(fetchFn, check.url.toString(), {
      method: "GET",
      headers: { "User-Agent": "aeolus-mcp-tools/1.0" },
    });
    if (!res.ok) return makeTextResult(`RSS fetch failed (HTTP ${res.status}).`, true);
    const xml = (await res.text()).slice(0, 512_000);
    const items: Array<{ title: string; link: string; date?: string }> = [];

    const rssBlocks = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
    if (rssBlocks.length > 0) {
      for (const m of rssBlocks.slice(0, limit)) {
        const block = m[1] ?? "";
        const title = decodeXmlEntities(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "(untitled)");
        const link = decodeXmlEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? "");
        const date = decodeXmlEntities(block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "");
        items.push({ title, link, date });
      }
    } else {
      const atomBlocks = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
      for (const m of atomBlocks.slice(0, limit)) {
        const block = m[1] ?? "";
        const title = decodeXmlEntities(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "(untitled)");
        const link =
          block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1] ??
          decodeXmlEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? "");
        const date = decodeXmlEntities(
          block.match(/<(?:updated|published)[^>]*>([\s\S]*?)<\/(?:updated|published)>/i)?.[1] ?? "",
        );
        items.push({ title, link, date });
      }
    }

    if (items.length === 0) return makeTextResult(`No RSS/Atom entries found at \`${check.url.toString()}\`.`);
    return makeTextResult(
      [
        `📰 **Feed (${items.length} entries)** — \`${check.url.hostname}\``,
        ...items.map(
          (it, idx) =>
            `${idx + 1}. **${it.title.slice(0, 120)}**${it.date ? ` (${it.date.slice(0, 16)})` : ""}${it.link ? `\n   ${it.link}` : ""}`,
        ),
      ].join("\n"),
    );
  } catch (err) {
    return makeTextResult(
      `RSS error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface YouTubeTranscriptSegment {
  startSec: number;
  durationSec?: number;
  text: string;
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") {
    const candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID_RE.test(candidate) ? candidate : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    const vParam = parsed.searchParams.get("v");
    if (vParam && YOUTUBE_ID_RE.test(vParam)) return vParam;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v")) {
      const candidate = parts[1] ?? "";
      return YOUTUBE_ID_RE.test(candidate) ? candidate : null;
    }
  }
  return null;
}

function decodeHtmlEntities(raw: string): string {
  return raw.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec) {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
      }
      if (hex) {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
      }
      switch (named) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return " ";
        default:
          return match;
      }
    },
  );
}

export function parseYouTubeTranscriptXml(xml: string): YouTubeTranscriptSegment[] {
  const segments: YouTubeTranscriptSegment[] = [];
  // Format 1: <text start="1.23" dur="4.56">...</text>
  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let m: RegExpExecArray | null;
  while ((m = textTagRe.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const startMatch = attrs.match(/\bstart="([^"]+)"/i);
    const durMatch = attrs.match(/\bdur="([^"]+)"/i);
    const startSec = startMatch ? Number.parseFloat(startMatch[1]!) : 0;
    const durationSec = durMatch ? Number.parseFloat(durMatch[1]!) : undefined;
    const cleaned = decodeHtmlEntities(decodeHtmlEntities(m[2] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    segments.push({
      startSec: Number.isFinite(startSec) ? startSec : 0,
      ...(typeof durationSec === "number" && Number.isFinite(durationSec) ? { durationSec } : {}),
      text: cleaned,
    });
  }
  if (segments.length > 0) return segments;

  // Format 2 (timedtext srv3): <p t="1230" d="4560"><s>...</s></p>
  const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  while ((m = pTagRe.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const tMatch = attrs.match(/\bt="([^"]+)"/i);
    const dMatch = attrs.match(/\bd="([^"]+)"/i);
    const startMs = tMatch ? Number.parseFloat(tMatch[1]!) : 0;
    const durMs = dMatch ? Number.parseFloat(dMatch[1]!) : undefined;
    const cleaned = decodeHtmlEntities(decodeHtmlEntities(m[2] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    segments.push({
      startSec: Number.isFinite(startMs) ? startMs / 1000 : 0,
      ...(typeof durMs === "number" && Number.isFinite(durMs) ? { durationSec: durMs / 1000 } : {}),
      text: cleaned,
    });
  }
  return segments;
}

export function parseYouTubeTranscriptJson3(rawJson: string): YouTubeTranscriptSegment[] {
  let parsed: {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };
  try {
    parsed = JSON.parse(rawJson) as typeof parsed;
  } catch {
    return [];
  }
  const events = Array.isArray(parsed.events) ? parsed.events : [];
  const segments: YouTubeTranscriptSegment[] = [];
  for (const ev of events) {
    if (!Array.isArray(ev.segs) || ev.segs.length === 0) continue;
    const joined = ev.segs
      .map((s) => (typeof s.utf8 === "string" ? s.utf8 : ""))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (!joined) continue;
    const startSec = typeof ev.tStartMs === "number" && Number.isFinite(ev.tStartMs) ? ev.tStartMs / 1000 : 0;
    const durationSec =
      typeof ev.dDurationMs === "number" && Number.isFinite(ev.dDurationMs)
        ? ev.dDurationMs / 1000
        : undefined;
    segments.push({
      startSec,
      ...(typeof durationSec === "number" ? { durationSec } : {}),
      text: joined,
    });
  }
  return segments;
}

export function extractYtInitialPlayerResponse(html: string): Record<string, unknown> | null {
  const markerMatch = html.match(/(?:var\s+|window\[["']ytInitialPlayerResponse["']\]\s*=\s*|ytInitialPlayerResponse\s*=\s*)\{/);
  if (!markerMatch || markerMatch.index === undefined) return null;
  const start = markerMatch.index + markerMatch[0].length - 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const candidate = html.slice(start, i + 1);
        try {
          const parsed = JSON.parse(candidate) as unknown;
          return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

interface YouTubeCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string };
}

async function runYouTubeTranscriptTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    return makeTextResult(
      "Error: invalid YouTube URL or video ID. Provide a YouTube watch/youtu.be/shorts URL or 11-character video ID.",
      true,
    );
  }
  const lang = (typeof args.lang === "string" && args.lang.trim() ? args.lang.trim() : "en").toLowerCase();
  const maxChars = Math.min(
    50_000,
    Math.max(500, typeof args.maxChars === "number" ? Math.round(args.maxChars) : 18_000),
  );
  const fetchFn = opts.fetchFn ?? fetch;

  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}&hl=${encodeURIComponent(lang)}`;
    const pageRes = await fetchWithTimeout(fetchFn, watchUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": `${lang},en;q=0.9`,
      },
    });
    if (!pageRes.ok) {
      return makeTextResult(`YouTube watch page fetch failed: HTTP ${pageRes.status}`, true);
    }
    const html = await pageRes.text();
    const player = extractYtInitialPlayerResponse(html);
    if (!player) {
      return makeTextResult("Could not locate ytInitialPlayerResponse in YouTube watch page.", true);
    }

    const videoDetails = player.videoDetails as { title?: string } | undefined;
    const title = typeof videoDetails?.title === "string" ? videoDetails.title.trim() : "";
    const captions = player.captions as
      | { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeCaptionTrack[] } }
      | undefined;
    const tracks = captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(tracks) || tracks.length === 0) {
      return makeTextResult(`No caption tracks available for YouTube video "${videoId}".`, true);
    }

    const validTracks = tracks.filter((t) => typeof t.baseUrl === "string" && t.baseUrl.trim().length > 0);
    if (validTracks.length === 0) {
      return makeTextResult(`No downloadable caption track URLs found for "${videoId}".`, true);
    }

    const pickTrack = (): YouTubeCaptionTrack => {
      const exactManual = validTracks.find(
        (t) => t.languageCode?.toLowerCase() === lang && t.kind !== "asr",
      );
      if (exactManual) return exactManual;
      const exactAny = validTracks.find((t) => t.languageCode?.toLowerCase() === lang);
      if (exactAny) return exactAny;
      const prefix = validTracks.find((t) => t.languageCode?.toLowerCase().startsWith(`${lang}-`));
      if (prefix) return prefix;
      return validTracks[0]!;
    };

    const chosen = pickTrack();
    const trackBaseUrl = chosen.baseUrl!.trim();
    const trackCheck = validateSafeScrapeUrl(trackBaseUrl);
    if (!trackCheck.ok) {
      return makeTextResult(`Blocked unsafe caption track URL: ${trackCheck.reason}`, true);
    }

    const json3Url = new URL(trackCheck.url.toString());
    if (!json3Url.searchParams.has("fmt")) json3Url.searchParams.set("fmt", "json3");

    let segments: YouTubeTranscriptSegment[] = [];
    const capRes = await fetchWithTimeout(fetchFn, json3Url.toString(), { method: "GET" });
    if (capRes.ok) {
      const body = await capRes.text();
      if (body.trim().startsWith("{")) {
        segments = parseYouTubeTranscriptJson3(body);
      } else if (body.includes("<")) {
        segments = parseYouTubeTranscriptXml(body);
      }
    }

    if (segments.length === 0 && json3Url.toString() !== trackCheck.url.toString()) {
      const xmlRes = await fetchWithTimeout(fetchFn, trackCheck.url.toString(), { method: "GET" });
      if (xmlRes.ok) {
        const xmlBody = await xmlRes.text();
        segments = xmlBody.trim().startsWith("{")
          ? parseYouTubeTranscriptJson3(xmlBody)
          : parseYouTubeTranscriptXml(xmlBody);
      }
    }

    if (segments.length === 0) {
      return makeTextResult(`Caption track returned no readable transcript segments for "${videoId}".`, true);
    }

    const fullTranscript = segments.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
    const truncated = fullTranscript.length > maxChars;
    const transcript = truncated
      ? `${fullTranscript.slice(0, maxChars)}…`
      : fullTranscript;

    return makeTextResult(
      JSON.stringify(
        {
          videoId,
          title,
          language: chosen.languageCode || lang,
          segmentCount: segments.length,
          truncated,
          transcript,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    return makeTextResult(
      `YouTube transcript error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function runReadingListTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const providerPref = typeof args.provider === "string" ? args.provider.trim().toLowerCase() : "auto";
  const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "list";
  if (action !== "list" && action !== "search" && action !== "save") {
    return makeTextResult(`Error: unsupported action "${action}". Expected 'list', 'search', or 'save'.`, true);
  }
  const query = typeof args.query === "string" ? args.query.trim() : "";
  const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
  const title = typeof args.title === "string" ? args.title.trim() : "";
  const tags = Array.isArray(args.tags)
    ? args.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
    : [];
  const limit = Math.min(50, Math.max(1, typeof args.limit === "number" ? Math.round(args.limit) : 10));

  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const readwiseToken = getToolSecret("READWISE_TOKEN", vaultOpts)?.value;
  const raindropToken = getToolSecret("RAINDROP_TOKEN", vaultOpts)?.value;

  let provider: "readwise" | "raindrop" | null = null;
  if (providerPref === "readwise") {
    provider = readwiseToken ? "readwise" : null;
  } else if (providerPref === "raindrop") {
    provider = raindropToken ? "raindrop" : null;
  } else if (providerPref === "auto" || providerPref === "") {
    provider = readwiseToken ? "readwise" : raindropToken ? "raindrop" : null;
  } else {
    return makeTextResult(
      `Unsupported reading list provider "${providerPref}". Expected 'auto', 'readwise', or 'raindrop'.`,
      true,
    );
  }

  if (!provider) {
    return makeTextResult(
      "No reading list provider configured. Set one via `/tools set readwise <READWISE_TOKEN>` or `/tools set raindrop <RAINDROP_TOKEN>`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;

  try {
    if (provider === "readwise") {
      const headers = {
        Authorization: `Token ${readwiseToken!}`,
        "Content-Type": "application/json",
      };

      if (action === "save") {
        const urlCheck = validateSafeScrapeUrl(rawUrl);
        if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);
        const res = await fetchWithTimeout(fetchFn, "https://readwise.io/api/v3/save/", {
          method: "POST",
          headers,
          body: JSON.stringify({
            url: urlCheck.url.toString(),
            ...(title ? { title } : {}),
            ...(tags.length > 0 ? { tags } : {}),
          }),
        });
        if (!res.ok) return makeTextResult(`Readwise save failed: HTTP ${res.status}`, true);
        const data = (await res.json()) as { id?: string; url?: string };
        return makeTextResult(
          JSON.stringify(
            { provider: "readwise", action: "save", saved: true, id: data.id ?? "", url: data.url ?? urlCheck.url.toString() },
            null,
            2,
          ),
        );
      }

      if (action === "search" && !query) {
        return makeTextResult("Error: `query` is required when `action` is 'search'.", true);
      }

      const pageSize = action === "search" ? 50 : limit;
      const res = await fetchWithTimeout(fetchFn, `https://readwise.io/api/v3/list/?page_size=${pageSize}`, {
        method: "GET",
        headers,
      });
      if (!res.ok) return makeTextResult(`Readwise list failed: HTTP ${res.status}`, true);
      const data = (await res.json()) as {
        results?: Array<{
          id?: string;
          title?: string;
          url?: string;
          source_url?: string;
          author?: string;
          category?: string;
          summary?: string;
          tags?: Record<string, unknown> | string[];
        }>;
      };
      let items = Array.isArray(data.results) ? data.results : [];
      if (action === "search") {
        const needle = query.toLowerCase();
        items = items.filter((item) => {
          const tagList = Array.isArray(item.tags)
            ? item.tags.join(" ")
            : item.tags && typeof item.tags === "object"
              ? Object.keys(item.tags).join(" ")
              : "";
          const hay = `${item.title ?? ""} ${item.summary ?? ""} ${item.author ?? ""} ${item.url ?? ""} ${item.source_url ?? ""} ${tagList}`.toLowerCase();
          return hay.includes(needle);
        });
      }
      const sliced = items.slice(0, limit).map((item) => ({
        id: item.id ?? "",
        title: item.title ?? "",
        url: item.source_url || item.url || "",
        author: item.author ?? "",
        category: item.category ?? "",
        summary: (item.summary ?? "").slice(0, 280),
      }));
      return makeTextResult(
        JSON.stringify({ provider: "readwise", action, count: sliced.length, items: sliced }, null, 2),
      );
    }

    // provider === "raindrop"
    const headers = {
      Authorization: `Bearer ${raindropToken!}`,
      "Content-Type": "application/json",
    };

    if (action === "save") {
      const urlCheck = validateSafeScrapeUrl(rawUrl);
      if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);
      const res = await fetchWithTimeout(fetchFn, "https://api.raindrop.io/rest/v1/raindrop", {
        method: "POST",
        headers,
        body: JSON.stringify({
          link: urlCheck.url.toString(),
          ...(title ? { title } : {}),
          ...(tags.length > 0 ? { tags } : {}),
        }),
      });
      if (!res.ok) return makeTextResult(`Raindrop save failed: HTTP ${res.status}`, true);
      const data = (await res.json()) as { item?: { _id?: number | string; link?: string; title?: string } };
      return makeTextResult(
        JSON.stringify(
          {
            provider: "raindrop",
            action: "save",
            saved: true,
            id: String(data.item?._id ?? ""),
            url: data.item?.link ?? urlCheck.url.toString(),
            title: data.item?.title ?? title,
          },
          null,
          2,
        ),
      );
    }

    if (action === "search" && !query) {
      return makeTextResult("Error: `query` is required when `action` is 'search'.", true);
    }

    const params = new URLSearchParams({ perpage: String(limit) });
    if (action === "search") params.set("search", query);
    const res = await fetchWithTimeout(
      fetchFn,
      `https://api.raindrop.io/rest/v1/raindrops/0?${params.toString()}`,
      { method: "GET", headers },
    );
    if (!res.ok) return makeTextResult(`Raindrop ${action} failed: HTTP ${res.status}`, true);
    const data = (await res.json()) as {
      items?: Array<{
        _id?: number | string;
        title?: string;
        link?: string;
        excerpt?: string;
        tags?: string[];
        created?: string;
      }>;
    };
    const items = (Array.isArray(data.items) ? data.items : []).slice(0, limit).map((item) => ({
      id: String(item._id ?? ""),
      title: item.title ?? "",
      url: item.link ?? "",
      excerpt: (item.excerpt ?? "").slice(0, 280),
      tags: Array.isArray(item.tags) ? item.tags : [],
      created: item.created ?? "",
    }));
    return makeTextResult(
      JSON.stringify({ provider: "raindrop", action, count: items.length, items }, null, 2),
    );
  } catch (err) {
    return makeTextResult(
      `Reading list error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function runTodoistTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "list";
  if (action !== "list" && action !== "add" && action !== "complete") {
    return makeTextResult(`Error: unsupported action "${action}". Expected 'list', 'add', or 'complete'.`, true);
  }

  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const token = getToolSecret("TODOIST_API_TOKEN", vaultOpts)?.value;
  if (!token) {
    return makeTextResult(
      "TODOIST_API_TOKEN is not configured. Store one via `/tools set todoist <TODOIST_API_TOKEN>`.",
      true,
    );
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  try {
    if (action === "list") {
      const filter = typeof args.filter === "string" ? args.filter.trim() : "";
      const url = filter
        ? `https://api.todoist.com/rest/v2/tasks?filter=${encodeURIComponent(filter)}`
        : "https://api.todoist.com/rest/v2/tasks";
      const res = await fetchWithTimeout(fetchFn, url, { method: "GET", headers });
      if (!res.ok) return makeTextResult(`Todoist list failed: HTTP ${res.status}`, true);
      const data = (await res.json()) as Array<{
        id?: string;
        content?: string;
        priority?: number;
        due?: { string?: string; date?: string } | null;
        url?: string;
      }>;
      const tasks = (Array.isArray(data) ? data : []).map((t) => ({
        id: String(t.id ?? ""),
        content: t.content ?? "",
        priority: t.priority ?? 1,
        due: t.due?.string || t.due?.date || "",
        url: t.url ?? "",
      }));
      return makeTextResult(
        JSON.stringify({ provider: "todoist", action: "list", count: tasks.length, tasks }, null, 2),
      );
    }

    if (action === "add") {
      const content = typeof args.content === "string" ? args.content.trim() : "";
      if (!content) {
        return makeTextResult("Error: `content` is required when `action` is 'add'.", true);
      }
      const dueString = typeof args.due_string === "string" ? args.due_string.trim() : "";
      const priority =
        typeof args.priority === "number" && Number.isFinite(args.priority)
          ? Math.min(4, Math.max(1, Math.round(args.priority)))
          : undefined;
      const res = await fetchWithTimeout(fetchFn, "https://api.todoist.com/rest/v2/tasks", {
        method: "POST",
        headers,
        body: JSON.stringify({
          content,
          ...(dueString ? { due_string: dueString } : {}),
          ...(priority !== undefined ? { priority } : {}),
        }),
      });
      if (!res.ok) return makeTextResult(`Todoist add failed: HTTP ${res.status}`, true);
      const created = (await res.json()) as {
        id?: string;
        content?: string;
        priority?: number;
        due?: { string?: string; date?: string } | null;
        url?: string;
      };
      return makeTextResult(
        JSON.stringify(
          {
            provider: "todoist",
            action: "add",
            task: {
              id: String(created.id ?? ""),
              content: created.content ?? content,
              priority: created.priority ?? priority ?? 1,
              due: created.due?.string || created.due?.date || dueString,
              url: created.url ?? "",
            },
          },
          null,
          2,
        ),
      );
    }

    // action === "complete"
    const taskId = typeof args.task_id === "string" ? args.task_id.trim() : "";
    if (!taskId || !/^[A-Za-z0-9_-]{1,64}$/.test(taskId)) {
      return makeTextResult("Error: valid `task_id` is required when `action` is 'complete'.", true);
    }
    const res = await fetchWithTimeout(
      fetchFn,
      `https://api.todoist.com/rest/v2/tasks/${encodeURIComponent(taskId)}/close`,
      { method: "POST", headers },
    );
    if (!res.ok && res.status !== 204) {
      return makeTextResult(`Todoist complete failed: HTTP ${res.status}`, true);
    }
    return makeTextResult(
      JSON.stringify({ provider: "todoist", action: "complete", task_id: taskId, completed: true }, null, 2),
    );
  } catch (err) {
    return makeTextResult(
      `Todoist error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

export async function callAeolusMcpTool(
  name: string,
  rawArgs: Record<string, unknown> = {},
  opts: McpToolRuntimeOptions = {},
): Promise<McpToolCallResult> {
  switch (name) {
    case "aeolus_web_search":
      return runWebSearchTool(rawArgs, opts);
    case "aeolus_scrape_url":
      return runScrapeUrlTool(rawArgs, opts);
    case "aeolus_calendar_agenda": {
      const daysAhead = typeof rawArgs.daysAhead === "number" ? rawArgs.daysAhead : 3;
      const res = await fetchUpcomingCalendarAgenda({ ...opts, daysAhead });
      return res.ok ? makeTextResult(res.formatted) : makeTextResult(res.error, true);
    }
    case "aeolus_send_email":
      return runSendEmailTool(rawArgs, opts);
    case "aeolus_linear_issues":
      return runLinearIssuesTool(rawArgs, opts);
    case "aeolus_fleet_status": {
      const agents = listFleetProfiles({ cwd: opts.cwd, homeDir: opts.homeDir });
      return makeTextResult(formatFleetSummary(agents, { cwd: opts.cwd }));
    }
    case "aeolus_fleet_ask": {
      const profile = typeof rawArgs.profile === "string" ? rawArgs.profile.trim() : "";
      const task = typeof rawArgs.task === "string" ? rawArgs.task.trim() : "";
      const context = typeof rawArgs.context === "string" ? rawArgs.context.trim() : undefined;
      if (!profile || !task) {
        return makeTextResult("Error: both `profile` and `task` are required for aeolus_fleet_ask.", true);
      }
      const res = await runFleetRelay({
        targetProfile: profile,
        task,
        context,
        cwd: opts.cwd,
        homeDir: opts.homeDir,
        execFn: opts.fleetRelayExecFn,
      });
      return makeTextResult(res.message, !res.ok);
    }
    case "aeolus_fleet_council": {
      const question = typeof rawArgs.question === "string" ? rawArgs.question.trim() : "";
      const seats = Array.isArray(rawArgs.seats)
        ? rawArgs.seats.filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
        : undefined;
      const context = typeof rawArgs.context === "string" ? rawArgs.context.trim() : undefined;
      const skipSynthesis = Boolean(rawArgs.skipSynthesis);
      if (!question) {
        return makeTextResult("Error: `question` is required for aeolus_fleet_council.", true);
      }
      const res = await runFleetCouncil({
        question,
        seats: seats && seats.length > 0 ? seats : undefined,
        context,
        skipSynthesis,
        cwd: opts.cwd,
        homeDir: opts.homeDir,
        dir: opts.dir ?? AEOLUS_DIR,
        execFn: opts.fleetRelayExecFn,
      });
      return makeTextResult(res.message, !res.ok);
    }
    case "aeolus_daily_briefing": {
      const days = typeof rawArgs.days === "number" ? rawArgs.days : 1;
      const periodRaw = typeof rawArgs.period === "string" ? rawArgs.period.toLowerCase() : "";
      const period =
        periodRaw === "morning" || periodRaw === "afternoon" || periodRaw === "evening"
          ? periodRaw
          : undefined;
      const briefing = await buildDailyBriefing({
        dir: opts.dir ?? AEOLUS_DIR,
        homeDir: opts.homeDir,
        days,
        period,
        now: opts.now,
        includeQuota: false,
      });
      return makeTextResult(formatDailyBriefing(briefing));
    }
    case "aeolus_generate_image":
      return runGenerateImageTool(rawArgs, opts);
    case "aeolus_github":
      return runGithubTool(rawArgs, opts);
    case "aeolus_notes":
      return runNotesTool(rawArgs, opts);
    case "aeolus_notify_channel":
      return runNotifyChannelTool(rawArgs, opts);
    case "aeolus_remind": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const input = typeof rawArgs.input === "string" ? rawArgs.input.trim() : "";
      const id = typeof rawArgs.id === "string" ? rawArgs.id.trim() : "";
      const actionRaw =
        typeof rawArgs.action === "string"
          ? rawArgs.action.toLowerCase()
          : input
            ? "add"
            : "list";
      if (actionRaw === "list") {
        return makeTextResult(formatReminderList(dir, opts.now));
      }
      if (actionRaw === "cancel") {
        const res = cancelReminder(id || input, { dir });
        return makeTextResult(res.message, !res.ok);
      }
      if (actionRaw === "snooze") {
        const mins = typeof rawArgs.minutes === "number" ? rawArgs.minutes : 15;
        const res = snoozeReminder(id || input, mins, { dir, now: opts.now });
        return makeTextResult(res.message, !res.ok);
      }
      const created = addNaturalReminder(input, {
        dir,
        now: opts.now,
        voice: Boolean(rawArgs.voice),
      });
      if (!created.ok) return makeTextResult(created.error, true);
      const r = created.reminder;
      return makeTextResult(
        `⏰ Reminder set (\`${r.id}\`) — **${created.humanWhen}**${r.voice ? " · 🎙 voice" : ""}\n> ${r.text}`,
      );
    }
    case "aeolus_composio_apps": {
      const action = typeof rawArgs.action === "string" ? rawArgs.action.toLowerCase() : "list";
      const app = typeof rawArgs.app === "string" ? rawArgs.app.trim() : "";
      const cOpts = {
        dir: opts.dir ?? AEOLUS_DIR,
        rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
        fallbackToRoot: opts.fallbackToRoot,
        includeEnv: opts.includeEnv,
        env: opts.env,
        fetchFn: opts.fetchFn,
      };
      if (action === "connect") {
        const link = await createComposioConnectLink(app, cOpts);
        if (!link.ok) return makeTextResult(link.error, true);
        return makeTextResult(
          `🔗 Connect **${link.toolkit}** via Composio OAuth:\n${link.connectUrl}\n(Profile user: \`${link.userId}\`)`,
        );
      }
      const listed = await listComposioConnectedAccounts({ ...cOpts, toolkit: app || undefined });
      if (!listed.ok) return makeTextResult(listed.error, true);
      if (listed.accounts.length === 0) {
        return makeTextResult(
          `No Composio apps connected yet for \`${listed.userId}\`. Call aeolus_composio_apps with action="connect" and app="gmail" (or notion/googlecalendar/slack/spotify).`,
        );
      }
      return makeTextResult(
        [
          `🔌 **Composio Connected Apps** (\`${listed.userId}\`)`,
          ...listed.accounts.map((a) => `- **${a.toolkit}** [${a.status}] (\`${a.id}\`)`),
        ].join("\n"),
      );
    }
    case "aeolus_composio_search": {
      const res = await searchComposioTools(
        {
          toolkit: typeof rawArgs.toolkit === "string" ? rawArgs.toolkit : undefined,
          search: typeof rawArgs.search === "string" ? rawArgs.search : undefined,
          slug: typeof rawArgs.slug === "string" ? rawArgs.slug : undefined,
          limit: typeof rawArgs.limit === "number" ? rawArgs.limit : 10,
        },
        {
          dir: opts.dir ?? AEOLUS_DIR,
          rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
          fallbackToRoot: opts.fallbackToRoot,
          includeEnv: opts.includeEnv,
          env: opts.env,
          fetchFn: opts.fetchFn,
        },
      );
      if (!res.ok) return makeTextResult(res.error, true);
      if (res.tools.length === 0) return makeTextResult("No matching Composio tools found.");
      const lines = res.tools.map((t) => {
        const schemaNote =
          rawArgs.slug && t.inputParameters
            ? `\n  Schema: \`${JSON.stringify(t.inputParameters).slice(0, 900)}\``
            : "";
        return `- \`${t.slug}\` — ${t.description}${schemaNote}`;
      });
      return makeTextResult([`🔍 **Composio Tools (${res.tools.length})**`, ...lines].join("\n"));
    }
    case "aeolus_composio_exec": {
      const toolSlug = typeof rawArgs.toolSlug === "string" ? rawArgs.toolSlug.trim() : "";
      if (!toolSlug) return makeTextResult("Error: `toolSlug` is required for aeolus_composio_exec.", true);
      const argsObj =
        rawArgs.arguments && typeof rawArgs.arguments === "object" && !Array.isArray(rawArgs.arguments)
          ? (rawArgs.arguments as Record<string, unknown>)
          : {};
      const res = await executeComposioTool(
        {
          toolSlug,
          arguments: argsObj,
          connectedAccountId:
            typeof rawArgs.connectedAccountId === "string" ? rawArgs.connectedAccountId : undefined,
        },
        {
          dir: opts.dir ?? AEOLUS_DIR,
          rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
          fallbackToRoot: opts.fallbackToRoot,
          includeEnv: opts.includeEnv,
          env: opts.env,
          fetchFn: opts.fetchFn,
        },
      );
      return res.ok ? makeTextResult(res.formatted) : makeTextResult(res.error, true);
    }
    case "aeolus_weather":
      return runWeatherTool(rawArgs, opts);
    case "aeolus_rss":
      return runRssTool(rawArgs, opts);
    case "aeolus_projects":
      return makeTextResult(formatProjectList(opts.dir ?? AEOLUS_DIR, opts.cwd));
    case "aeolus_recall": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const action = typeof rawArgs.action === "string" ? rawArgs.action.trim().toLowerCase() : "search";
      if (action === "save") {
        const text = typeof rawArgs.text === "string" ? rawArgs.text.trim() : "";
        if (!text) return makeTextResult("Error: `text` is required for action='save'.", true);
        const title =
          typeof rawArgs.title === "string" && rawArgs.title.trim()
            ? rawArgs.title.trim()
            : text.replace(/\s+/g, " ").slice(0, 72);
        const res = ingestRecallText({ sourceType: "note", title, body: text, strictSecurity: true }, { dir });
        return res.ok
          ? makeTextResult(`Saved to Deep Recall [${res.id}] — ${res.title} (${res.chunks} chunks).`)
          : makeTextResult(res.error ?? "Failed to save note.", true);
      }
      if (action === "ingest_file") {
        const p = typeof rawArgs.path === "string" ? rawArgs.path.trim() : "";
        if (!p) return makeTextResult("Error: `path` is required for action='ingest_file'.", true);
        const res = ingestRecallFile(p, {
          dir,
          cwd: opts.cwd,
          title: typeof rawArgs.title === "string" ? rawArgs.title : undefined,
        });
        return res.ok
          ? makeTextResult(`Indexed file [${res.id}] — ${res.title} (${res.chunks ?? 0} chunks).`)
          : makeTextResult(res.error ?? "Failed to ingest file.", true);
      }
      if (action === "ingest_url") {
        const u = typeof rawArgs.url === "string" ? rawArgs.url.trim() : "";
        if (!u) return makeTextResult("Error: `url` is required for action='ingest_url'.", true);
        const res = await ingestRecallUrl(u, { dir, fetchFn: opts.fetchFn });
        return res.ok
          ? makeTextResult(`Indexed URL [${res.id}] — ${res.title} (${res.chunks ?? 0} chunks).`)
          : makeTextResult(res.error ?? "Failed to ingest URL.", true);
      }
      if (action === "sync") {
        const res = syncRecallSources({ dir, cwd: opts.cwd });
        return makeTextResult(
          `Deep Recall synced: ${res.indexed} indexed, ${res.skipped} unchanged (${res.totalItems} items / ${res.totalChunks} chunks).`,
        );
      }
      if (action === "stats" || action === "list" || action === "forget") {
        const cmdArg =
          action === "forget"
            ? `forget ${typeof rawArgs.id === "string" ? rawArgs.id.trim() : ""}`
            : action;
        const out = await applyRecallCommand(cmdArg, { dir, cwd: opts.cwd, fetchFn: opts.fetchFn });
        return makeTextResult(out.message, !out.ok);
      }
      const query = typeof rawArgs.query === "string" ? rawArgs.query.trim() : "";
      if (!query) return makeTextResult("Error: `query` is required for action='search'.", true);
      const limit = typeof rawArgs.limit === "number" ? rawArgs.limit : 6;
      const hits = searchRecallVault(query, { dir, limit });
      if (hits.length === 0) return makeTextResult(`No Deep Recall matches for "${query}".`);
      const formatted = hits.map(
        (h) => `- [${h.id}] ${h.title} (${h.sourceType} • ${new Date(h.updatedAt).toISOString().slice(0, 10)})\n  ${h.snippet}`,
      );
      return makeTextResult([`Deep Recall matches for "${query}" (${hits.length}):`, ...formatted].join("\n"));
    }
    case "aeolus_mission": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const action = typeof rawArgs.action === "string" ? rawArgs.action.trim().toLowerCase() : "list";
      const id = typeof rawArgs.id === "string" ? rawArgs.id.trim() : "";
      let cmdArg = "list";
      if (action === "start") {
        const goal = typeof rawArgs.goal === "string" ? rawArgs.goal.trim() : "";
        if (!goal) return makeTextResult("Error: `goal` is required for action='start'.", true);
        const flags: string[] = [];
        if (typeof rawArgs.maxSteps === "number") flags.push(`--steps ${Math.floor(rawArgs.maxSteps)}`);
        if (typeof rawArgs.intervalMinutes === "number") {
          flags.push(`--every ${Math.floor(rawArgs.intervalMinutes)}m`);
        }
        cmdArg = `start ${goal}${flags.length ? ` ${flags.join(" ")}` : ""}`;
      } else if (action === "reply") {
        const reply = typeof rawArgs.reply === "string" ? rawArgs.reply.trim() : "";
        cmdArg = `reply ${id} ${reply}`.trim();
      } else if (action !== "list") {
        cmdArg = `${action} ${id}`.trim();
      }
      const out = applyMissionCommand(cmdArg, { dir, cwd: opts.cwd });
      return makeTextResult(out.message, !out.ok);
    }
    case "aeolus_journal": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const action = typeof rawArgs.action === "string" ? rawArgs.action.trim().toLowerCase() : "today";
      const text = typeof rawArgs.text === "string" ? rawArgs.text.trim() : "";
      const cadence = rawArgs.cadence === "weekdays" ? "weekdays" : "daily";
      let cmdArg = "today";
      if (action === "week" || action === "streaks") cmdArg = action;
      else if (action === "add") cmdArg = `add ${text}`.trim();
      else if (action === "habit_add") cmdArg = `habit add ${text} ${cadence}`.trim();
      else if (action === "habit_done") cmdArg = `habit done ${text}`.trim();
      else if (action === "habit_rm") cmdArg = `habit rm ${text}`.trim();
      const out = applyJournalCommand(cmdArg, { dir });
      return makeTextResult(out.message, !out.ok);
    }
    case "aeolus_people": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const action = typeof rawArgs.action === "string" ? rawArgs.action.trim().toLowerCase() : "list";
      const name = typeof rawArgs.name === "string" ? rawArgs.name.trim() : "";
      const text = typeof rawArgs.text === "string" ? rawArgs.text.trim() : "";
      const rel = typeof rawArgs.relationship === "string" ? rawArgs.relationship.trim() : "";
      const due = typeof rawArgs.dueDate === "string" ? rawArgs.dueDate.trim() : "";
      let cmdArg = "list";
      if (action === "add") {
        cmdArg = `add ${name}${rel ? ` --rel ${rel}` : ""}${text ? ` --note ${text}` : ""}`.trim();
      } else if (action === "note") {
        cmdArg = `note ${name} ${text}`.trim();
      } else if (action === "promise" || action === "waiting") {
        cmdArg = `${action} ${name} ${text}${due ? ` --by ${due}` : ""}`.trim();
      } else if (action === "done" || action === "show" || action === "rm") {
        cmdArg = `${action} ${name}`.trim();
      }
      const out = applyPeopleCommand(cmdArg, { dir });
      return makeTextResult(out.message, !out.ok);
    }
    case "aeolus_browser": {
      const url = typeof rawArgs.url === "string" ? rawArgs.url.trim() : "";
      if (!url) return makeTextResult("Error: `url` is required for aeolus_browser.", true);
      const rawAction = typeof rawArgs.action === "string" ? rawArgs.action.trim().toLowerCase() : "screenshot";
      const action =
        rawAction === "inspect" || rawAction === "interact" ? rawAction : "screenshot";
      const res = await runBrowserAction(
        {
          action,
          url,
          allowLocalhost: rawArgs.allowLocalhost === true,
          fullPage: rawArgs.fullPage === true,
          width: typeof rawArgs.width === "number" ? rawArgs.width : undefined,
          height: typeof rawArgs.height === "number" ? rawArgs.height : undefined,
          waitMs: typeof rawArgs.waitMs === "number" ? rawArgs.waitMs : undefined,
          steps: Array.isArray(rawArgs.steps) ? (rawArgs.steps as BrowserInteractStep[]) : undefined,
        },
        { cwd: opts.cwd, dir: opts.dir ?? AEOLUS_DIR, env: opts.env },
      );
      if (!res.ok) return makeTextResult(`Browser error: ${res.error ?? "unknown"}`, true);
      const lines = [
        `🌐 **Browser ${action}**: ${res.title || "(untitled)"}`,
        `• URL: ${res.finalUrl ?? url}`,
        `• Console: ${res.consoleErrors.length} error(s), ${res.consoleWarnings.length} warning(s), ${res.exceptions.length} exception(s)`,
      ];
      if (res.stepResults?.length) lines.push(`• Steps: ${res.stepResults.join(" · ")}`);
      if (res.consoleErrors.length) lines.push(`• Errors: ${res.consoleErrors.slice(0, 4).join(" | ")}`);
      if (res.exceptions.length) lines.push(`• Exceptions: ${res.exceptions.slice(0, 3).join(" | ")}`);
      if (res.textPreview) lines.push(`\nPreview:\n${res.textPreview.slice(0, 800)}`);
      if (res.screenshotPath) {
        lines.push(
          `\nScreenshot saved at \`${res.screenshotPath}\`.`,
          `To send directly to the user on Telegram/Discord/PWA, emit: <aeolus-send-file path="${res.screenshotPath}" />`,
        );
      }
      return makeTextResult(lines.join("\n"));
    }
    case "aeolus_render": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const kind = typeof rawArgs.kind === "string" ? rawArgs.kind.trim().toLowerCase() : "card";
      const theme = resolveActiveVisualTheme(typeof rawArgs.theme === "string" ? rawArgs.theme : undefined);
      let html: string;
      if (kind === "briefing_card") {
        const brief = await buildDailyBriefing({ dir, includeQuota: true });
        html = buildBriefingCardHtml(brief, theme);
      } else if (kind === "diagram") {
        html = buildDiagramCardHtml(
          {
            title: typeof rawArgs.title === "string" && rawArgs.title.trim() ? rawArgs.title.trim() : "Architecture Diagram",
            subtitle: typeof rawArgs.subtitle === "string" ? rawArgs.subtitle : undefined,
            mermaidLike: typeof rawArgs.mermaidLike === "string" ? rawArgs.mermaidLike : undefined,
            nodes: Array.isArray(rawArgs.nodes) ? (rawArgs.nodes as DiagramNode[]) : undefined,
            edges: Array.isArray(rawArgs.edges) ? (rawArgs.edges as DiagramEdge[]) : undefined,
          },
          theme,
        );
      } else {
        const sections = Array.isArray(rawArgs.sections)
          ? (rawArgs.sections as VisualCardSection[])
          : [{ heading: "Summary", items: [typeof rawArgs.subtitle === "string" ? rawArgs.subtitle : "Rendered card"] }];
        html = buildSummaryCardHtml(
          {
            title: typeof rawArgs.title === "string" && rawArgs.title.trim() ? rawArgs.title.trim() : "Aeolus Card",
            subtitle: typeof rawArgs.subtitle === "string" ? rawArgs.subtitle : undefined,
            badges: Array.isArray(rawArgs.badges) ? rawArgs.badges.map(String) : undefined,
            sections,
          },
          theme,
        );
      }
      const rendered = await renderVisualCardToPng(html, { cwd: opts.cwd, dir, filenamePrefix: kind });
      if (!rendered.ok) return makeTextResult(`Render failed: ${rendered.error}`, true);
      return makeTextResult(
        [
          `🎨 Rendered ${kind} (${rendered.width}x${rendered.height} @2x, theme: ${theme.name}) → \`${rendered.path}\``,
          `To send inline to Telegram/Discord/PWA, emit: <aeolus-send-file path="${rendered.path}" />`,
        ].join("\n"),
      );
    }
    case "aeolus_flow": {
      const dir = opts.dir ?? AEOLUS_DIR;
      const args = typeof rawArgs.args === "string" ? rawArgs.args : "list";
      const out = applyFlowCommand(args, { dir });
      return makeTextResult(out.message, !out.ok);
    }
    case "aeolus_embody_compile": {
      const stateRaw = typeof rawArgs.state === "string" ? rawArgs.state.trim().toLowerCase() : "";
      if (!isSpriteActivityState(stateRaw)) {
        return makeTextResult(
          `Invalid state "${stateRaw}". Use one of: idle, thinking, working, listening, celebrating.`,
          true,
        );
      }
      const keysPath = typeof rawArgs.keysPath === "string" ? rawArgs.keysPath.trim() : "";
      if (!keysPath) {
        return makeTextResult("`keysPath` is required for aeolus_embody_compile.", true);
      }
      const inbetweensPath =
        typeof rawArgs.inbetweensPath === "string" && rawArgs.inbetweensPath.trim()
          ? rawArgs.inbetweensPath.trim()
          : undefined;
      const modeRaw = typeof rawArgs.mode === "string" ? rawArgs.mode.trim().toLowerCase() : "auto";
      const mode: EmbodyAlignMode =
        modeRaw === "grounded" || modeRaw === "jump_arc" ? modeRaw : "auto";
      try {
        const res = compileSpriteSheet({
          state: stateRaw,
          keysPath,
          inbetweensPath,
          profileDir: opts.dir ?? AEOLUS_DIR,
          mode,
          characterName: typeof rawArgs.characterName === "string" ? rawArgs.characterName.trim() : undefined,
          sigil: typeof rawArgs.sigil === "string" ? rawArgs.sigil.trim() : undefined,
          prefix: typeof rawArgs.prefix === "string" ? rawArgs.prefix.trim() : undefined,
          description: typeof rawArgs.description === "string" ? rawArgs.description.trim() : undefined,
        });
        return makeTextResult(
          [
            `✨ Compiled \`${res.state}\` (${res.frames} frames, ${(res.cycleMs / 1000).toFixed(2)}s cycle, ${res.tileWidth}x${res.tileHeight})`,
            `• GIF: \`${res.gifPath}\``,
            ...(res.mp4Path ? [`• MP4: \`${res.mp4Path}\``] : ["• MP4: skipped (ffmpeg not found; Telegram will use GIF)"]),
            `• Sheet: \`${res.sheetPath}\``,
            `• Manifest: \`${res.manifestPath}\``,
            `Preview inline via: <aeolus-send-file path="${res.gifPath}" />`,
          ].join("\n"),
        );
      } catch (err) {
        return makeTextResult(
          `Embody compile failed: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }
    }
    case "aeolus_youtube_transcript":
      return runYouTubeTranscriptTool(rawArgs, opts);
    case "aeolus_reading_list":
      return runReadingListTool(rawArgs, opts);
    case "aeolus_todoist":
      return runTodoistTool(rawArgs, opts);
    case "aeolus_vault_status":
      return makeTextResult(
        formatToolVaultSummary({
          dir: opts.dir ?? AEOLUS_DIR,
          rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
          fallbackToRoot: opts.fallbackToRoot,
          includeEnv: opts.includeEnv,
          env: opts.env,
        }),
      );
    default:
      return makeTextResult(`Unknown tool "${name}".`, true);
  }
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export async function renderAeolusMcpUiResource(
  uri: string,
  opts: McpToolRuntimeOptions = {},
): Promise<string | null> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const theme = resolveActiveVisualTheme();
  if (uri === "ui://aeolus/briefing") {
    const brief = await buildDailyBriefing({
      dir,
      now: opts.now,
      includeQuota: false,
    });
    return buildBriefingCardHtml(brief, theme);
  }
  if (uri === "ui://aeolus/missions") {
    const missions = listMissions(dir);
    const active = missions.filter((m) => m.status === "active" || m.status === "waiting_input");
    const done = missions.filter((m) => m.status === "completed");
    return buildSummaryCardHtml(
      {
        title: "Aeolus Autonomous Missions",
        subtitle: `${missions.length} total · ${active.length} active · ${done.length} completed`,
        badges: ["First-Party agy", "Disk Checkpointed", "Worktree-Ready"],
        sections: [
          {
            heading: "Active & Waiting",
            items:
              active.length > 0
                ? active.slice(0, 8).map(
                    (m) =>
                      `[${m.id}] ${m.title} (${m.currentStep}/${m.maxSteps})${m.worktreeBranch ? ` · ${m.worktreeBranch}` : ""}${m.remoteAgent ? " · ☁ remote" : ""}`,
                  )
                : ["No active missions — start one with /mission start <goal>"],
          },
          {
            heading: "Recent Completed",
            items:
              done.length > 0
                ? done.slice(0, 5).map((m) => `[${m.id}] ${m.title} (${m.currentStep} steps)`)
                : ["None yet"],
          },
        ],
      },
      theme,
    );
  }
  return null;
}

export async function handleMcpJsonRpcRequest(
  req: JsonRpcRequest,
  opts: McpToolRuntimeOptions = {},
): Promise<JsonRpcResponse | null> {
  const method = req.method ?? "";
  // Notifications (no `id`) receive no response per JSON-RPC 2.0
  if (req.id === undefined) {
    return null;
  }

  const id = req.id;

  if (method === "initialize") {
    const clientProto =
      typeof req.params?.protocolVersion === "string"
        ? req.params.protocolVersion
        : "2024-11-05";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: clientProto,
        capabilities: { tools: {}, resources: {} },
        serverInfo: {
          name: AEOLUS_MCP_SERVER_NAME,
          version: AEOLUS_MCP_SERVER_VERSION,
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "resources/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { resources: [...AEOLUS_MCP_UI_RESOURCES] },
    };
  }

  if (method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri.trim() : "";
    const html = await renderAeolusMcpUiResource(uri, opts);
    if (!html) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown UI resource URI: ${uri}` },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        contents: [
          {
            uri,
            mimeType: "text/html;profile=mcp-app",
            text: html,
          },
        ],
      },
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: listAeolusMcpTools() },
    };
  }

  if (method === "tools/call") {
    const name = typeof req.params?.name === "string" ? req.params.name : "";
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === "object"
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    const toolRes = await callAeolusMcpTool(name, toolArgs, opts);
    return {
      jsonrpc: "2.0",
      id,
      result: toolRes,
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

/**
 * Starts the newline-delimited JSON-RPC 2.0 MCP server on stdin/stdout.
 * Never writes anything non-JSON-RPC to stdout!
 */
export async function runAeolusMcpToolsServer(opts: McpToolRuntimeOptions = {}): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(line) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      };
      process.stdout.write(`${JSON.stringify(errResp)}\n`);
      continue;
    }
    let resp: JsonRpcResponse | null = null;
    try {
      resp = await handleMcpJsonRpcRequest(parsed, opts);
    } catch (err) {
      resp = {
        jsonrpc: "2.0",
        id: parsed.id ?? null,
        error: {
          code: -32603,
          message: redactSecrets(err instanceof Error ? err.message : String(err)),
        },
      };
    }
    if (resp) {
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    }
  }
}

/**
 * Computes the exact `agy mcp add` command array to register `aeolus-tools` natively with `agy`.
 */
export function buildRegisterMcpToolsCommand(opts?: {
  execPath?: string;
  scriptPath?: string;
  profile?: string;
}): string[] {
  const execPath = opts?.execPath ?? process.execPath;
  const profile = opts?.profile ?? getActiveProfile();
  const isBunRuntime = /(?:^|\/)bun(?:\.exe)?$/i.test(execPath);

  const serverArgs: string[] = [];
  if (isBunRuntime) {
    let resolvedScript = opts?.scriptPath;
    if (!resolvedScript) {
      try {
        const candidate = resolve(dirname(fileURLToPath(import.meta.url)), "..", "index.tsx");
        if (existsSync(candidate)) resolvedScript = candidate;
      } catch {
        // fallback below
      }
      if (!resolvedScript && process.argv[1] && /\.[cm]?[jt]sx?$/i.test(process.argv[1])) {
        resolvedScript = resolve(process.argv[1]);
      }
    }
    if (resolvedScript) {
      serverArgs.push("run", resolvedScript);
    }
  }
  if (profile && profile !== "default") {
    serverArgs.push("--profile", profile);
  }
  serverArgs.push("mcp-tools");

  return ["agy", "mcp", "add", "--type", "stdio", AEOLUS_MCP_SERVER_NAME, "--", execPath, ...serverArgs];
}

export async function installAeolusMcpToolsServer(opts?: {
  execPath?: string;
  scriptPath?: string;
  profile?: string;
  force?: boolean;
  homeDir?: string;
}): Promise<{ ok: boolean; command: string[]; message: string }> {
  const cmd = buildRegisterMcpToolsCommand(opts);
  const reg = probeAeolusMcpToolsRegistration(opts?.homeDir);
  if (reg.bundledInPlugin && !opts?.force) {
    return {
      ok: true,
      command: cmd,
      message: reg.duplicate
        ? `ℹ \`${AEOLUS_MCP_SERVER_NAME}\` is already bundled inside the \`aeolus-guard\` plugin (and a duplicate global entry exists — run \`aeolus doctor --fix\` or \`aeolus tools mcp-remove\` to deduplicate).`
        : `✓ \`${AEOLUS_MCP_SERVER_NAME}\` (${AEOLUS_MCP_TOOLS.length} tools) is already active via the bundled \`aeolus-guard\` plugin — skipping duplicate global registration.`,
    };
  }
  try {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      return {
        ok: false,
        command: cmd,
        message: `Failed to register \`${AEOLUS_MCP_SERVER_NAME}\` MCP server (exit ${exitCode}): ${(stderr || stdout).trim().slice(0, 220)}`,
      };
    }
    return {
      ok: true,
      command: cmd,
      message: `✓ Registered native \`${AEOLUS_MCP_SERVER_NAME}\` MCP server with \`agy\` (${AEOLUS_MCP_TOOLS.length} tools: Composio 250+ OAuth apps, web search, scrape, weather, RSS, calendar, email, linear, github, notes, image gen, discord/slack, reminders, briefing, projects, fleet status/ask/council, vault).`,
    };
  } catch (err) {
    return {
      ok: false,
      command: cmd,
      message: `Could not execute \`agy mcp add\`: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function removeAeolusMcpToolsServer(): Promise<{ ok: boolean; message: string }> {
  try {
    const proc = Bun.spawn(["agy", "mcp", "remove", AEOLUS_MCP_SERVER_NAME], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      return {
        ok: false,
        message: `Failed to remove \`${AEOLUS_MCP_SERVER_NAME}\`: ${(stderr || stdout).trim().slice(0, 200)}`,
      };
    }
    return { ok: true, message: `✓ Removed \`${AEOLUS_MCP_SERVER_NAME}\` MCP server from \`agy\`.` };
  } catch (err) {
    return {
      ok: false,
      message: `Could not execute \`agy mcp remove\`: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
