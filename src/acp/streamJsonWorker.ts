/**
 * Persistent warm `agy --input-format stream-json --output-format stream-json` worker pool.
 *
 * Keeps a long-lived Antigravity CLI headless worker alive across multi-step
 * autonomous missions, dream consolidation, and council turns so subsequent
 * turns skip cold startup overhead and keep first-party prompt caches warm.
 */

export interface StreamJsonUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
}

export interface StreamJsonTurnResult {
  ok: boolean;
  response: string;
  conversationId?: string;
  status?: string;
  structuredOutput?: unknown;
  usage?: StreamJsonUsage;
  durationMs: number;
  reusedWarmWorker: boolean;
  error?: string;
}

export interface StreamJsonWorkerOptions {
  cwd: string;
  model?: string;
  effort?: string;
  jsonSchema?: string;
  /** Ephemeral session-only settings JSON passed via `agy --settings` (never saved to disk). */
  ephemeralSettings?: Record<string, unknown>;
  /** Offload execution to Antigravity Cloud Remote Agents (`--remote-agent`). */
  remoteAgent?: boolean;
  remoteProject?: string;
  sandbox?: boolean;
  dangerouslySkipPermissions?: boolean;
  extraArgs?: string[];
  idleTtlMs?: number;
  onEvent?: (event: Record<string, unknown>) => void;
  /** Test seam for injecting a mock subprocess instead of spawning `agy`. */
  spawnFn?: (cmd: string[], opts: { cwd: string }) => SpawnedStreamProcess;
}

export interface SpawnedStreamProcess {
  stdin: { write(chunk: string | Uint8Array): number | Promise<number>; flush?: () => void; end?: () => void };
  stdout: ReadableStream<Uint8Array>;
  stderr?: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill: (signal?: number) => void;
}

export interface StreamJsonWorkerStats {
  key: string;
  cwd: string;
  alive: boolean;
  turnsCompleted: number;
  conversationId?: string;
  totalCacheReadTokens: number;
  totalInputTokens: number;
  lastUsedAt: number;
}

export function buildStreamJsonArgs(opts: StreamJsonWorkerOptions): string[] {
  const args = [
    "agy",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
  ];
  if (opts.model) args.push("--model", opts.model);
  if (opts.effort) args.push("--effort", opts.effort);
  if (opts.jsonSchema) args.push("--json-schema", opts.jsonSchema);
  if (opts.ephemeralSettings && Object.keys(opts.ephemeralSettings).length > 0) {
    args.push("--settings", JSON.stringify(opts.ephemeralSettings));
  }
  if (opts.remoteAgent) {
    args.push("--remote-agent");
    if (opts.remoteProject) args.push("--project", opts.remoteProject);
  }
  if (opts.sandbox) args.push("--sandbox");
  if (opts.dangerouslySkipPermissions) args.push("--dangerously-skip-permissions");
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  return args;
}

export function parseStreamJsonLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractUsage(raw: unknown): StreamJsonUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  return {
    inputTokens: Number(u.input_tokens ?? u.inputTokens ?? 0) || 0,
    outputTokens: Number(u.output_tokens ?? u.outputTokens ?? 0) || 0,
    thinkingTokens: Number(u.thinking_tokens ?? u.thinkingTokens ?? u.thoughtTokens ?? 0) || 0,
    cacheReadTokens: Number(u.cache_read_tokens ?? u.cacheReadTokens ?? u.cachedReadTokens ?? 0) || 0,
    totalTokens: Number(u.total_tokens ?? u.totalTokens ?? 0) || 0,
  };
}

function isResultEvent(ev: Record<string, unknown>): boolean {
  const kind = String(ev.event ?? ev.type ?? "").toLowerCase();
  if (kind === "result" || kind === "turn_result" || kind === "final") return true;
  // Also accept single-turn JSON envelope shape when status + response/error are present
  return typeof ev.status === "string" && (typeof ev.response === "string" || typeof ev.error === "string");
}

function extractDeltaText(ev: Record<string, unknown>): string {
  const kind = String(ev.event ?? ev.type ?? "").toLowerCase();
  if (kind === "assistant" || kind === "message" || kind === "text" || kind === "delta") {
    if (typeof ev.text === "string") return ev.text;
    if (typeof ev.delta === "string") return ev.delta;
    if (ev.message && typeof ev.message === "object") {
      const m = ev.message as Record<string, unknown>;
      if (typeof m.content === "string") return m.content;
    }
  }
  return "";
}

interface PendingTurn {
  startedAt: number;
  reusedWarmWorker: boolean;
  accumulatedText: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (res: StreamJsonTurnResult) => void;
}

export class StreamJsonWorker {
  readonly key: string;
  private opts: StreamJsonWorkerOptions;
  private proc: SpawnedStreamProcess | null = null;
  private pending: PendingTurn | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private stderrTail: string[] = [];
  private closed = false;
  private turnsCompleted = 0;
  private conversationId?: string;
  private totalCacheReadTokens = 0;
  private totalInputTokens = 0;
  private lastUsedAt = Date.now();
  private busyQueue: Promise<unknown> = Promise.resolve();

  constructor(key: string, opts: StreamJsonWorkerOptions) {
    this.key = key;
    this.opts = opts;
  }

  isAlive(): boolean {
    return this.proc !== null && !this.closed;
  }

  getStats(): StreamJsonWorkerStats {
    return {
      key: this.key,
      cwd: this.opts.cwd,
      alive: this.isAlive(),
      turnsCompleted: this.turnsCompleted,
      conversationId: this.conversationId,
      totalCacheReadTokens: this.totalCacheReadTokens,
      totalInputTokens: this.totalInputTokens,
      lastUsedAt: this.lastUsedAt,
    };
  }

  private ensureStarted(): boolean {
    if (this.proc && !this.closed) return true; // reused warm worker!
    this.closed = false;
    this.stderrTail = [];
    const args = buildStreamJsonArgs(this.opts);
    const proc: SpawnedStreamProcess = this.opts.spawnFn
      ? this.opts.spawnFn(args, { cwd: this.opts.cwd })
      : (Bun.spawn(args, {
          cwd: this.opts.cwd,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          env: process.env,
        }) as unknown as SpawnedStreamProcess);

    this.proc = proc;
    this.pumpStdout(proc.stdout);
    if (proc.stderr) this.pumpStderr(proc.stderr);
    proc.exited.then((code) => {
      if (this.proc === proc) {
        this.proc = null;
      }
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        const stderrNote = this.stderrTail.slice(-4).join(" ").trim();
        p.resolve({
          ok: false,
          response: p.accumulatedText.trim(),
          durationMs: Date.now() - p.startedAt,
          reusedWarmWorker: p.reusedWarmWorker,
          error: `stream-json worker exited unexpectedly (code ${code})${stderrNote ? `: ${stderrNote}` : ""}`,
        });
      }
    });
    return false;
  }

  private async pumpStdout(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buf = "";
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          const ev = parseStreamJsonLine(line);
          if (ev) this.handleEvent(ev);
          nl = buf.indexOf("\n");
        }
      }
      if (buf.trim()) {
        const ev = parseStreamJsonLine(buf);
        if (ev) this.handleEvent(ev);
      }
    } catch {
      // stream closed
    }
  }

  private async pumpStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buf = "";
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) {
            this.stderrTail.push(line);
            if (this.stderrTail.length > 20) this.stderrTail.shift();
          }
          nl = buf.indexOf("\n");
        }
      }
    } catch {
      // stream closed
    }
  }

  private handleEvent(ev: Record<string, unknown>): void {
    this.opts.onEvent?.(ev);
    if (typeof ev.conversation_id === "string" && ev.conversation_id) {
      this.conversationId = ev.conversation_id;
    }
    const pending = this.pending;
    if (!pending) return;

    const delta = extractDeltaText(ev);
    if (delta) pending.accumulatedText += delta;

    if (isResultEvent(ev)) {
      this.pending = null;
      clearTimeout(pending.timer);
      const usage = extractUsage(ev.usage);
      if (usage) {
        this.totalCacheReadTokens += usage.cacheReadTokens;
        this.totalInputTokens += usage.inputTokens;
      }
      this.turnsCompleted += 1;
      this.lastUsedAt = Date.now();
      this.armIdleTimer();

      const status = typeof ev.status === "string" ? ev.status : "SUCCESS";
      const ok = status.toUpperCase() !== "ERROR" && status.toUpperCase() !== "FAILED" && !ev.error;
      const response =
        typeof ev.response === "string"
          ? ev.response
          : typeof ev.result === "string"
            ? ev.result
            : pending.accumulatedText;

      pending.resolve({
        ok,
        response: response.trim(),
        conversationId: this.conversationId,
        status,
        structuredOutput: ev.structured_output,
        usage,
        durationMs: Date.now() - pending.startedAt,
        reusedWarmWorker: pending.reusedWarmWorker,
        error: typeof ev.error === "string" ? ev.error : ok ? undefined : `Worker status: ${status}`,
      });
    }
  }

  private armIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const ttl = this.opts.idleTtlMs ?? 5 * 60_000;
    if (ttl <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (!this.pending) this.close();
    }, ttl);
    if (typeof this.idleTimer === "object" && "unref" in this.idleTimer && typeof this.idleTimer.unref === "function") {
      this.idleTimer.unref();
    }
  }

  /**
   * Sends a single prompt turn over the persistent NDJSON stdin pipe and waits
   * for the matching `result` event. Serializes concurrent turns cleanly.
   */
  sendTurn(prompt: string, timeoutMs = 180_000): Promise<StreamJsonTurnResult> {
    const run = async (): Promise<StreamJsonTurnResult> => {
      const first = await this.executeSingleTurn(prompt, timeoutMs);
      // One automatic cold-restart retry if a previously warm worker died mid-flight
      if (!first.ok && first.reusedWarmWorker && first.error?.includes("exited unexpectedly")) {
        return this.executeSingleTurn(prompt, timeoutMs);
      }
      return first;
    };
    const next = this.busyQueue.then(run, run);
    this.busyQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private executeSingleTurn(prompt: string, timeoutMs: number): Promise<StreamJsonTurnResult> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const reusedWarmWorker = this.ensureStarted();
    const proc = this.proc;
    if (!proc) {
      return Promise.resolve({
        ok: false,
        response: "",
        durationMs: 0,
        reusedWarmWorker: false,
        error: "Failed to start agy stream-json worker.",
      });
    }

    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = setTimeout(() => {
        if (this.pending) {
          this.pending = null;
          this.close();
          resolve({
            ok: false,
            response: "",
            durationMs: Date.now() - startedAt,
            reusedWarmWorker,
            error: `stream-json turn timed out after ${timeoutMs}ms`,
          });
        }
      }, timeoutMs);

      this.pending = {
        startedAt,
        reusedWarmWorker,
        accumulatedText: "",
        timer,
        resolve,
      };

      const payload = JSON.stringify({
        event: "user",
        message: { content: prompt },
      });
      try {
        proc.stdin.write(payload + "\n");
        proc.stdin.flush?.();
      } catch (err) {
        clearTimeout(timer);
        this.pending = null;
        this.close();
        resolve({
          ok: false,
          response: "",
          durationMs: Date.now() - startedAt,
          reusedWarmWorker,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  close(): void {
    this.closed = true;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve({
        ok: false,
        response: p.accumulatedText.trim(),
        durationMs: Date.now() - p.startedAt,
        reusedWarmWorker: p.reusedWarmWorker,
        error: "stream-json worker closed",
      });
    }
    try {
      this.proc?.stdin.end?.();
    } catch {
      // ignore
    }
    try {
      this.proc?.kill();
    } catch {
      // ignore
    }
    this.proc = null;
  }
}

export class StreamJsonWorkerPool {
  private workers = new Map<string, StreamJsonWorker>();

  getOrCreate(key: string, opts: StreamJsonWorkerOptions): StreamJsonWorker {
    const existing = this.workers.get(key);
    if (existing && existing.isAlive()) return existing;
    const worker = new StreamJsonWorker(key, opts);
    this.workers.set(key, worker);
    return worker;
  }

  close(key: string): void {
    const existing = this.workers.get(key);
    if (existing) {
      existing.close();
      this.workers.delete(key);
    }
  }

  closeAll(): void {
    for (const w of this.workers.values()) w.close();
    this.workers.clear();
  }

  listStats(): StreamJsonWorkerStats[] {
    return [...this.workers.values()].map((w) => w.getStats());
  }
}

export const sharedStreamJsonPool = new StreamJsonWorkerPool();
