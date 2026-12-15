import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR, getActiveProfile } from "./profile.js";
import { redactSecrets } from "./redact.js";
import { getToolSecret } from "./toolVault.js";

/**
 * Native Zero-Dependency Composio v3 Integration (`src/store/composio.ts`).
 *
 * Unlocks 250+ OAuth apps (Gmail, Google Calendar, Notion, Slack, GitHub, Jira,
 * Spotify, Drive, HubSpot, etc.) with a single optional `COMPOSIO_API_KEY` stored
 * in the `0o600` Tool Vault — while keeping 100% of LLM reasoning on first-party
 * `agy` quota.
 *
 * Security invariants:
 * - Reads `COMPOSIO_API_KEY` directly from the `0o600` vault / env outside the LLM prompt.
 * - Strictly targets `https://backend.composio.dev/api/v3`.
 * - Scrubs all API responses through `redactSecrets`.
 */

export const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3";

export const POPULAR_COMPOSIO_TOOLKITS = [
  "gmail",
  "googlecalendar",
  "googledrive",
  "notion",
  "slack",
  "github",
  "linear",
  "discord",
  "spotify",
  "trello",
  "jira",
  "hubspot",
  "twitter",
  "reddit",
  "youtube",
  "asana",
  "figma",
  "airtable",
] as const;

const TOOLKIT_ALIASES: Record<string, string> = {
  gcal: "googlecalendar",
  calendar: "googlecalendar",
  "google-calendar": "googlecalendar",
  gdrive: "googledrive",
  drive: "googledrive",
  "google-drive": "googledrive",
  mail: "gmail",
  gh: "github",
  x: "twitter",
  yt: "youtube",
};

export interface ComposioRuntimeOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
  userId?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface ComposioConnectedAccount {
  id: string;
  toolkit: string;
  status: string;
  createdAt?: string;
}

export interface ComposioToolSummary {
  slug: string;
  name?: string;
  toolkit?: string;
  description: string;
  inputParameters?: Record<string, unknown>;
}

export interface ConnectCommandOutcome {
  ok: boolean;
  message: string;
  connectUrl?: string;
  mutated?: boolean;
}

export function normalizeToolkitSlug(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^@/, "");
  return TOOLKIT_ALIASES[cleaned] ?? cleaned.replace(/[^a-z0-9_-]/g, "");
}

export function resolveComposioConfig(opts: ComposioRuntimeOptions = {}): {
  apiKey?: string;
  userId: string;
} {
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const apiKey = getToolSecret("COMPOSIO_API_KEY", vaultOpts)?.value?.trim();
  const configuredUser =
    opts.userId?.trim() || getToolSecret("COMPOSIO_USER_ID", vaultOpts)?.value?.trim();
  const profile = getActiveProfile() ?? "default";
  return {
    apiKey: apiKey || undefined,
    userId: configuredUser || `aeolus-${profile}`,
  };
}

async function composioFetch(
  path: string,
  init: RequestInit,
  apiKey: string,
  opts: ComposioRuntimeOptions = {},
): Promise<Response> {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    return await fetchFn(`${COMPOSIO_API_BASE}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function extractErrorDetail(raw: string, status: number): string {
  try {
    const parsed = JSON.parse(raw) as { message?: string; error?: { message?: string } | string };
    const msg =
      typeof parsed.message === "string"
        ? parsed.message
        : typeof parsed.error === "string"
          ? parsed.error
          : parsed.error?.message;
    if (msg) return redactSecrets(msg).slice(0, 220);
  } catch {
    // ignore parse error
  }
  return redactSecrets(raw.trim()).slice(0, 220) || `HTTP ${status}`;
}

export async function listComposioConnectedAccounts(
  opts: ComposioRuntimeOptions & { toolkit?: string } = {},
): Promise<
  | { ok: true; userId: string; accounts: ComposioConnectedAccount[] }
  | { ok: false; error: string }
> {
  const { apiKey, userId } = resolveComposioConfig(opts);
  if (!apiKey) {
    return {
      ok: false,
      error:
        "COMPOSIO_API_KEY is not configured. Get a free key at app.composio.dev and run `/tools set composio <KEY>`.",
    };
  }
  const params = new URLSearchParams({ user_ids: userId, limit: "50" });
  if (opts.toolkit) params.set("toolkit_slugs", normalizeToolkitSlug(opts.toolkit));
  try {
    const res = await composioFetch(`/connected_accounts?${params.toString()}`, { method: "GET" }, apiKey, opts);
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `Composio error (HTTP ${res.status}): ${extractErrorDetail(text, res.status)}` };
    }
    const body = JSON.parse(text) as {
      items?: Array<{
        id?: string;
        status?: string;
        created_at?: string;
        toolkit?: { slug?: string } | string;
        appName?: string;
      }>;
    };
    const items = Array.isArray(body.items) ? body.items : [];
    const accounts: ComposioConnectedAccount[] = items.map((it) => ({
      id: String(it.id ?? ""),
      toolkit:
        typeof it.toolkit === "string"
          ? it.toolkit
          : it.toolkit?.slug ?? it.appName ?? "unknown",
      status: String(it.status ?? "UNKNOWN"),
      createdAt: it.created_at,
    }));
    return { ok: true, userId, accounts };
  } catch (err) {
    return { ok: false, error: `Composio request failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function createComposioConnectLink(
  rawToolkit: string,
  opts: ComposioRuntimeOptions & { redirectUrl?: string } = {},
): Promise<
  | { ok: true; toolkit: string; connectUrl: string; sessionId: string; authConfigId: string; userId: string }
  | { ok: false; error: string }
> {
  const toolkit = normalizeToolkitSlug(rawToolkit);
  if (!toolkit) {
    return { ok: false, error: "Please specify an app slug (e.g. `gmail`, `notion`, `googlecalendar`, `slack`)." };
  }
  const { apiKey, userId } = resolveComposioConfig(opts);
  if (!apiKey) {
    return {
      ok: false,
      error:
        "COMPOSIO_API_KEY is not configured. Get a free key at app.composio.dev and run `/tools set composio <KEY>`.",
    };
  }

  try {
    // 1. Find an existing Auth Config for this toolkit
    let authConfigId = "";
    const listRes = await composioFetch(
      `/auth_configs?toolkit_slug=${encodeURIComponent(toolkit)}`,
      { method: "GET" },
      apiKey,
      opts,
    );
    if (listRes.ok) {
      const listJson = (await listRes.json()) as {
        items?: Array<{ id?: string; status?: string; toolkit?: { slug?: string } }>;
      };
      const match = (listJson.items ?? []).find(
        (c) => c.id && (!c.status || c.status.toUpperCase() === "ENABLED" || c.status.toUpperCase() === "ACTIVE"),
      );
      if (match?.id) authConfigId = match.id;
    }

    // 2. If none exists, create a Composio-managed OAuth config automatically
    if (!authConfigId) {
      const createRes = await composioFetch(
        "/auth_configs",
        {
          method: "POST",
          body: JSON.stringify({
            toolkit: { slug: toolkit },
            auth_config: {
              type: "use_composio_managed_auth",
              name: `Aeolus ${toolkit}`,
            },
          }),
        },
        apiKey,
        opts,
      );
      const createTxt = await createRes.text();
      if (!createRes.ok) {
        return {
          ok: false,
          error: `Could not initialize Composio auth config for \`${toolkit}\` (${extractErrorDetail(createTxt, createRes.status)}).`,
        };
      }
      const created = JSON.parse(createTxt) as {
        id?: string;
        auth_config?: { id?: string };
      };
      authConfigId = created.auth_config?.id ?? created.id ?? "";
      if (!authConfigId) {
        return { ok: false, error: `Composio returned no auth_config id for \`${toolkit}\`.` };
      }
    }

    // 3. Mint a hosted Connect Link for this profile's user_id
    const linkPayload: Record<string, unknown> = {
      auth_config_id: authConfigId,
      user_id: userId,
    };
    if (opts.redirectUrl?.trim()) linkPayload.redirect_url = opts.redirectUrl.trim();

    const linkRes = await composioFetch(
      "/connected_accounts/link",
      {
        method: "POST",
        body: JSON.stringify(linkPayload),
      },
      apiKey,
      opts,
    );
    const linkTxt = await linkRes.text();
    if (!linkRes.ok) {
      return {
        ok: false,
        error: `Failed to create connect link for \`${toolkit}\` (${extractErrorDetail(linkTxt, linkRes.status)}).`,
      };
    }
    const linkJson = JSON.parse(linkTxt) as {
      id?: string;
      redirect_url?: string;
      redirectUrl?: string;
    };
    const connectUrl = linkJson.redirect_url ?? linkJson.redirectUrl ?? "";
    if (!connectUrl) {
      return { ok: false, error: `Composio returned no redirect_url for \`${toolkit}\`.` };
    }
    return {
      ok: true,
      toolkit,
      connectUrl,
      sessionId: String(linkJson.id ?? ""),
      authConfigId,
      userId,
    };
  } catch (err) {
    return { ok: false, error: `Composio connect failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function disconnectComposioAccount(
  accountIdOrToolkit: string,
  opts: ComposioRuntimeOptions = {},
): Promise<{ ok: boolean; message: string }> {
  const { apiKey } = resolveComposioConfig(opts);
  if (!apiKey) {
    return { ok: false, message: "COMPOSIO_API_KEY is not configured." };
  }
  const needle = accountIdOrToolkit.trim();
  if (!needle) return { ok: false, message: "Specify an app slug or connected account ID to disconnect." };

  let targetId = needle;
  if (!needle.startsWith("ca_")) {
    const listed = await listComposioConnectedAccounts({ ...opts, toolkit: needle });
    if (!listed.ok) return { ok: false, message: listed.error };
    const found = listed.accounts.find((a) => a.status.toUpperCase() === "ACTIVE") ?? listed.accounts[0];
    if (!found) return { ok: false, message: `No connected Composio account found for \`${needle}\`.` };
    targetId = found.id;
  }

  try {
    const res = await composioFetch(
      `/connected_accounts/${encodeURIComponent(targetId)}`,
      { method: "DELETE" },
      apiKey,
      opts,
    );
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, message: `Disconnect failed (${extractErrorDetail(txt, res.status)}).` };
    }
    return { ok: true, message: `🔌 Disconnected Composio account \`${targetId}\`.` };
  } catch (err) {
    return { ok: false, message: `Disconnect error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function searchComposioTools(
  query: { toolkit?: string; search?: string; slug?: string; limit?: number },
  opts: ComposioRuntimeOptions = {},
): Promise<{ ok: true; tools: ComposioToolSummary[] } | { ok: false; error: string }> {
  const { apiKey } = resolveComposioConfig(opts);
  if (!apiKey) {
    return {
      ok: false,
      error: "COMPOSIO_API_KEY is not configured. Run `/tools set composio <KEY>` first.",
    };
  }

  try {
    if (query.slug?.trim()) {
      const slug = query.slug.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,96}$/.test(slug)) {
        return { ok: false, error: `Invalid Composio tool slug "${query.slug}".` };
      }
      const res = await composioFetch(`/tools/${encodeURIComponent(slug)}`, { method: "GET" }, apiKey, opts);
      const txt = await res.text();
      if (!res.ok) {
        return { ok: false, error: `Tool lookup failed (${extractErrorDetail(txt, res.status)}).` };
      }
      const it = JSON.parse(txt) as {
        slug?: string;
        name?: string;
        description?: string;
        toolkit?: { slug?: string };
        input_parameters?: Record<string, unknown>;
      };
      return {
        ok: true,
        tools: [
          {
            slug: it.slug ?? slug,
            name: it.name,
            toolkit: it.toolkit?.slug,
            description: it.description ?? "",
            inputParameters: it.input_parameters,
          },
        ],
      };
    }

    const params = new URLSearchParams();
    if (query.toolkit?.trim()) params.set("toolkit_slug", normalizeToolkitSlug(query.toolkit));
    if (query.search?.trim()) params.set("search", query.search.trim());
    params.set("limit", String(Math.min(25, Math.max(1, Math.round(query.limit ?? 12)))));

    const res = await composioFetch(`/tools?${params.toString()}`, { method: "GET" }, apiKey, opts);
    const txt = await res.text();
    if (!res.ok) {
      return { ok: false, error: `Composio tools search failed (${extractErrorDetail(txt, res.status)}).` };
    }
    const body = JSON.parse(txt) as {
      items?: Array<{
        slug?: string;
        name?: string;
        description?: string;
        toolkit?: { slug?: string };
        input_parameters?: Record<string, unknown>;
      }>;
    };
    const tools: ComposioToolSummary[] = (body.items ?? []).map((it) => ({
      slug: String(it.slug ?? ""),
      name: it.name,
      toolkit: it.toolkit?.slug,
      description: String(it.description ?? "").slice(0, 180),
      inputParameters: it.input_parameters,
    }));
    return { ok: true, tools };
  } catch (err) {
    return { ok: false, error: `Composio tools search error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function executeComposioTool(
  input: {
    toolSlug: string;
    arguments?: Record<string, unknown>;
    connectedAccountId?: string;
  },
  opts: ComposioRuntimeOptions = {},
): Promise<{ ok: true; data: unknown; formatted: string } | { ok: false; error: string }> {
  const { apiKey, userId } = resolveComposioConfig(opts);
  if (!apiKey) {
    return {
      ok: false,
      error: "COMPOSIO_API_KEY is not configured. Run `/tools set composio <KEY>` first.",
    };
  }
  const slug = input.toolSlug.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,96}$/.test(slug)) {
    return { ok: false, error: `Invalid Composio tool slug "${input.toolSlug}".` };
  }

  const bodyPayload: Record<string, unknown> = {
    user_id: userId,
    arguments: input.arguments ?? {},
  };
  if (input.connectedAccountId?.trim()) {
    bodyPayload.connected_account_id = input.connectedAccountId.trim();
  }

  try {
    const res = await composioFetch(
      `/tools/execute/${encodeURIComponent(slug)}`,
      {
        method: "POST",
        body: JSON.stringify(bodyPayload),
      },
      apiKey,
      opts,
    );
    const txt = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        error: `Composio execute \`${slug}\` failed (${extractErrorDetail(txt, res.status)}).`,
      };
    }
    let parsed: unknown = txt;
    try {
      parsed = JSON.parse(txt);
    } catch {
      // keep raw string
    }
    const obj = parsed as { successful?: boolean; error?: string; data?: unknown };
    if (obj && obj.successful === false) {
      return {
        ok: false,
        error: `Composio tool \`${slug}\` returned error: ${redactSecrets(String(obj.error ?? "failed")).slice(0, 260)}`,
      };
    }
    const payload = obj && "data" in obj ? obj.data : parsed;
    const rawStr = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
    const safe = redactSecrets(rawStr ?? "").slice(0, 6_000);
    return {
      ok: true,
      data: payload,
      formatted: `🔌 **Composio \`${slug}\`**\n\`\`\`json\n${safe}\n\`\`\``,
    };
  } catch (err) {
    return { ok: false, error: `Composio execute error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Unified `/connect` & `aeolus connect` command handler.
 */
export async function applyConnectCommand(
  rawArgs: string,
  opts: ComposioRuntimeOptions = {},
): Promise<ConnectCommandOutcome> {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "").toLowerCase();

  if (sub === "help" || sub === "--help" || sub === "-h") {
    return {
      ok: true,
      message: [
        "🔌 **Composio App Connections (250+ OAuth Apps)**",
        "- Setup once: `/tools set composio <COMPOSIO_API_KEY>` (get a free key at `app.composio.dev`)",
        "- `/connect` — list connected apps for this profile",
        "- `/connect <app>` — generate a 1-click OAuth link (e.g. `/connect gmail`, `/connect notion`, `/connect gcal`, `/connect slack`, `/connect spotify`)",
        "- `/connect search <app> [query]` — inspect available Composio actions for an app",
        "- `/connect disconnect <app|id>` — revoke a connected account",
      ].join("\n"),
    };
  }

  if (!sub || sub === "list" || sub === "ls" || sub === "status") {
    const cfg = resolveComposioConfig(opts);
    if (!cfg.apiKey) {
      return {
        ok: true,
        message: [
          "🔌 **Composio App Hub** — not configured yet",
          "- Connect **250+ OAuth apps** (Gmail, Google Calendar, Notion, Slack, Spotify, Drive, Jira, HubSpot…) with one key while keeping 100% of AI reasoning on first-party `agy` quota.",
          "- Step 1: `/tools set composio <COMPOSIO_API_KEY>` (free tier at `app.composio.dev`)",
          "- Step 2: `/connect gmail` or `/connect notion` for a 1-click OAuth link",
        ].join("\n"),
      };
    }
    const res = await listComposioConnectedAccounts(opts);
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    const lines = [`🔌 **Connected Apps via Composio** (user \`${res.userId}\`)`];
    if (res.accounts.length === 0) {
      lines.push(
        "- No apps connected yet.",
        `- Try \`/connect gmail\`, \`/connect googlecalendar\`, \`/connect notion\`, or \`/connect slack\`.`,
      );
    } else {
      for (const acc of res.accounts) {
        const icon = acc.status.toUpperCase() === "ACTIVE" ? "🟢" : "🟡";
        lines.push(`- ${icon} **${acc.toolkit}** — \`${acc.status}\` (\`${acc.id}\`)`);
      }
      lines.push("", "_Connect another app with `/connect <app>` or revoke with `/connect disconnect <app>`._");
    }
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "disconnect" || sub === "revoke" || sub === "rm" || sub === "remove") {
    const target = tokens[1] ?? "";
    const res = await disconnectComposioAccount(target, opts);
    return { ok: res.ok, message: res.message, mutated: res.ok };
  }

  if (sub === "search" || sub === "tools") {
    const app = tokens[1];
    const query = tokens.slice(2).join(" ").trim();
    const res = await searchComposioTools({ toolkit: app, search: query || undefined, limit: 12 }, opts);
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    if (res.tools.length === 0) {
      return { ok: true, message: `No Composio tools found for \`${app ?? query}\`.` };
    }
    const lines = [`🔍 **Composio Actions${app ? ` (${normalizeToolkitSlug(app)})` : ""}**`];
    for (const t of res.tools) {
      lines.push(`- \`${t.slug}\` — ${t.description.slice(0, 110)}`);
    }
    return { ok: true, message: lines.join("\n") };
  }

  // Default: treat first argument as app slug to connect!
  const link = await createComposioConnectLink(sub, opts);
  if (!link.ok) return { ok: false, message: `⚠ ${link.error}` };
  return {
    ok: true,
    connectUrl: link.connectUrl,
    mutated: true,
    message: [
      `🔗 **Connect \`${link.toolkit}\`** (profile user \`${link.userId}\`)`,
      `Tap to authorize via Composio OAuth:`,
      `${link.connectUrl}`,
      "",
      "_Once approved, your Aeolus agent can immediately search & run actions on this app via `aeolus-tools` MCP._",
    ].join("\n"),
  };
}
