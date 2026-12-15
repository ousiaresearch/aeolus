import { createInterface } from "node:readline";
import { AEOLUS_DIR } from "./discovery.js";
import { formatFleetSummary, listFleetProfiles } from "./fleet.js";
import { buildDailyBriefing, formatDailyBriefing } from "./briefing.js";
import { runFleetCouncil } from "./fleetCouncil.js";
import { runFleetRelay, type FleetRelayExecutor } from "./fleetRelay.js";
import { BASE_AEOLUS_DIR, getActiveProfile } from "./profile.js";
import { redactSecrets } from "./redact.js";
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
export const AEOLUS_MCP_SERVER_VERSION = "0.1.0-rc3";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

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
      "Search the web and research sources using your configured Aeolus Tool Vault key (auto-routes Exa -> Tavily -> Brave).",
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
          enum: ["auto", "exa", "tavily", "brave"],
          description: "Optional provider override (default: auto).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "aeolus_scrape_url",
    description:
      "Fetch a public http(s) URL as clean readable Markdown/text (uses Firecrawl when FIRECRAWL_API_KEY is configured, with a zero-key fallback).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http:// or https:// URL to fetch." },
        maxChars: {
          type: "number",
          description: "Maximum characters to return (default 8000, max 20000).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "aeolus_calendar_agenda",
    description:
      "Read upcoming events from your private CALENDAR_ICS_URL feed (zero-OAuth .ics calendar).",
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
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "aeolus_fleet_ask",
    description:
      "Delegate a scoped question or task to another Aeolus specialist profile on this host (e.g. ops -> engineer, companion -> game-playtester). Enforces hop limits, cycle detection, ESTOP guards, and secret-redacted attribution.",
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
    name: "aeolus_vault_status",
    description:
      "Check which optional BYO tooling connectors are configured in this profile's Tool Vault (masked, never exposes secrets).",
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
    host === "0.0.0.0" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("169.254.") ||
    host.startsWith("192.168.") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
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

  const order: Array<"exa" | "tavily" | "brave"> =
    pref === "exa" || pref === "tavily" || pref === "brave"
      ? [pref]
      : (["exa", "tavily", "brave"] as const).filter((p) =>
          p === "exa" ? Boolean(exaKey) : p === "tavily" ? Boolean(tavilyKey) : Boolean(braveKey),
        );

  if (order.length === 0) {
    return makeTextResult(
      "No search provider key is configured yet. Add one with `/tools set exa <key>`, `/tools set tavily <key>`, or `/tools set brave <key>`.",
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

async function runScrapeUrlTool(
  args: Record<string, unknown>,
  opts: McpToolRuntimeOptions,
): Promise<McpToolCallResult> {
  const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
  const urlCheck = isPublicHttpUrl(rawUrl);
  if (!urlCheck.ok) return makeTextResult(`Error: ${urlCheck.reason}`, true);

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
      // Fall through to zero-key direct fetch
    }
  }

  try {
    const res = await fetchWithTimeout(fetchFn, urlCheck.url.toString(), {
      method: "GET",
      headers: {
        "User-Agent": "Aeolus/0.1 (+https://github.com/ousiaresearch/aeolus)",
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
        capabilities: { tools: {} },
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
    const resp = await handleMcpJsonRpcRequest(parsed, opts);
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
  if (isBunRuntime && opts?.scriptPath) {
    serverArgs.push("run", opts.scriptPath);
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
}): Promise<{ ok: boolean; command: string[]; message: string }> {
  const cmd = buildRegisterMcpToolsCommand(opts);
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
      message: `✓ Registered native \`${AEOLUS_MCP_SERVER_NAME}\` MCP server with \`agy\` (${AEOLUS_MCP_TOOLS.length} tools: search, scrape, calendar, email, linear, fleet status/ask/council, daily briefing, vault).`,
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
