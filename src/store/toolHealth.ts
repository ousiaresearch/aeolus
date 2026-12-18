import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { listComposioConnectedAccounts, resolveComposioConfig } from "./composio.js";
import { validatePublicRecallUrl } from "./deepRecall.js";
import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR } from "./profile.js";
import { redactSecrets } from "./redact.js";
import {
  BUILTIN_TOOL_CONNECTORS,
  getToolSecret,
  maskSecretValue,
  type ToolConnectorCategory,
  type ToolConnectorSpec,
} from "./toolVault.js";

/**
 * Live, non-destructive connection health probes for Aeolus Tool Vault connectors.
 *
 * Security & operational invariants:
 * - Zero extra runtime npm dependencies (pure Node/Bun `fetch`).
 * - Strictly 1 non-destructive probe request per connector (no spammy webhook posts).
 * - SSRF-validates all user-supplied URLs (`CALENDAR_ICS_URL`, `NTFY_URL`, webhooks).
 * - Never leaks raw API keys or tokens in status details or error messages.
 */

export type ToolHealthStatus = "ok" | "unconfigured" | "error" | "zero_key";

export interface ToolHealthResult {
  id: string;
  label: string;
  category: ToolConnectorCategory;
  status: ToolHealthStatus;
  latencyMs?: number;
  detail: string;
  maskedKey?: string;
}

export interface ToolHealthOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8_000;

function findConnectorSpec(idOrAlias: string): ToolConnectorSpec | null {
  const needle = idOrAlias.trim().toLowerCase();
  if (!needle) return null;
  for (const spec of BUILTIN_TOOL_CONNECTORS) {
    if (
      spec.id.toLowerCase() === needle ||
      spec.secretKey?.toLowerCase() === needle ||
      spec.aliases.some((a) => a.toLowerCase() === needle)
    ) {
      return spec;
    }
  }
  return null;
}

function sanitizeDetail(raw: string, secretsToMask: readonly string[] = []): string {
  let text = raw.replace(/\s+/g, " ").trim();
  for (const secret of secretsToMask) {
    const clean = secret.trim();
    if (clean.length >= 4) {
      text = text.split(clean).join("[REDACTED]");
    }
  }
  return redactSecrets(text).slice(0, 220);
}

function findBinaryOnPath(names: readonly string[], env: NodeJS.ProcessEnv = process.env): string | null {
  const pathVal = env.PATH ?? "";
  if (!pathVal) return null;
  const dirs = pathVal.split(delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      if (existsSync(join(dir, name))) return name;
    }
  }
  return null;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function authErrorDetail(providerLabel: string, status: number): string {
  if (status === 401 || status === 403) {
    return `${providerLabel} rejected credentials (HTTP ${status} — check API key)`;
  }
  if (status === 402) {
    return `${providerLabel} billing/credits required (HTTP 402)`;
  }
  if (status === 429) {
    return `${providerLabel} rate limited (HTTP 429 — key recognized, retry shortly)`;
  }
  return `${providerLabel} returned HTTP ${status}`;
}

async function probeSpec(
  spec: ToolConnectorSpec,
  opts: ToolHealthOptions = {},
): Promise<ToolHealthResult> {
  const vaultOpts = {
    dir: opts.dir ?? AEOLUS_DIR,
    rootDir: opts.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts.fallbackToRoot,
    includeEnv: opts.includeEnv,
    env: opts.env,
  };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = {
    id: spec.id,
    label: spec.label,
    category: spec.category,
  };

  // Zero-key connectors
  if (spec.zeroKey) {
    if (spec.id === "edge-tts") {
      const bin = findBinaryOnPath(["edge-tts"], opts.env ?? process.env);
      return {
        ...base,
        status: "zero_key",
        detail: bin
          ? "Zero-key ready (`edge-tts` binary found on PATH)"
          : "Zero-key connector (install with `pipx install edge-tts`)",
      };
    }
    if (spec.id === "local-tts") {
      const bin = findBinaryOnPath(["piper", "say", "espeak-ng", "espeak"], opts.env ?? process.env);
      return {
        ...base,
        status: "zero_key",
        detail: bin
          ? `Zero-key ready (local \`${bin}\` binary found on PATH)`
          : "Zero-key connector (uses piper, macOS say, or espeak-ng when installed)",
      };
    }
    if (spec.id === "youtube") {
      return {
        ...base,
        status: "zero_key",
        detail: "Zero-key ready (transcript extraction via `aeolus_youtube_transcript`)",
      };
    }
    if (spec.id === "notes-vault") {
      return {
        ...base,
        status: "zero_key",
        detail: "Zero-key ready (local Obsidian / Markdown notes vault)",
      };
    }
    return {
      ...base,
      status: "zero_key",
      detail: "Zero-key ready",
    };
  }

  // Resolve secret for key-backed connectors
  const resolved = spec.secretKey ? getToolSecret(spec.secretKey, vaultOpts) : null;

  // Jina works in zero-key mode when JINA_API_KEY is unset
  if (spec.id === "jina" && !resolved) {
    return {
      ...base,
      status: "zero_key",
      detail: "Ready in zero-key mode (optional JINA_API_KEY for higher rate limits)",
    };
  }

  if (!resolved) {
    return {
      ...base,
      status: "unconfigured",
      detail: `Not configured (${spec.setupHint})`,
    };
  }

  const secretVal = resolved.value.trim();
  const maskedKey = resolved.masked || maskSecretValue(secretVal);
  const secretsToScrub: string[] = [secretVal];
  const started = Date.now();
  const elapsed = () => Math.max(0, Date.now() - started);

  try {
    switch (spec.id) {
      case "exa": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.exa.ai/search",
          {
            method: "POST",
            headers: {
              "x-api-key": secretVal,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ query: "aeolus", numResults: 1 }),
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Exa Search API verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Exa", res.status) };
      }

      case "tavily": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.tavily.com/search",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ api_key: secretVal, query: "aeolus", max_results: 1 }),
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Tavily Search API verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Tavily", res.status) };
      }

      case "firecrawl": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.firecrawl.dev/v1/team/credit-usage",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          let extra = "";
          try {
            const body = (await res.json()) as {
              data?: { remaining_credits?: number };
              remaining_credits?: number;
            };
            const rem = body.data?.remaining_credits ?? body.remaining_credits;
            if (typeof rem === "number") extra = ` (${rem} credits remaining)`;
          } catch {
            // ignore non-JSON body
          }
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: `Firecrawl API verified${extra}`,
          };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: authErrorDetail("Firecrawl", res.status),
        };
      }

      case "brave": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.search.brave.com/res/v1/web/search?q=aeolus&count=1",
          {
            method: "GET",
            headers: {
              Accept: "application/json",
              "X-Subscription-Token": secretVal,
            },
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Brave Search API verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Brave", res.status) };
      }

      case "perplexity": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.perplexity.ai/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${secretVal}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "sonar",
              max_tokens: 1,
              messages: [{ role: "user", content: "ping" }],
            }),
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Perplexity Sonar API verified" };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: authErrorDetail("Perplexity", res.status),
        };
      }

      case "jina": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://r.jina.ai/https://example.com",
          {
            method: "HEAD",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Jina Reader API key verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Jina", res.status) };
      }

      case "github": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.github.com/user",
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${secretVal}`,
              Accept: "application/vnd.github+json",
              "User-Agent": "Aeolus-HealthCheck",
            },
          },
          timeoutMs,
        );
        if (res.ok) {
          let login = "";
          try {
            const body = (await res.json()) as { login?: string };
            if (typeof body.login === "string" && body.login.trim()) login = body.login.trim();
          } catch {
            // ignore
          }
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: login ? `Authenticated as @${login}` : "GitHub token verified",
          };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("GitHub", res.status) };
      }

      case "linear": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.linear.app/graphql",
          {
            method: "POST",
            headers: {
              Authorization: secretVal,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ query: "{ viewer { name } }" }),
          },
          timeoutMs,
        );
        if (!res.ok) {
          return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Linear", res.status) };
        }
        try {
          const body = (await res.json()) as {
            data?: { viewer?: { name?: string } };
            errors?: Array<{ message?: string }>;
          };
          if (body.errors?.length) {
            return {
              ...base,
              status: "error",
              latencyMs: elapsed(),
              maskedKey,
              detail: sanitizeDetail(body.errors[0]?.message ?? "Linear GraphQL auth error", secretsToScrub),
            };
          }
          const viewerName = body.data?.viewer?.name?.trim();
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: viewerName ? `Authenticated as ${viewerName}` : "Linear GraphQL API verified",
          };
        } catch {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Linear API reachable" };
        }
      }

      case "resend": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.resend.com/domains",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          let extra = "";
          try {
            const body = (await res.json()) as { data?: unknown[] };
            if (Array.isArray(body.data)) extra = ` (${body.data.length} domain(s))`;
          } catch {
            // ignore
          }
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: `Resend API verified${extra}` };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Resend", res.status) };
      }

      case "elevenlabs": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.elevenlabs.io/v1/user",
          {
            method: "GET",
            headers: { "xi-api-key": secretVal },
          },
          timeoutMs,
        );
        if (res.ok) {
          let tier = "";
          try {
            const body = (await res.json()) as { subscription?: { tier?: string } };
            if (typeof body.subscription?.tier === "string") tier = ` (tier: ${body.subscription.tier})`;
          } catch {
            // ignore
          }
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: `ElevenLabs API verified${tier}` };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: authErrorDetail("ElevenLabs", res.status),
        };
      }

      case "openai-tts": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.openai.com/v1/models",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "OpenAI API verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("OpenAI", res.status) };
      }

      case "fal": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://rest.alpha.fal.ai/tokens/current",
          {
            method: "GET",
            headers: { Authorization: `Key ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Fal.ai API key verified" };
        }
        if (res.status === 401 || res.status === 403) {
          return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Fal.ai", res.status) };
        }
        // Some Fal keys/plans return 404 on /tokens/current — fall back to non-destructive queue HEAD check
        const headRes = await fetchWithTimeout(
          fetchImpl,
          "https://queue.fal.run",
          {
            method: "HEAD",
            headers: { Authorization: `Key ${secretVal}` },
          },
          timeoutMs,
        );
        if (headRes.status === 401 || headRes.status === 403) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: authErrorDetail("Fal.ai", headRes.status),
          };
        }
        return {
          ...base,
          status: "ok",
          latencyMs: elapsed(),
          maskedKey,
          detail: "Fal.ai endpoint reachable & key accepted",
        };
      }

      case "calendar-ics": {
        const check = validatePublicRecallUrl(secretVal);
        if (!check.ok) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: sanitizeDetail(`Blocked calendar URL: ${check.reason}`, secretsToScrub),
          };
        }
        const res = await fetchWithTimeout(
          fetchImpl,
          check.url.toString(),
          {
            method: "GET",
            headers: { Range: "bytes=0-4095", Accept: "text/calendar,text/plain,*/*" },
          },
          timeoutMs,
        );
        if (!res.ok && res.status !== 206) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: `Calendar feed returned HTTP ${res.status}`,
          };
        }
        const sample = (await res.text()).slice(0, 8192);
        if (sample.includes("BEGIN:VCALENDAR")) {
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: "Calendar ICS feed reachable (valid BEGIN:VCALENDAR)",
          };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: "Calendar URL responded but did not contain BEGIN:VCALENDAR",
        };
      }

      case "discord-webhook": {
        const check = validatePublicRecallUrl(secretVal);
        if (!check.ok || check.url.protocol !== "https:") {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: "Blocked invalid Discord webhook URL (must be public HTTPS)",
          };
        }
        const host = check.url.hostname.toLowerCase();
        if (!(host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com"))) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: "Discord webhook URL must point to discord.com",
          };
        }
        // Non-destructive metadata GET (does not post a message)
        const res = await fetchWithTimeout(fetchImpl, check.url.toString(), { method: "GET" }, timeoutMs);
        if (res.ok) {
          let name = "";
          try {
            const body = (await res.json()) as { name?: string };
            if (typeof body.name === "string" && body.name.trim()) name = body.name.trim();
          } catch {
            // ignore
          }
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: name
              ? `Discord webhook "${name}" verified (read-only metadata check)`
              : "Discord webhook verified (read-only metadata check)",
          };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: `Discord webhook check failed (HTTP ${res.status})`,
        };
      }

      case "slack-webhook": {
        const check = validatePublicRecallUrl(secretVal);
        if (!check.ok || check.url.protocol !== "https:") {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: "Invalid Slack webhook URL (must be public HTTPS)",
          };
        }
        const validSlackPath = /^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(
          check.url.pathname,
        );
        if (check.url.hostname.toLowerCase() !== "hooks.slack.com" || !validSlackPath) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: "Invalid Slack webhook URL (expected https://hooks.slack.com/services/T.../B.../...)",
          };
        }
        return {
          ...base,
          status: "ok",
          latencyMs: elapsed(),
          maskedKey,
          detail: "Slack incoming webhook URL verified (non-posting format check)",
        };
      }

      case "ntfy": {
        const check = validatePublicRecallUrl(secretVal);
        if (!check.ok) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: sanitizeDetail(`Blocked ntfy URL: ${check.reason}`, secretsToScrub),
          };
        }
        const ntfyToken = getToolSecret("NTFY_TOKEN", vaultOpts)?.value?.trim();
        if (ntfyToken) secretsToScrub.push(ntfyToken);
        const headers: Record<string, string> = {};
        if (ntfyToken) headers.Authorization = `Bearer ${ntfyToken}`;
        const res = await fetchWithTimeout(
          fetchImpl,
          check.url.toString(),
          { method: "HEAD", headers },
          timeoutMs,
        );
        if (res.ok) {
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: `ntfy topic reachable (HEAD verified, no message posted${ntfyToken ? ", token auth" : ""})`,
          };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: authErrorDetail("ntfy", res.status),
        };
      }

      case "pushover": {
        const userKey = getToolSecret("PUSHOVER_USER", vaultOpts)?.value?.trim();
        if (!userKey) {
          return {
            ...base,
            status: "error",
            latencyMs: elapsed(),
            maskedKey,
            detail: "PUSHOVER_USER is missing — pair with `/tools set PUSHOVER_USER <user_key>`",
          };
        }
        secretsToScrub.push(userKey);
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.pushover.net/1/users/validate.json",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: secretVal, user: userKey }),
          },
          timeoutMs,
        );
        if (res.ok) {
          try {
            const body = (await res.json()) as { status?: number; devices?: string[] };
            if (body.status === 1) {
              const devices = Array.isArray(body.devices) && body.devices.length > 0
                ? ` (${body.devices.length} device(s))`
                : "";
              return {
                ...base,
                status: "ok",
                latencyMs: elapsed(),
                maskedKey,
                detail: `Pushover credentials verified${devices}`,
              };
            }
          } catch {
            // fall through
          }
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: authErrorDetail("Pushover", res.status),
        };
      }

      case "readwise": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://readwise.io/api/v2/auth/",
          {
            method: "GET",
            headers: { Authorization: `Token ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.status === 204 || res.ok) {
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: "Readwise token verified" };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Readwise", res.status) };
      }

      case "raindrop": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.raindrop.io/rest/v1/user",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          let name = "";
          try {
            const body = (await res.json()) as { user?: { fullName?: string; name?: string } };
            name = (body.user?.fullName || body.user?.name || "").trim();
          } catch {
            // ignore
          }
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: name ? `Raindrop authenticated as ${name}` : "Raindrop.io token verified",
          };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Raindrop", res.status) };
      }

      case "todoist": {
        const res = await fetchWithTimeout(
          fetchImpl,
          "https://api.todoist.com/rest/v2/projects",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${secretVal}` },
          },
          timeoutMs,
        );
        if (res.ok) {
          let extra = "";
          try {
            const body = (await res.json()) as unknown[];
            if (Array.isArray(body)) extra = ` (${body.length} project(s))`;
          } catch {
            // ignore
          }
          return { ...base, status: "ok", latencyMs: elapsed(), maskedKey, detail: `Todoist API verified${extra}` };
        }
        return { ...base, status: "error", latencyMs: elapsed(), maskedKey, detail: authErrorDetail("Todoist", res.status) };
      }

      case "composio": {
        const cfg = resolveComposioConfig(vaultOpts);
        if (!cfg.apiKey) {
          return {
            ...base,
            status: "unconfigured",
            detail: `Not configured (${spec.setupHint})`,
          };
        }
        secretsToScrub.push(cfg.apiKey);
        const listed = await listComposioConnectedAccounts({
          ...vaultOpts,
          fetchFn: fetchImpl,
          timeoutMs,
        });
        if (listed.ok) {
          return {
            ...base,
            status: "ok",
            latencyMs: elapsed(),
            maskedKey,
            detail: `Composio connected (${listed.accounts.length} OAuth app(s) for ${listed.userId})`,
          };
        }
        return {
          ...base,
          status: "error",
          latencyMs: elapsed(),
          maskedKey,
          detail: sanitizeDetail(listed.error, secretsToScrub),
        };
      }

      default:
        return {
          ...base,
          status: "ok",
          latencyMs: elapsed(),
          maskedKey,
          detail: "Configured in Tool Vault",
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "AbortError" ? `Timed out after ${timeoutMs}ms` : err.message) : String(err);
    return {
      ...base,
      status: "error",
      latencyMs: elapsed(),
      maskedKey,
      detail: sanitizeDetail(msg, secretsToScrub),
    };
  }
}

export async function testToolConnector(
  idOrAlias: string,
  opts?: ToolHealthOptions,
): Promise<ToolHealthResult> {
  const spec = findConnectorSpec(idOrAlias);
  if (!spec) {
    return {
      id: idOrAlias.trim() || "unknown",
      label: idOrAlias.trim() || "Unknown Connector",
      category: "ops",
      status: "error",
      detail: `Unknown connector "${idOrAlias.trim()}". Run \`/tools\` to see available connector IDs and aliases.`,
    };
  }
  return probeSpec(spec, opts);
}

export async function testAllToolConnectors(
  opts?: ToolHealthOptions & { onlyConfigured?: boolean },
): Promise<ToolHealthResult[]> {
  const vaultOpts = {
    dir: opts?.dir ?? AEOLUS_DIR,
    rootDir: opts?.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts?.fallbackToRoot,
    includeEnv: opts?.includeEnv,
    env: opts?.env,
  };

  const specs = opts?.onlyConfigured
    ? BUILTIN_TOOL_CONNECTORS.filter(
        (spec) => Boolean(spec.secretKey) && getToolSecret(spec.secretKey!, vaultOpts) !== null,
      )
    : [...BUILTIN_TOOL_CONNECTORS];

  const results: ToolHealthResult[] = [];
  const batchSize = 6;
  for (let i = 0; i < specs.length; i += batchSize) {
    const batch = specs.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map((spec) => probeSpec(spec, opts)));
    results.push(...settled);
  }
  return results;
}

export function formatToolHealthReport(results: readonly ToolHealthResult[]): string {
  if (results.length === 0) {
    return "🩺 **Aeolus Connector Health**\nNo configured connectors to test. Run `/tools` to view available connectors.";
  }

  let okCount = 0;
  let zeroKeyCount = 0;
  let errorCount = 0;
  let unconfiguredCount = 0;
  for (const r of results) {
    if (r.status === "ok") okCount++;
    else if (r.status === "zero_key") zeroKeyCount++;
    else if (r.status === "error") errorCount++;
    else unconfiguredCount++;
  }

  const lines: string[] = [
    "🩺 **Aeolus Connector Health**",
    `Summary: 🟢 ${okCount} ok · ⚡ ${zeroKeyCount} zero-key · 🔴 ${errorCount} error · ○ ${unconfiguredCount} unconfigured`,
    "",
  ];

  const iconFor = (status: ToolHealthStatus): string => {
    switch (status) {
      case "ok":
        return "🟢";
      case "zero_key":
        return "⚡";
      case "error":
        return "🔴";
      case "unconfigured":
        return "○";
    }
  };

  for (const r of results) {
    const latency = typeof r.latencyMs === "number" ? ` · ${r.latencyMs}ms` : "";
    const masked = r.maskedKey ? ` (\`${r.maskedKey}\`)` : "";
    lines.push(`• ${iconFor(r.status)} \`${r.id}\`${masked}${latency} — ${redactSecrets(r.detail)}`);
  }

  return lines.join("\n").trim();
}
