import { createInterface } from "node:readline";
import { AEOLUS_DIR } from "./discovery.js";
import {
  loadMcpHub,
  validateMcpEndpointUrl,
  validateMcpServerId,
  type McpHubServerEntry,
} from "./mcpHub.js";
import { BASE_AEOLUS_DIR } from "./profile.js";
import { redactSecrets } from "./redact.js";
import { getToolSecret } from "./toolVault.js";

/**
 * Secret-Vault MCP Proxy Runtime (`src/store/mcpProxy.ts`).
 *
 * Executed as `aeolus [--profile <name>] mcp-proxy <serverId>` by `agy`.
 * - Resolves Tool Vault secrets at runtime outside `mcp_config.json` and LLM prompts.
 * - For `stdio` servers: spawns the target MCP binary with injected env vars / secret args
 *   and inherits stdio transparently.
 * - For `http` servers: bridges stdio newline-delimited JSON-RPC <-> HTTPS Streamable HTTP
 *   MCP endpoints (supporting both `application/json` and `text/event-stream` SSE responses
 *   plus `Mcp-Session-Id` propagation).
 */

export interface McpProxyVaultOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
}

export type ResolvedMcpProxySecrets =
  | {
      ok: true;
      env: Record<string, string>;
      headers: Record<string, string>;
      extraArgs: string[];
    }
  | {
      ok: false;
      missing: string[];
      error: string;
    };

export interface HttpMcpForwardOptions {
  sessionId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HttpMcpForwardResult {
  ok: boolean;
  status: number;
  sessionId?: string;
  messages: unknown[];
  error?: string;
}

export interface RunMcpProxyOptions extends McpProxyVaultOptions {
  stdin?: ReadableStream<Uint8Array>;
  stdout?: WritableStream<Uint8Array>;
  stderr?: WritableStream<Uint8Array>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isArgFlagPresent(args: readonly string[] | undefined, argFlag: string | undefined): boolean {
  if (!argFlag || !args || args.length === 0) return false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === argFlag && i + 1 < args.length && args[i + 1]!.trim().length > 0) {
      return true;
    }
    if (a.startsWith(`${argFlag}=`) && a.length > argFlag.length + 1) {
      return true;
    }
  }
  return false;
}

function scrubHeaderValues(text: string, headers: Record<string, string>): string {
  let out = text;
  const secretsToScrub: string[] = [];
  for (const val of Object.values(headers)) {
    const trimmed = val.trim();
    if (trimmed.length >= 4) {
      secretsToScrub.push(trimmed);
      // Also scrub token portion after common prefixes like `Bearer ` or `Token `
      const spaceIdx = trimmed.indexOf(" ");
      if (spaceIdx > 0) {
        const tail = trimmed.slice(spaceIdx + 1).trim();
        if (tail.length >= 4) secretsToScrub.push(tail);
      }
    }
  }
  // Scrub longest values first to avoid partial remnants
  secretsToScrub.sort((a, b) => b.length - a.length);
  for (const secret of secretsToScrub) {
    if (out.includes(secret)) {
      out = out.split(secret).join("[REDACTED:MCP_SECRET]");
    }
  }
  return redactSecrets(out);
}

/**
 * Resolves all configured Tool Vault secrets for a hub server entry.
 * Fails closed when any required secret is missing or malformed.
 */
export function resolveMcpProxySecrets(
  entry: McpHubServerEntry,
  vaultOpts?: McpProxyVaultOptions,
): ResolvedMcpProxySecrets {
  const lookupOpts = {
    dir: vaultOpts?.dir ?? AEOLUS_DIR,
    rootDir: vaultOpts?.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: vaultOpts?.fallbackToRoot,
    includeEnv: vaultOpts?.includeEnv,
    env: vaultOpts?.env,
  };

  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const extraArgs: string[] = [];
  const missingSet = new Set<string>();

  for (const spec of entry.envSecrets ?? []) {
    const satisfiedByArg = isArgFlagPresent(entry.args, spec.argFlag);
    const resolved = getToolSecret(spec.vaultKey, lookupOpts);
    if (!resolved) {
      if (spec.required !== false && !satisfiedByArg) {
        missingSet.add(spec.vaultKey);
      }
      continue;
    }
    if (/[\r\n\0]/.test(resolved.value)) {
      return {
        ok: false,
        missing: [],
        error: `Secret ${spec.vaultKey} for MCP server "${entry.id}" contains invalid control characters.`,
      };
    }
    env[spec.env] = resolved.value;
    if (spec.argFlag && !satisfiedByArg) {
      extraArgs.push(spec.argFlag, resolved.value);
    } else if (spec.appendAsArg) {
      extraArgs.push(resolved.value);
    }
  }

  for (const spec of entry.headerSecrets ?? []) {
    const resolved = getToolSecret(spec.vaultKey, lookupOpts);
    if (!resolved) {
      if (spec.required !== false) {
        missingSet.add(spec.vaultKey);
      }
      continue;
    }
    if (/[\r\n\0]/.test(resolved.value)) {
      return {
        ok: false,
        missing: [],
        error: `Secret ${spec.vaultKey} for MCP server "${entry.id}" contains invalid header characters.`,
      };
    }
    headers[spec.header] = `${spec.prefix ?? ""}${resolved.value}`;
  }

  const missing = Array.from(missingSet);
  if (missing.length > 0) {
    return {
      ok: false,
      missing,
      error: `Missing required Tool Vault secret(s) for MCP server "${entry.id}": ${missing.join(", ")}. Set them with: ${missing.map((k) => `aeolus tools set ${k} <value>`).join(" && ")}`,
    };
  }

  return { ok: true, env, headers, extraArgs };
}

/**
 * Extracts JSON-RPC messages from a `text/event-stream` SSE payload.
 */
function parseSseJsonRpcMessages(sseText: string): unknown[] {
  const messages: unknown[] = [];
  const lines = sseText.split(/\r?\n/);
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    dataLines = [];
    if (!raw || raw === "[DONE]") return;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      messages.push(...parsed);
    } else {
      messages.push(parsed);
    }
  };

  for (const line of lines) {
    if (line === "") {
      flushEvent();
      continue;
    }
    if (line.startsWith(":")) {
      // SSE comment / keepalive
      continue;
    }
    if (line.startsWith("data:")) {
      const value = line.slice("data:".length);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  flushEvent();
  return messages;
}

/**
 * Forwards a single JSON-RPC payload to a remote/loopback Streamable HTTP MCP server.
 * Supports `application/json`, `text/event-stream` SSE, `202`/`204` notifications, and `Mcp-Session-Id`.
 * Never leaks injected header secrets in error messages.
 */
export async function forwardHttpMcpJsonRpc(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  opts?: HttpMcpForwardOptions,
): Promise<HttpMcpForwardResult> {
  const urlCheck = validateMcpEndpointUrl(url);
  if (!urlCheck.ok) {
    return {
      ok: false,
      status: 0,
      sessionId: opts?.sessionId,
      messages: [],
      error: urlCheck.error,
    };
  }

  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  for (const [k, v] of Object.entries(headers)) {
    if (/[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) {
      return {
        ok: false,
        status: 0,
        sessionId: opts?.sessionId,
        messages: [],
        error: `Refused to send malformed HTTP header "${k}".`,
      };
    }
    reqHeaders[k] = v;
  }
  if (opts?.sessionId) {
    reqHeaders["Mcp-Session-Id"] = opts.sessionId;
  }

  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const fetchFn = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 60_000;

  let controller: AbortController | undefined;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let signal = opts?.signal;
  if (!signal && timeoutMs > 0) {
    controller = new AbortController();
    signal = controller.signal;
    timeoutHandle = setTimeout(() => controller?.abort(), timeoutMs);
  }

  try {
    const response = await fetchFn(urlCheck.url, {
      method: "POST",
      headers: reqHeaders,
      body,
      ...(signal ? { signal } : {}),
    });

    const nextSessionId = response.headers.get("mcp-session-id") ?? opts?.sessionId;

    if (response.status === 202 || response.status === 204) {
      return {
        ok: true,
        status: response.status,
        sessionId: nextSessionId,
        messages: [],
      };
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const text = await response.text();

    if (!response.ok) {
      const safeExcerpt = scrubHeaderValues(text.trim().slice(0, 400), headers);
      return {
        ok: false,
        status: response.status,
        sessionId: nextSessionId,
        messages: [],
        error: `HTTP MCP endpoint returned ${response.status} ${response.statusText}${safeExcerpt ? `: ${safeExcerpt}` : ""}`,
      };
    }

    if (!text.trim()) {
      return {
        ok: true,
        status: response.status,
        sessionId: nextSessionId,
        messages: [],
      };
    }

    if (contentType.includes("text/event-stream")) {
      const messages = parseSseJsonRpcMessages(text);
      return {
        ok: true,
        status: response.status,
        sessionId: nextSessionId,
        messages,
      };
    }

    const parsed = JSON.parse(text) as unknown;
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    return {
      ok: true,
      status: response.status,
      sessionId: nextSessionId,
      messages,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 0,
      sessionId: opts?.sessionId,
      messages: [],
      error: `HTTP MCP request failed: ${scrubHeaderValues(rawMsg, headers)}`,
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

async function* iterateStreamLines(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, "");
        buffer = buffer.slice(newlineIdx + 1);
        yield line;
        newlineIdx = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      yield buffer.replace(/\r$/, "");
    }
  } finally {
    reader.releaseLock();
  }
}

async function* iterateProcessStdinLines(): AsyncGenerator<string, void, void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      yield line;
    }
  } finally {
    rl.close();
  }
}

function createLineWriter(stream?: WritableStream<Uint8Array>, fallback: NodeJS.WriteStream = process.stdout) {
  const encoder = new TextEncoder();
  const writer = stream ? stream.getWriter() : null;
  return {
    async write(text: string): Promise<void> {
      if (writer) {
        await writer.write(encoder.encode(text));
      } else {
        fallback.write(text);
      }
    },
    async close(): Promise<void> {
      if (writer) {
        try {
          await writer.close();
        } catch {
          writer.releaseLock();
        }
      }
    },
  };
}

/**
 * Runs the Aeolus MCP secret-vault proxy for a single configured hub server.
 * Returns the process exit code (0 on clean shutdown, non-zero on error/misconfiguration).
 */
export async function runAeolusMcpProxy(
  serverId: string,
  opts?: RunMcpProxyOptions,
): Promise<number> {
  const errOut = createLineWriter(opts?.stderr, process.stderr);
  const writeDiag = async (msg: string) => {
    await errOut.write(`[aeolus mcp-proxy] ${redactSecrets(msg)}\n`);
  };

  try {
    const idCheck = validateMcpServerId(serverId);
    if (!idCheck.ok) {
      await writeDiag(idCheck.error);
      return 1;
    }

    const hub = loadMcpHub(opts?.dir ?? AEOLUS_DIR);
    const entry = hub.servers[idCheck.id];
    if (!entry) {
      await writeDiag(
        `MCP server "${idCheck.id}" is not registered in this profile's MCP Hub. Run \`aeolus mcp list\` to inspect installed servers.`,
      );
      return 1;
    }

    if (!entry.enabled) {
      await writeDiag(
        `MCP server "${idCheck.id}" is disabled. Re-enable with \`aeolus mcp enable ${idCheck.id}\`.`,
      );
      return 1;
    }

    const resolved = resolveMcpProxySecrets(entry, opts);
    if (!resolved.ok) {
      await writeDiag(resolved.error);
      return 1;
    }

    if (entry.transport === "stdio") {
      if (!entry.command) {
        await writeDiag(`MCP server "${idCheck.id}" is missing a stdio command.`);
        return 1;
      }
      const argv = [entry.command, ...(entry.args ?? []), ...resolved.extraArgs];
      const childEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(opts?.env ?? process.env)) {
        if (typeof v === "string") childEnv[k] = v;
      }
      for (const [k, v] of Object.entries(resolved.env)) {
        childEnv[k] = v;
      }

      const proc = Bun.spawn(argv, {
        env: childEnv,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });

      const onSigInt = () => {
        try {
          proc.kill("SIGINT");
        } catch {
          // child already exited
        }
      };
      const onSigTerm = () => {
        try {
          proc.kill("SIGTERM");
        } catch {
          // child already exited
        }
      };
      process.on("SIGINT", onSigInt);
      process.on("SIGTERM", onSigTerm);
      try {
        const exitCode = await proc.exited;
        return typeof exitCode === "number" ? exitCode : 1;
      } finally {
        process.off("SIGINT", onSigInt);
        process.off("SIGTERM", onSigTerm);
      }
    }

    // HTTP Streamable MCP <-> stdio NDJSON bridge
    const urlCheck = validateMcpEndpointUrl(entry.url ?? "");
    if (!urlCheck.ok) {
      await writeDiag(urlCheck.error);
      return 1;
    }

    const out = createLineWriter(opts?.stdout, process.stdout);
    let sessionId: string | undefined;
    const lineSource = opts?.stdin ? iterateStreamLines(opts.stdin) : iterateProcessStdinLines();

    try {
      for await (const rawLine of lineSource) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;

        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          await writeDiag(`Malformed JSON-RPC frame on stdin for "${idCheck.id}".`);
          await out.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Parse error" },
            })}\n`,
          );
          continue;
        }

        const reqId =
          parsed && typeof parsed === "object" && !Array.isArray(parsed) && "id" in parsed
            ? (parsed as { id: unknown }).id
            : undefined;

        const forwarded = await forwardHttpMcpJsonRpc(
          urlCheck.url,
          resolved.headers,
          parsed,
          {
            sessionId,
            fetchImpl: opts?.fetchImpl,
            timeoutMs: opts?.timeoutMs,
          },
        );

        if (forwarded.sessionId) {
          sessionId = forwarded.sessionId;
        }

        if (forwarded.ok) {
          for (const msg of forwarded.messages) {
            await out.write(`${JSON.stringify(msg)}\n`);
          }
        } else {
          const safeErr = scrubHeaderValues(forwarded.error ?? "Upstream MCP request failed", resolved.headers);
          await writeDiag(safeErr);
          if (reqId !== undefined) {
            await out.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: reqId,
                error: { code: -32000, message: safeErr },
              })}\n`,
            );
          }
        }
      }
      return 0;
    } finally {
      await out.close();
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    await writeDiag(`Proxy error for "${serverId}": ${detail}`);
    return 1;
  } finally {
    await errOut.close();
  }
}
