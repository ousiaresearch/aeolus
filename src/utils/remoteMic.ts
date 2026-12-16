/**
 * Remote Microphone (`agy mic-serve` + `ANTIGRAVITY_MIC`) Helper (Pillar 9).
 *
 * Streams a laptop/desktop microphone over an SSH reverse tunnel (`127.0.0.1:4713`)
 * directly into a remote VPS `agy` / `aeolus` session, and plays voice replies locally.
 */

import { createConnection } from "node:net";

export const DEFAULT_MIC_SERVE_PORT = 4713;

export interface RemoteMicPlan {
  host: string;
  port: number;
  localServeCmd: string;
  sshTunnelCmd: string;
  remoteEnvCmd: string;
  verifyCmd: string;
}

export function buildRemoteMicPlan(opts: {
  host?: string;
  port?: number;
} = {}): RemoteMicPlan {
  const host = (opts.host?.trim() || "user@your-vps").replace(/[^\w.@:-]/g, "");
  const port =
    typeof opts.port === "number" && Number.isInteger(opts.port) && opts.port >= 1024 && opts.port <= 65535
      ? opts.port
      : DEFAULT_MIC_SERVE_PORT;
  return {
    host,
    port,
    localServeCmd: `agy mic-serve --addr 127.0.0.1:${port}`,
    sshTunnelCmd: `ssh -N -R 127.0.0.1:${port}:127.0.0.1:${port} ${host}`,
    remoteEnvCmd: `ANTIGRAVITY_MIC=127.0.0.1:${port} aeolus`,
    verifyCmd: `aeolus remote mic --check --port ${port}`,
  };
}

export function probeLocalMicTunnel(port = DEFAULT_MIC_SERVE_PORT, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host: "127.0.0.1", port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
  });
}

export function formatRemoteMicGuide(plan: RemoteMicPlan, reachable?: boolean): string {
  const statusLine =
    reachable === undefined
      ? ""
      : reachable
        ? `\n🟢 **Tunnel live:** \`127.0.0.1:${plan.port}\` is accepting connections.`
        : `\n⚪ **Tunnel not detected yet** on \`127.0.0.1:${plan.port}\`.`;
  return [
    `🎙 **Remote Mic Over SSH (\`agy mic-serve\`)**${statusLine}`,
    ``,
    `1. **On your laptop/desktop** (keep bound to loopback):`,
    `   \`${plan.localServeCmd}\``,
    `2. **Open reverse SSH tunnel to this VPS:**`,
    `   \`${plan.sshTunnelCmd}\``,
    `3. **Launch Aeolus on the VPS with \`ANTIGRAVITY_MIC\`:**`,
    `   \`${plan.remoteEnvCmd}\``,
    ``,
    `Press \`F5\` or run \`/voice\` inside the CLI — \`mic-serve\` also plays voice replies back on your local machine.`,
  ].join("\n");
}
