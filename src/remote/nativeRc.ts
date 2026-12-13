import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";

export interface NativeRemoteControlStatus {
  running: boolean;
  instanceName: string | null;
  rawOutput: string;
  error?: string;
}

export function parseNativeRemoteControlStatus(
  stdout: string,
  stderr: string,
  exitCode: number,
): NativeRemoteControlStatus {
  const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
  const statusMatch = combined.match(/Daemon status:\s*(.+)/i);
  const statusText = statusMatch?.[1]?.trim().toLowerCase() ?? "";
  const running =
    statusText.includes("running") &&
    !statusText.includes("not running") &&
    !statusText.includes("stopped");

  const nameMatch = combined.match(/Instance name:\s*(.+)/i);
  const rawName = nameMatch?.[1]?.trim() ?? "";
  const instanceName =
    rawName && !rawName.toLowerCase().startsWith("not assigned") ? rawName : null;

  return {
    running,
    instanceName,
    rawOutput: combined,
    error: exitCode !== 0 && !statusMatch ? combined.split("\n")[0] || `exit ${exitCode}` : undefined,
  };
}

export async function getNativeRemoteControlStatus(
  run: CommandRunner = defaultCommandRunner,
): Promise<NativeRemoteControlStatus> {
  const res = await run(["agy", "remote-control", "status"]);
  return parseNativeRemoteControlStatus(res.stdout, res.stderr, res.exitCode);
}

export async function startNativeRemoteControl(
  opts?: { name?: string; sessionScoped?: boolean },
  run: CommandRunner = defaultCommandRunner,
): Promise<{ ok: boolean; message: string; status?: NativeRemoteControlStatus }> {
  const args = ["agy", "remote-control", "start"];
  if (opts?.name?.trim()) args.push("--name", opts.name.trim());
  if (opts?.sessionScoped) args.push("--session");

  const res = await run(args);
  if (res.exitCode !== 0) {
    const err = (res.stderr || res.stdout || `exit ${res.exitCode}`).split("\n")[0];
    return { ok: false, message: `agy remote-control start failed: ${err}` };
  }
  const status = await getNativeRemoteControlStatus(run);
  return {
    ok: true,
    message: status.instanceName
      ? `Native agy remote-control started (${status.instanceName})`
      : "Native agy remote-control daemon started",
    status,
  };
}

export async function stopNativeRemoteControl(
  run: CommandRunner = defaultCommandRunner,
): Promise<{ ok: boolean; message: string }> {
  const res = await run(["agy", "remote-control", "stop"]);
  if (res.exitCode !== 0) {
    const err = (res.stderr || res.stdout || `exit ${res.exitCode}`).split("\n")[0];
    return { ok: false, message: `agy remote-control stop failed: ${err}` };
  }
  return { ok: true, message: "Native agy remote-control daemon stopped" };
}
