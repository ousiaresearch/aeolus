import { AEOLUS_VERSION } from "../runtime/embeddedBundle.js";
import type {
  AcpInitializeResult,
  AcpNewSessionResult,
  AcpPermissionRequest,
  AcpPromptResult,
  AcpSessionSummary,
  JsonRpcMessage,
} from "./types.js";

export interface AcpClientOptions {
  cwd: string;
  extraArgs?: string[];
  onSessionUpdate?: (sessionId: string, update: Record<string, unknown>) => void;
  onPermissionRequest?: (req: AcpPermissionRequest) => void;
  onStderr?: (line: string) => void;
  onExit?: (code: number | null) => void;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type AcpThoughtLevel = "low" | "medium" | "high" | "xhigh";

/**
 * Maps Aeolus CLI/TUI reasoning effort levels (`none | low | medium | high | xhigh | max`)
 * onto the native `agy acp` `thought_level` config option (`low | medium | high | xhigh`).
 */
export function mapEffortToAcpThoughtLevel(effort: string): AcpThoughtLevel {
  const norm = effort.trim().toLowerCase();
  if (norm === "none" || norm === "low") return "low";
  if (norm === "medium") return "medium";
  if (norm === "xhigh" || norm === "max" || norm === "extra") return "xhigh";
  return "high";
}

export function parseJsonRpcLine(line: string): JsonRpcMessage | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  try {
    return JSON.parse(trimmed) as JsonRpcMessage;
  } catch {
    return null;
  }
}

export class AgyAcpClient {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private stdinWriter: { write(chunk: string | Uint8Array): number | Promise<number>; flush?: () => void } | null = null;
  private nextId = 1;
  private pending = new Map<number | string, PendingRpc>();
  private opts: AcpClientOptions;
  private closed = false;

  constructor(opts: AcpClientOptions) {
    this.opts = opts;
  }

  async start(): Promise<AcpInitializeResult> {
    this.closed = false;
    const args = ["agy", "acp", ...(this.opts.extraArgs ?? [])];
    const proc = Bun.spawn(args, {
      cwd: this.opts.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    this.proc = proc;
    this.stdinWriter = proc.stdin as unknown as {
      write(chunk: string | Uint8Array): number | Promise<number>;
      flush?: () => void;
    };

    this.pumpStdout(proc.stdout as ReadableStream<Uint8Array>);
    this.pumpStderr(proc.stderr as ReadableStream<Uint8Array>);
    proc.exited.then((code) => {
      if (!this.closed) {
        this.rejectAllPending(new Error(`agy acp exited unexpectedly (code ${code})`));
        this.opts.onExit?.(code);
      }
    });

    const init = (await this.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "aeolus", version: AEOLUS_VERSION },
      },
      15_000,
    )) as AcpInitializeResult;
    return init;
  }

  private async pumpStdout(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl = buffer.indexOf("\n");
        while (nl !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          const msg = parseJsonRpcLine(line);
          if (msg) this.handleMessage(msg);
          nl = buffer.indexOf("\n");
        }
      }
      buffer += decoder.decode();
      const tail = buffer.trim();
      if (tail) {
        const msg = parseJsonRpcLine(tail);
        if (msg) this.handleMessage(msg);
      }
    } catch {
      // stream closed on shutdown
    }
  }

  private async pumpStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl = buffer.indexOf("\n");
        while (nl !== -1) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) this.opts.onStderr?.(line);
          nl = buffer.indexOf("\n");
        }
      }
    } catch {
      // stream closed
    }
  }

  private handleMessage(msg: JsonRpcMessage): void {
    // 1. Response to one of our outgoing requests
    if (msg.id !== undefined && !msg.method) {
      const entry = this.pending.get(msg.id);
      if (entry) {
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || `RPC error ${msg.error.code}`));
        } else {
          entry.resolve(msg.result);
        }
      }
      return;
    }

    // 2. Server-to-client request (expects a response)
    if (msg.id !== undefined && msg.method) {
      if (msg.method === "session/request_permission") {
        const p = (msg.params ?? {}) as Record<string, unknown>;
        const req: AcpPermissionRequest = {
          rpcId: msg.id,
          sessionId: String(p.sessionId ?? ""),
          toolCall: (p.toolCall as AcpPermissionRequest["toolCall"]) ?? {},
          options: Array.isArray(p.options)
            ? (p.options as AcpPermissionRequest["options"])
            : [],
        };
        if (this.opts.onPermissionRequest) {
          this.opts.onPermissionRequest(req);
        } else {
          this.respondPermission(msg.id, null);
        }
        return;
      }
      // Unsupported server callback -> respond cleanly with method-not-found
      this.sendRaw({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Unsupported client method: ${msg.method}` },
      });
      return;
    }

    // 3. One-way notification
    if (msg.method === "session/update") {
      const p = (msg.params ?? {}) as Record<string, unknown>;
      const sessionId = String(p.sessionId ?? "");
      const update = (p.update as Record<string, unknown>) ?? {};
      this.opts.onSessionUpdate?.(sessionId, update);
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.stdinWriter || this.closed) return;
    const line = JSON.stringify(payload) + "\n";
    this.stdinWriter.write(line);
    this.stdinWriter.flush?.();
  }

  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`ACP request '${method}' timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sendRaw({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.sendRaw({ jsonrpc: "2.0", method, params });
  }

  async newSession(cwd: string, systemPromptAppend?: string): Promise<AcpNewSessionResult> {
    const params: Record<string, unknown> = { cwd, mcpServers: [] };
    if (systemPromptAppend) {
      params._meta = { antigravity: { systemPrompt: { append: systemPromptAppend } } };
    }
    return (await this.request("session/new", params, 30_000)) as AcpNewSessionResult;
  }

  async listSessions(): Promise<AcpSessionSummary[]> {
    const res = (await this.request("session/list", {}, 15_000)) as {
      sessions?: AcpSessionSummary[];
    };
    return Array.isArray(res?.sessions) ? res.sessions : [];
  }

  async resumeSession(sessionId: string, cwd: string): Promise<AcpNewSessionResult> {
    try {
      const res = (await this.request(
        "session/load",
        { sessionId, cwd, mcpServers: [] },
        25_000,
      )) as Partial<AcpNewSessionResult> | null;
      return { sessionId, ...(res ?? {}) };
    } catch {
      const res = (await this.request(
        "session/resume",
        { sessionId, cwd, mcpServers: [] },
        25_000,
      )) as Partial<AcpNewSessionResult> | null;
      return { sessionId, ...(res ?? {}) };
    }
  }

  async forkSession(sessionId: string, cwd: string): Promise<AcpNewSessionResult> {
    return (await this.request(
      "session/fork",
      { sessionId, cwd, mcpServers: [] },
      25_000,
    )) as AcpNewSessionResult;
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    await this.request("session/set_mode", { sessionId, modeId }, 10_000);
  }

  async setModel(sessionId: string, modelId: string): Promise<void> {
    try {
      await this.request("session/set_model", { sessionId, modelId }, 10_000);
    } catch {
      await this.request(
        "session/set_config_option",
        { sessionId, configId: "model", value: modelId },
        10_000,
      );
    }
  }

  /**
   * Sets the live ACP `thought_level` config option (`low | medium | high | xhigh`).
   * Maps Aeolus CLI effort values (`none` -> `low`, `max` -> `xhigh`) cleanly.
   */
  async setEffort(sessionId: string, effort: string): Promise<AcpThoughtLevel> {
    const mapped = mapEffortToAcpThoughtLevel(effort);
    await this.request(
      "session/set_config_option",
      { sessionId, configId: "thought_level", value: mapped },
      10_000,
    );
    return mapped;
  }

  async prompt(
    sessionId: string,
    text: string,
    images?: Array<{ mimeType: string; data: string }>,
    audio?: Array<{ mimeType: string; data: string }>,
  ): Promise<AcpPromptResult> {
    const blocks: Array<Record<string, unknown>> = [];
    if (images && images.length > 0) {
      for (const img of images) {
        blocks.push({ type: "image", mimeType: img.mimeType, data: img.data });
      }
    }
    if (audio && audio.length > 0) {
      for (const clip of audio) {
        blocks.push({ type: "audio", mimeType: clip.mimeType, data: clip.data });
      }
    }
    if (text) {
      blocks.push({ type: "text", text });
    }
    // Prompts can run for minutes when tools/subagents run, so give a generous 30m ceiling.
    return (await this.request(
      "session/prompt",
      {
        sessionId,
        prompt: blocks.length > 0 ? blocks : [{ type: "text", text }],
      },
      30 * 60_000,
    )) as AcpPromptResult;
  }

  cancel(sessionId: string): void {
    this.notify("session/cancel", { sessionId });
  }

  respondPermission(rpcId: number | string, optionId: string | null): void {
    this.sendRaw({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        outcome: optionId
          ? { outcome: "selected", optionId }
          : { outcome: "cancelled" },
      },
    });
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  close(): void {
    this.closed = true;
    this.rejectAllPending(new Error("ACP client closed"));
    try {
      this.proc?.kill();
    } catch {
      // ignore
    }
    this.proc = null;
    this.stdinWriter = null;
  }
}
