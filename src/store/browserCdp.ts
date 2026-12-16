import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_SAVED_SCREENSHOTS = 20;

export interface BrowserUrlValidationOptions {
  allowLocalhost?: boolean;
  env?: Record<string, string | undefined>;
}

export interface BrowserInteractStep {
  op: "click" | "fill" | "wait" | "assert_text";
  selector?: string;
  value?: string;
  ms?: number;
}

export interface BrowserActionInput {
  action: "screenshot" | "inspect" | "interact";
  url: string;
  allowLocalhost?: boolean;
  fullPage?: boolean;
  width?: number;
  height?: number;
  waitMs?: number;
  steps?: BrowserInteractStep[];
}

export interface BrowserActionResult {
  ok: boolean;
  title?: string;
  finalUrl?: string;
  screenshotPath?: string;
  consoleErrors: string[];
  consoleWarnings: string[];
  exceptions: string[];
  textPreview?: string;
  stepResults?: string[];
  error?: string;
}

export interface CdpSocketLike {
  send: (data: string) => void;
  close: () => void;
  addEventListener: (type: string, listener: (ev: any) => void) => void;
}

export interface RenderHtmlOptions {
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  fullPage?: boolean;
  outputDir?: string;
  filenamePrefix?: string;
  chromePath?: string;
  timeoutMs?: number;
}

const CHROME_CANDIDATES: string[] = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "/snap/bin/chromium",
];

export function findChromeBinary(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const override = env.AEOLUS_CHROME_PATH?.trim();
  if (override && existsSync(override)) return override;
  for (const cand of CHROME_CANDIDATES) {
    if (existsSync(cand)) return cand;
  }
  const pathDirs = (env.PATH ?? "").split(":").filter(Boolean);
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    for (const dir of pathDirs) {
      const full = join(dir, bin);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

export function validateBrowserUrl(
  rawUrl: string,
  opts?: BrowserUrlValidationOptions,
): { ok: true; url: URL; isLocalhost: boolean } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL format." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `Blocked protocol "${parsed.protocol}". Only http:// and https:// are allowed.` };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return { ok: false, reason: "URL hostname is empty." };

  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const allowLocalhost =
    opts?.allowLocalhost === true || (opts?.env ?? process.env).AEOLUS_BROWSER_ALLOW_LOCALHOST === "1";

  if (isLoopback) {
    if (!allowLocalhost) {
      return {
        ok: false,
        reason:
          "Blocked localhost/loopback URL by default (SSRF safety). Pass allowLocalhost=true or set AEOLUS_BROWSER_ALLOW_LOCALHOST=1 for local dev servers.",
      };
    }
    return { ok: true, url: parsed, isLocalhost: true };
  }

  // Permanently block metadata, non-loopback 127.x, RFC1918 LAN, link-local, ULA IPv6, .local/.internal
  if (
    host === "0.0.0.0" ||
    host === "::" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80") ||
    host.startsWith("::ffff:")
  ) {
    return { ok: false, reason: `Blocked private/internal host: ${host}` };
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, reason: `Blocked private or metadata IPv4 address: ${host}` };
    }
  }

  return { ok: true, url: parsed, isLocalhost: false };
}

export class CdpClient {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private eventListeners = new Map<string, Array<(params: any) => void>>();
  private closed = false;

  constructor(private readonly ws: CdpSocketLike) {
    this.ws.addEventListener("message", (ev: any) => {
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
      let msg: any;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
          } else {
            entry.resolve(msg.result ?? {});
          }
        }
      } else if (typeof msg.method === "string") {
        const handlers = this.eventListeners.get(msg.method) ?? [];
        for (const fn of handlers) {
          try {
            fn(msg.params ?? {});
          } catch {
            // isolate listener errors
          }
        }
      }
    });

    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("CDP WebSocket closed."));
      }
      this.pending.clear();
    });
  }

  on(method: string, handler: (params: any) => void): void {
    const arr = this.eventListeners.get(method) ?? [];
    arr.push(handler);
    this.eventListeners.set(method, arr);
  }

  send<T = any>(method: string, params?: Record<string, unknown>, timeoutMs = 12_000): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP client is closed."));
    const id = this.nextId++;
    return new Promise<T>((resolveP, rejectP) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectP(new Error(`CDP timeout on ${method} after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveP, reject: rejectP, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, ...(params ? { params } : {}) }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectP(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      try {
        this.ws.close();
      } catch {
        // ignore close error
      }
    }
  }
}

async function openWebSocket(wsUrl: string, timeoutMs = 6000): Promise<WebSocket> {
  return new Promise((resolveP, rejectP) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      rejectP(new Error("Timed out connecting to Chrome CDP WebSocket."));
    }, timeoutMs);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolveP(ws);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      rejectP(new Error("Failed to connect to Chrome CDP WebSocket."));
    });
  });
}

async function launchHeadlessChrome(opts?: {
  chromePath?: string;
  width?: number;
  height?: number;
}): Promise<{ cdp: CdpClient; close: () => void }> {
  const chromeBin = opts?.chromePath ?? findChromeBinary();
  if (!chromeBin) {
    throw new Error(
      "No Chrome/Chromium binary found. Install Chrome/Chromium or set AEOLUS_CHROME_PATH.",
    );
  }

  const profileDir = mkdtempSync(join(tmpdir(), "aeolus-cdp-"));
  const width = Math.max(320, Math.min(2560, Math.floor(opts?.width ?? 1280)));
  const height = Math.max(240, Math.min(2560, Math.floor(opts?.height ?? 800)));

  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-extensions",
    "--mute-audio",
    `--window-size=${width},${height}`,
    "about:blank",
  ];
  if (
    (typeof process.getuid === "function" && process.getuid() === 0) ||
    (process.platform === "linux" && (process.env.CI === "true" || process.env.CI === "1"))
  ) {
    args.push("--no-sandbox");
  }

  const proc = spawn(chromeBin, args, {
    stdio: ["ignore", "ignore", "pipe"],
  });

  let stderrBuf = "";
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString("utf8").slice(0, 4000);
  });

  const cleanup = () => {
    try {
      proc.kill("SIGKILL");
    } catch {
      // already exited
    }
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  };

  try {
    // Wait up to 20s for DevToolsActivePort file or stderr line (handles cold Linux/CI startups)
    const portFile = join(profileDir, "DevToolsActivePort");
    let port: number | null = null;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (existsSync(portFile)) {
        const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
        const p = Number.parseInt(lines[0] ?? "", 10);
        if (Number.isFinite(p) && p > 0) {
          port = p;
          break;
        }
      }
      const stderrMatch = stderrBuf.match(/ws:\/\/127\.0\.0\.1:(\d+)\/devtools\//);
      if (stderrMatch?.[1]) {
        port = Number.parseInt(stderrMatch[1], 10);
        break;
      }
      if (proc.exitCode !== null) {
        throw new Error(`Chrome exited early (${proc.exitCode}): ${stderrBuf.trim().slice(0, 240)}`);
      }
      await Bun.sleep(60);
    }

    if (!port) {
      throw new Error(`Timed out waiting for Chrome DevTools port. ${stderrBuf.trim().slice(0, 200)}`);
    }

    // Fetch page target WebSocket URL
    let pageWsUrl: string | null = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (res.ok) {
          const targets = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
          const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
          if (page?.webSocketDebuggerUrl) {
            pageWsUrl = page.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // retry
      }
      await Bun.sleep(75);
    }

    if (!pageWsUrl) {
      throw new Error("Chrome started but exposed no page CDP target.");
    }

    const ws = await openWebSocket(pageWsUrl);
    const cdp = new CdpClient(ws);
    return {
      cdp,
      close: () => {
        cdp.close();
        cleanup();
      },
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

export function resolveBrowserOutputDir(opts?: { cwd?: string; dir?: string }): string {
  const outDir = opts?.cwd
    ? join(resolve(opts.cwd), ".aeolus", "browser")
    : join(opts?.dir ?? AEOLUS_DIR, "browser");
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  return outDir;
}

function pruneOldScreenshots(outDir: string): void {
  try {
    const files = readdirSync(outDir)
      .filter((f) => f.endsWith(".png"))
      .sort();
    while (files.length > MAX_SAVED_SCREENSHOTS) {
      const oldest = files.shift();
      if (oldest) unlinkSync(join(outDir, oldest));
    }
  } catch {
    // non-fatal prune
  }
}

export async function runBrowserActionWithClient(
  cdp: CdpClient,
  input: BrowserActionInput,
  opts?: { cwd?: string; dir?: string; env?: Record<string, string | undefined> },
): Promise<BrowserActionResult> {
  const urlCheck = validateBrowserUrl(input.url, {
    allowLocalhost: input.allowLocalhost,
    env: opts?.env,
  });
  if (!urlCheck.ok) {
    return {
      ok: false,
      consoleErrors: [],
      consoleWarnings: [],
      exceptions: [],
      error: urlCheck.reason,
    };
  }

  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];
  const exceptions: string[] = [];
  const stepResults: string[] = [];

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  const width = Math.max(320, Math.min(2560, Math.floor(input.width ?? 1280)));
  const height = Math.max(240, Math.min(2560, Math.floor(input.height ?? 800)));
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  cdp.on("Runtime.consoleAPICalled", (params: any) => {
    const type = String(params.type ?? "");
    const parts = Array.isArray(params.args)
      ? params.args.map((a: any) => a.value ?? a.description ?? "").filter(Boolean)
      : [];
    const msg = redactSecrets(parts.join(" ").trim()).slice(0, 260);
    if (!msg) return;
    if (type === "error" || type === "assert") consoleErrors.push(msg);
    else if (type === "warning") consoleWarnings.push(msg);
  });

  cdp.on("Runtime.exceptionThrown", (params: any) => {
    const text =
      params?.exceptionDetails?.exception?.description ??
      params?.exceptionDetails?.text ??
      "Uncaught exception";
    exceptions.push(redactSecrets(String(text)).slice(0, 260));
  });

  let loadFired = false;
  let resolveLoad: (() => void) | null = null;
  const loadPromise = new Promise<void>((r) => {
    resolveLoad = r;
  });
  cdp.on("Page.loadEventFired", () => {
    loadFired = true;
    resolveLoad?.();
  });

  const navRes = await cdp.send<{ errorText?: string }>("Page.navigate", {
    url: urlCheck.url.toString(),
  });
  if (navRes?.errorText) {
    return {
      ok: false,
      consoleErrors,
      consoleWarnings,
      exceptions,
      error: `Navigation failed: ${navRes.errorText}`,
    };
  }

  if (!loadFired) {
    await Promise.race([loadPromise, Bun.sleep(10_000)]);
  }
  const settleMs = Math.max(0, Math.min(5000, Math.floor(input.waitMs ?? 350)));
  if (settleMs > 0) await Bun.sleep(settleMs);

  // Post-navigation SSRF redirect verification
  const hrefEval = await cdp.send<{ result?: { value?: string } }>("Runtime.evaluate", {
    expression: "window.location.href",
    returnByValue: true,
  });
  const finalUrl = String(hrefEval?.result?.value ?? urlCheck.url.toString());
  const finalCheck = validateBrowserUrl(finalUrl, {
    allowLocalhost: input.allowLocalhost,
    env: opts?.env,
  });
  if (!finalCheck.ok) {
    return {
      ok: false,
      finalUrl,
      consoleErrors,
      consoleWarnings,
      exceptions,
      error: `Blocked unsafe post-navigation redirect: ${finalCheck.reason}`,
    };
  }

  // Optional interaction steps (click / fill / wait / assert_text)
  if (input.action === "interact" && Array.isArray(input.steps)) {
    for (const step of input.steps.slice(0, 12)) {
      if (step.op === "wait") {
        const ms = Math.max(50, Math.min(5000, Math.floor(step.ms ?? 500)));
        await Bun.sleep(ms);
        stepResults.push(`waited ${ms}ms`);
      } else if (step.op === "click" && step.selector) {
        const expr = `(() => { const el = document.querySelector(${JSON.stringify(step.selector)}); if (!el) return "NOT_FOUND"; el.click(); return "OK"; })()`;
        const r = await cdp.send<{ result?: { value?: string } }>("Runtime.evaluate", {
          expression: expr,
          returnByValue: true,
        });
        stepResults.push(`click(${step.selector}): ${r?.result?.value ?? "ERR"}`);
      } else if (step.op === "fill" && step.selector) {
        const expr = `(() => { const el = document.querySelector(${JSON.stringify(step.selector)}); if (!el) return "NOT_FOUND"; el.focus(); el.value = ${JSON.stringify(step.value ?? "")}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return "OK"; })()`;
        const r = await cdp.send<{ result?: { value?: string } }>("Runtime.evaluate", {
          expression: expr,
          returnByValue: true,
        });
        stepResults.push(`fill(${step.selector}): ${r?.result?.value ?? "ERR"}`);
      } else if (step.op === "assert_text" && step.value) {
        const expr = `document.body && document.body.innerText ? document.body.innerText.includes(${JSON.stringify(step.value)}) : false`;
        const r = await cdp.send<{ result?: { value?: boolean } }>("Runtime.evaluate", {
          expression: expr,
          returnByValue: true,
        });
        stepResults.push(`assert_text("${step.value}"): ${r?.result?.value ? "PASS" : "FAIL"}`);
      }
    }
    await Bun.sleep(250);
  }

  const metaEval = await cdp.send<{ result?: { value?: { title?: string; text?: string } } }>(
    "Runtime.evaluate",
    {
      expression:
        "({ title: document.title || '', text: (document.body ? document.body.innerText : '').slice(0, 3000) })",
      returnByValue: true,
    },
  );
  const rawTitle = String(metaEval?.result?.value?.title ?? "");
  const rawText = String(metaEval?.result?.value?.text ?? "");
  const title = scanPromptSecurity(redactSecrets(rawTitle)).cleanedText.trim().slice(0, 140);
  const textScan = scanPromptSecurity(redactSecrets(rawText));
  const textPreview = textScan.safe
    ? textScan.cleanedText.replace(/\s+/g, " ").trim().slice(0, 1400)
    : "[Page text redacted due to potential prompt-injection patterns]";

  let screenshotPath: string | undefined;
  if (input.action === "screenshot" || input.action === "interact") {
    const shot = await cdp.send<{ data?: string }>("Page.captureScreenshot", {
      format: "png",
      ...(input.fullPage ? { captureBeyondViewport: true } : {}),
    });
    if (shot?.data) {
      const outDir = resolveBrowserOutputDir(opts);
      screenshotPath = join(outDir, `shot-${Date.now()}.png`);
      writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"), { mode: 0o600 });
      pruneOldScreenshots(outDir);
    }
  }

  return {
    ok: true,
    title,
    finalUrl,
    ...(screenshotPath ? { screenshotPath } : {}),
    consoleErrors: consoleErrors.slice(0, 12),
    consoleWarnings: consoleWarnings.slice(0, 10),
    exceptions: exceptions.slice(0, 10),
    textPreview,
    ...(stepResults.length > 0 ? { stepResults } : {}),
  };
}

export async function runBrowserAction(
  input: BrowserActionInput,
  opts?: { cwd?: string; dir?: string; chromePath?: string; timeoutMs?: number; env?: Record<string, string | undefined> },
): Promise<BrowserActionResult> {
  // Fast pre-flight URL validation before spawning Chrome
  const urlCheck = validateBrowserUrl(input.url, {
    allowLocalhost: input.allowLocalhost,
    env: opts?.env,
  });
  if (!urlCheck.ok) {
    return {
      ok: false,
      consoleErrors: [],
      consoleWarnings: [],
      exceptions: [],
      error: urlCheck.reason,
    };
  }

  let session: { cdp: CdpClient; close: () => void } | null = null;
  try {
    session = await launchHeadlessChrome({
      chromePath: opts?.chromePath,
      width: input.width,
      height: input.height,
    });
    const timeoutMs = Math.max(5000, Math.min(60_000, opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    return await Promise.race([
      runBrowserActionWithClient(session.cdp, input, opts),
      new Promise<BrowserActionResult>((resolveP) =>
        setTimeout(
          () =>
            resolveP({
              ok: false,
              consoleErrors: [],
              consoleWarnings: [],
              exceptions: [],
              error: `Browser action timed out after ${Math.round(timeoutMs / 1000)}s.`,
            }),
          timeoutMs,
        ),
      ),
    ]);
  } catch (err) {
    return {
      ok: false,
      consoleErrors: [],
      consoleWarnings: [],
      exceptions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    session?.close();
  }
}

/**
 * Renders isolated offline HTML/SVG (no network navigation) to a 2x retina PNG using headless Chrome CDP.
 */
export async function renderHtmlToPng(
  html: string,
  opts?: RenderHtmlOptions & { cwd?: string; dir?: string },
): Promise<{ ok: true; path: string; width: number; height: number } | { ok: false; error: string }> {
  const width = Math.max(360, Math.min(1800, Math.floor(opts?.width ?? 900)));
  const height = Math.max(240, Math.min(2400, Math.floor(opts?.height ?? 620)));
  const deviceScaleFactor = Math.max(1, Math.min(3, opts?.deviceScaleFactor ?? 2));

  let session: { cdp: CdpClient; close: () => void } | null = null;
  try {
    session = await launchHeadlessChrome({
      chromePath: opts?.chromePath,
      width,
      height,
    });
    const { cdp } = session;
    await cdp.send("Page.enable");
    const tree = await cdp.send<{ frameTree?: { frame?: { id?: string } } }>("Page.getFrameTree");
    const frameId = tree?.frameTree?.frame?.id;
    if (!frameId) return { ok: false, error: "Could not resolve CDP main frame." };

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    });
    await cdp.send("Page.setDocumentContent", { frameId, html });
    await Bun.sleep(150);

    // Auto-size height to rendered card container if present
    const measured = await cdp.send<{ result?: { value?: number } }>("Runtime.evaluate", {
      expression:
        "Math.min(2200, Math.max(260, Math.ceil(document.documentElement.scrollHeight)))",
      returnByValue: true,
    });
    const finalHeight =
      typeof measured?.result?.value === "number" && measured.result.value > 0
        ? measured.result.value
        : height;
    if (finalHeight !== height) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: finalHeight,
        deviceScaleFactor,
        mobile: false,
      });
      await Bun.sleep(80);
    }

    const shot = await cdp.send<{ data?: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: Boolean(opts?.fullPage),
    });
    if (!shot?.data) return { ok: false, error: "CDP captureScreenshot returned empty data." };

    const outDir = opts?.outputDir
      ? (mkdirSync(opts.outputDir, { recursive: true, mode: 0o700 }), opts.outputDir)
      : resolveBrowserOutputDir(opts);
    const prefix = (opts?.filenamePrefix ?? "card").replace(/[^a-zA-Z0-9_-]/g, "");
    const outPath = join(outDir, `${prefix}-${Date.now()}.png`);
    writeFileSync(outPath, Buffer.from(shot.data, "base64"), { mode: 0o600 });
    pruneOldScreenshots(outDir);

    return { ok: true, path: outPath, width, height: finalHeight };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    session?.close();
  }
}
