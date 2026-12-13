import { existsSync } from "node:fs";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";

export type TunnelMode = "auto" | "cloudflared-named" | "cloudflared" | "tailscale" | "none";
export type ActiveTunnelProvider =
  | "cloudflared-named"
  | "cloudflared"
  | "tailscale-serve"
  | "tailscale-ip"
  | "none";

export interface TunnelHandle {
  provider: ActiveTunnelProvider;
  /** Public or cellular-reachable HTTPS/HTTP base URL (without `?token=...`). */
  publicBaseUrl: string | null;
  error?: string;
  stop: () => void;
}

export interface StartTunnelOptions {
  mode: TunnelMode;
  localPort: number;
  /** Named Cloudflare tunnel name or UUID (runs `cloudflared tunnel run`). */
  cloudflaredTunnelName?: string;
  /** Optional Cloudflare Zero Trust tunnel token (`cloudflared tunnel run --token`). */
  cloudflaredTunnelToken?: string;
  /** Public HTTPS base URL configured for the named Cloudflare tunnel (e.g. `https://agy.domain.com`). */
  cloudflaredPublicUrl?: string;
  onUrlChanged?: (newBaseUrl: string) => void;
  onLog?: (line: string) => void;
}

export interface NamedCloudflareTunnelInfo {
  id: string;
  name: string;
}

/**
 * Lists locally authenticated Cloudflare Named Tunnels (`cloudflared tunnel list --output json`),
 * returning `[]` cleanly if `cloudflared` is missing or unauthenticated.
 */
export function listLocalCloudflaredTunnels(): NamedCloudflareTunnelInfo[] {
  const bin = resolveExecutable(CLOUDFLARED_CANDIDATES);
  if (!bin) return [];
  try {
    const res = Bun.spawnSync([bin, "tunnel", "list", "--output", "json"], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 3000,
    });
    if (res.exitCode !== 0) return [];
    const parsed = JSON.parse(new TextDecoder().decode(res.stdout)) as Array<{
      id?: string;
      name?: string;
      deleted_at?: string | null;
    }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => !t.deleted_at && typeof t.name === "string" && t.name.trim().length > 0)
      .map((t) => ({ id: String(t.id ?? ""), name: String(t.name).trim() }));
  } catch {
    return [];
  }
}

export function normalizePublicHttpsUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withProto.replace(/\/+$/, "");
}

const CLOUDFLARED_CANDIDATES = [
  "/opt/homebrew/bin/cloudflared",
  "/usr/local/bin/cloudflared",
  "cloudflared",
];

const TAILSCALE_CANDIDATES = [
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "tailscale",
];

export function parseCloudflaredUrlFromLog(chunk: string): string | null {
  const m = chunk.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);
  return m ? m[0] : null;
}

export function resolveExecutable(candidates: readonly string[]): string | null {
  for (const c of candidates) {
    if (c.startsWith("/")) {
      if (existsSync(c)) return c;
    } else {
      try {
        const res = Bun.spawnSync(["which", c], { stdout: "pipe", stderr: "pipe" });
        if (res.exitCode === 0) {
          const p = new TextDecoder().decode(res.stdout).trim().split("\n")[0];
          if (p) return p;
        }
      } catch {
        // continue
      }
    }
  }
  return null;
}

export async function probeTailscaleStatus(
  run: CommandRunner = defaultCommandRunner,
): Promise<{ installed: boolean; bin: string | null; connected: boolean; dnsName: string | null; ip: string | null }> {
  const bin = resolveExecutable(TAILSCALE_CANDIDATES);
  if (!bin) return { installed: false, bin: null, connected: false, dnsName: null, ip: null };

  const res = await run([bin, "status", "--json"]);
  if (res.exitCode !== 0 || !res.stdout) {
    return { installed: true, bin, connected: false, dnsName: null, ip: null };
  }
  try {
    const parsed = JSON.parse(res.stdout) as {
      BackendState?: string;
      Self?: { DNSName?: string; TailscaleIPs?: string[] };
    };
    const connected = parsed.BackendState === "Running";
    const dnsName = parsed.Self?.DNSName?.replace(/\.$/, "") || null;
    const ip =
      parsed.Self?.TailscaleIPs?.find((addr) => /^\d+\.\d+\.\d+\.\d+$/.test(addr)) ?? null;
    return { installed: true, bin, connected, dnsName, ip };
  } catch {
    return { installed: true, bin, connected: false, dnsName: null, ip: null };
  }
}

export async function detectAvailableTunnelProvider(
  run: CommandRunner = defaultCommandRunner,
): Promise<{
  recommended: ActiveTunnelProvider;
  cloudflaredBin: string | null;
  tailscale: Awaited<ReturnType<typeof probeTailscaleStatus>>;
}> {
  const [tailscale, cloudflaredBin] = await Promise.all([
    probeTailscaleStatus(run),
    Promise.resolve(resolveExecutable(CLOUDFLARED_CANDIDATES)),
  ]);

  if (tailscale.connected && tailscale.dnsName) {
    return { recommended: "tailscale-serve", cloudflaredBin, tailscale };
  }
  if (cloudflaredBin) {
    return { recommended: "cloudflared", cloudflaredBin, tailscale };
  }
  if (tailscale.connected && tailscale.ip) {
    return { recommended: "tailscale-ip", cloudflaredBin, tailscale };
  }
  return { recommended: "none", cloudflaredBin, tailscale };
}

/**
 * Starts a Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:<port>`)
 * delivering a zero-config public TLS `https://*.trycloudflare.com` URL reachable from
 * any iPhone 5G/LTE cellular network (auth-gated by our 48-char constant-time bearer token).
 * Auto-restarts with backoff if the tunnel drops.
 */
async function startCloudflaredTunnel(
  bin: string,
  localPort: number,
  opts: Pick<StartTunnelOptions, "onUrlChanged" | "onLog">,
): Promise<TunnelHandle> {
  let stopped = false;
  let currentProc: ReturnType<typeof Bun.spawn> | null = null;
  let currentUrl: string | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 2000;

  const launchAttempt = (): Promise<string | null> =>
    new Promise((resolveUrl) => {
      let settled = false;
      const finish = (url: string | null) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolveUrl(url);
        }
      };

      const timeout = setTimeout(() => finish(null), 20_000);

      const proc = Bun.spawn(
        [bin, "tunnel", "--url", `http://127.0.0.1:${localPort}`, "--no-autoupdate"],
        {
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      currentProc = proc;

      const watchStream = async (stream: ReadableStream<Uint8Array> | null) => {
        if (!stream) return;
        const reader = stream.getReader();
        const dec = new TextDecoder();
        let tail = "";
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const text = dec.decode(value, { stream: true });
            tail = (tail + text).slice(-2048);
            const found = parseCloudflaredUrlFromLog(tail);
            if (found && found !== currentUrl) {
              currentUrl = found;
              backoffMs = 2000;
              opts.onLog?.(`Cloudflare HTTPS cellular tunnel ready: ${found}`);
              opts.onUrlChanged?.(found);
              finish(found);
            }
          }
        } catch {
          // stream closed
        }
      };

      void watchStream(proc.stderr as ReadableStream<Uint8Array>);
      void watchStream(proc.stdout as ReadableStream<Uint8Array>);

      proc.exited.then((code) => {
        finish(null);
        if (stopped) return;
        opts.onLog?.(
          `cloudflared exited (code ${code ?? "?"}) — restarting in ${Math.round(backoffMs / 1000)}s…`,
        );
        restartTimer = setTimeout(() => {
          if (!stopped) void launchAttempt();
        }, backoffMs);
        backoffMs = Math.min(30_000, backoffMs * 2);
      });
    });

  const initialUrl = await launchAttempt();

  return {
    provider: "cloudflared",
    publicBaseUrl: initialUrl,
    error: initialUrl ? undefined : "cloudflared started but did not emit a trycloudflare.com URL within 20s",
    stop: () => {
      stopped = true;
      if (restartTimer) clearTimeout(restartTimer);
      try {
        currentProc?.kill();
      } catch {
        // ignore
      }
      currentProc = null;
    },
  };
}

/**
 * Starts a persistent **Named Cloudflare Tunnel** (`cloudflared tunnel run`) backed by
 * either a Zero Trust token (`--token`) or a local named tunnel + origin URL, providing a
 * permanent HTTPS hostname without `trycloudflare.com` rotation. Auto-restarts with backoff.
 */
async function startNamedCloudflaredTunnel(
  bin: string,
  localPort: number,
  opts: Pick<
    StartTunnelOptions,
    "cloudflaredTunnelName" | "cloudflaredTunnelToken" | "cloudflaredPublicUrl" | "onUrlChanged" | "onLog"
  >,
): Promise<TunnelHandle> {
  let stopped = false;
  let currentProc: ReturnType<typeof Bun.spawn> | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 2000;

  const publicUrl = normalizePublicHttpsUrl(opts.cloudflaredPublicUrl);
  const tunnelToken = opts.cloudflaredTunnelToken?.trim();
  const tunnelName = opts.cloudflaredTunnelName?.trim();

  const args = tunnelToken
    ? [bin, "tunnel", "--no-autoupdate", "run", "--token", tunnelToken]
    : [bin, "tunnel", "--no-autoupdate", "run", "--url", `http://127.0.0.1:${localPort}`, tunnelName!];

  const launchAttempt = (): Promise<boolean> =>
    new Promise((resolveReady) => {
      let settled = false;
      const finish = (ready: boolean) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolveReady(ready);
        }
      };

      const timeout = setTimeout(() => finish(true), 8_000);
      const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
      currentProc = proc;

      const watchStream = async (stream: ReadableStream<Uint8Array> | null) => {
        if (!stream) return;
        const reader = stream.getReader();
        const dec = new TextDecoder();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const text = dec.decode(value, { stream: true });
            if (/Registered tunnel connection/i.test(text)) {
              backoffMs = 2000;
              opts.onLog?.(
                `Named Cloudflare Tunnel (${tunnelName || "token"}) connected${publicUrl ? `: ${publicUrl}` : ""}`,
              );
              if (publicUrl) opts.onUrlChanged?.(publicUrl);
              finish(true);
            }
          }
        } catch {
          // stream closed
        }
      };

      void watchStream(proc.stderr as ReadableStream<Uint8Array>);
      void watchStream(proc.stdout as ReadableStream<Uint8Array>);

      proc.exited.then((code) => {
        finish(false);
        if (stopped) return;
        opts.onLog?.(
          `Named cloudflared exited (code ${code ?? "?"}) — restarting in ${Math.round(backoffMs / 1000)}s…`,
        );
        restartTimer = setTimeout(() => {
          if (!stopped) void launchAttempt();
        }, backoffMs);
        backoffMs = Math.min(30_000, backoffMs * 2);
      });
    });

  const ok = await launchAttempt();

  return {
    provider: "cloudflared-named",
    publicBaseUrl: publicUrl,
    error: ok
      ? undefined
      : `Named Cloudflare Tunnel (${tunnelName || "token"}) failed to connect; verify tunnel credentials and DNS route`,
    stop: () => {
      stopped = true;
      if (restartTimer) clearTimeout(restartTimer);
      try {
        currentProc?.kill();
      } catch {
        // ignore
      }
      currentProc = null;
    },
  };
}

/**
 * Starts a cellular-reachable HTTPS tunnel for the Mobile Web Companion PWA.
 * - `auto`: Tailscale Serve → Named Cloudflare Tunnel (if configured) → Cloudflare Quick Tunnel → Tailscale IP → none
 * - `cloudflared-named`: Persistent Named Cloudflare Tunnel (requires `--tunnel-name` or `--tunnel-token`)
 * - `cloudflared`: Cloudflare Quick Tunnel (`https://*.trycloudflare.com`)
 * - `tailscale`: Tailscale Serve / Tailscale mesh IP
 * - `none`: Local/LAN only
 */
export async function startCellularTunnel(
  opts: StartTunnelOptions,
  run: CommandRunner = defaultCommandRunner,
): Promise<TunnelHandle> {
  if (opts.mode === "none") {
    return { provider: "none", publicBaseUrl: null, stop: () => {} };
  }

  const probe = await detectAvailableTunnelProvider(run);
  const hasNamedCloudflare = Boolean(
    opts.cloudflaredTunnelName?.trim() || opts.cloudflaredTunnelToken?.trim(),
  );

  const tryTailscale = async (): Promise<TunnelHandle | null> => {
    if (!probe.tailscale.connected || !probe.tailscale.bin) return null;
    if (probe.tailscale.dnsName) {
      const serveRes = await run([
        probe.tailscale.bin,
        "serve",
        "--bg",
        "--https=443",
        `http://127.0.0.1:${opts.localPort}`,
      ]);
      if (serveRes.exitCode === 0) {
        const url = `https://${probe.tailscale.dnsName}`;
        opts.onLog?.(`Tailscale HTTPS Serve ready: ${url}`);
        return {
          provider: "tailscale-serve",
          publicBaseUrl: url,
          stop: () => {
            if (probe.tailscale.bin) {
              try {
                Bun.spawnSync([probe.tailscale.bin, "serve", "off"], {
                  stdout: "pipe",
                  stderr: "pipe",
                });
              } catch {
                // ignore
              }
            }
          },
        };
      }
    }
    if (probe.tailscale.ip) {
      return {
        provider: "tailscale-ip",
        publicBaseUrl: `http://${probe.tailscale.ip}:${opts.localPort}`,
        stop: () => {},
      };
    }
    return null;
  };

  if (opts.mode === "tailscale") {
    const ts = await tryTailscale();
    if (ts) return ts;
    return {
      provider: "none",
      publicBaseUrl: null,
      error: "Tailscale is not installed or not connected",
      stop: () => {},
    };
  }

  if (opts.mode === "cloudflared-named") {
    if (!probe.cloudflaredBin) {
      return {
        provider: "none",
        publicBaseUrl: null,
        error: "cloudflared not found (install via `brew install cloudflared`)",
        stop: () => {},
      };
    }
    if (!hasNamedCloudflare) {
      return {
        provider: "none",
        publicBaseUrl: null,
        error: "No named Cloudflare tunnel configured (pass `--tunnel-name <name> --tunnel-url https://...`)",
        stop: () => {},
      };
    }
    return startNamedCloudflaredTunnel(probe.cloudflaredBin, opts.localPort, opts);
  }

  if (opts.mode === "cloudflared") {
    if (!probe.cloudflaredBin) {
      return {
        provider: "none",
        publicBaseUrl: null,
        error: "cloudflared not found (install via `brew install cloudflared`)",
        stop: () => {},
      };
    }
    return startCloudflaredTunnel(probe.cloudflaredBin, opts.localPort, opts);
  }

  // `auto` mode: Tailscale Serve first, then Named Cloudflare Tunnel (stable URL), then Quick Tunnel
  if (probe.tailscale.connected && probe.tailscale.dnsName) {
    const ts = await tryTailscale();
    if (ts) return ts;
  }
  if (probe.cloudflaredBin && hasNamedCloudflare) {
    return startNamedCloudflaredTunnel(probe.cloudflaredBin, opts.localPort, opts);
  }
  if (probe.cloudflaredBin) {
    return startCloudflaredTunnel(probe.cloudflaredBin, opts.localPort, opts);
  }
  const tsIp = await tryTailscale();
  if (tsIp) return tsIp;

  return {
    provider: "none",
    publicBaseUrl: null,
    error: "No cellular tunnel binary found (install `brew install cloudflared` or Tailscale)",
    stop: () => {},
  };
}
