import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { ConfigView } from "../src/components/ConfigView.js";
import {
  buildSystemdUnitFile,
  getDaemonStatus,
  installAndStartDaemon,
  stopDaemon,
  SYSTEMD_SERVICE_NAME,
  uninstallDaemon,
} from "../src/remote/daemon.js";
import { DEFAULT_REMOTE_CONFIG, type RemoteConfig } from "../src/remote/remoteConfig.js";
import { normalizePublicHttpsUrl, startCellularTunnel } from "../src/remote/tunnel.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { resolveSelfInvocation } from "../src/runtime/selfBinary.js";
import { createInitialAppState } from "../src/store/appStore.js";
import {
  buildAcpArgsFromConfig,
  DEFAULT_TUI_CONFIG,
  describeEffectiveAcpCommand,
  type AgyTuiConfig,
} from "../src/store/discovery.js";
import { DEFAULT_TOKEN_GUARD_CONFIG, type TokenGuardConfig } from "../src/store/tokenGuardConfig.js";
import { resolveTheme } from "../src/themes/builtins.js";

describe("CLI <-> Config Tab parity & Named Cloudflare Tunnel hardening", () => {
  test("parseCliArgs parses all symmetric startup, ACP, and named-tunnel flags", () => {
    const parsed = parseCliArgs([
      "--model",
      "gemini-4-neon-high",
      "--effort",
      "xhigh",
      "--mode",
      "plan",
      "--sandbox",
      "--yolo",
      "--process-per-session",
      "--disable-telemetry",
      "--no-default-customizations",
      "--ide-mcp-port",
      "9222",
      "--log-file",
      "/tmp/acp.log",
      "--remote-control",
    ]);

    expect(parsed.model).toBe("gemini-4-neon-high");
    expect(parsed.effort).toBe("xhigh");
    expect(parsed.mode).toBe("plan");
    expect(parsed.remoteControl).toBe(true);
    expect(parsed.extraAcpArgs).toContain("--sandbox");
    expect(parsed.extraAcpArgs).toContain("--dangerously-skip-permissions");
    expect(parsed.extraAcpArgs).toContain("--process-per-session");
    expect(parsed.extraAcpArgs).toContain("--disable-telemetry");
    expect(parsed.extraAcpArgs).toContain("--include-default-customizations=false");
    expect(parsed.extraAcpArgs).toContain("--ide-mcp-port");
    expect(parsed.extraAcpArgs).toContain("9222");
    expect(parsed.extraAcpArgs).toContain("--log-file");

    const remoteParsed = parseCliArgs([
      "daemon",
      "install",
      "--tunnel",
      "cloudflared-named",
      "--tunnel-name",
      "ousia-vault",
      "--tunnel-url",
      "https://agy.example.com",
    ]);
    expect(remoteParsed.remote.tunnelMode).toBe("cloudflared-named");
    expect(remoteParsed.remote.tunnelName).toBe("ousia-vault");
    expect(remoteParsed.remote.tunnelUrl).toBe("https://agy.example.com");

    expect(parseCliArgs(["--version"]).command).toBe("version");
    expect(parseCliArgs(["-v"]).command).toBe("version");
    const plug = parseCliArgs(["plugin", "install"]);
    expect(plug.command).toBe("plugin");
    expect(plug.subArgs).toEqual(["install"]);

    // Compiled standalone binary re-invokes itself directly without `bun run`
    expect(resolveSelfInvocation({ forceCompiled: true })).toEqual([process.execPath]);
    const standaloneUnit = buildSystemdUnitFile({
      execPrefix: ["/home/ubuntu/.local/bin/aeolus"],
      bunBin: "",
      entryScript: "",
      cwd: "/home/ubuntu",
      port: 8787,
      host: "127.0.0.1",
      tunnelMode: "cloudflared-named",
      withWeb: true,
      withTelegram: true,
      homeDir: "/home/ubuntu",
    });
    expect(standaloneUnit).toContain(
      "ExecStart=/home/ubuntu/.local/bin/aeolus remote --daemon-child",
    );
    expect(standaloneUnit).not.toContain("bun run");
  });

  test("buildAcpArgsFromConfig merges persisted flags with CLI overrides without duplicates", () => {
    const cfg: Partial<AgyTuiConfig> = {
      acpSandbox: true,
      acpProcessPerSession: true,
      acpDisableTelemetry: true,
      acpIncludeDefaultCustomizations: false,
      acpAgent: "researcher",
      acpAddDirs: ["/tmp/extra-a", "/tmp/extra-b"],
      acpIdeMcpPort: 8080,
    };

    const merged = buildAcpArgsFromConfig(cfg, [
      "--sandbox",
      "--agent",
      "override-agent",
      "--add-dir",
      "/tmp/extra-a",
    ]);

    // `--sandbox` and `--agent` should not be duplicated when CLI overrides them
    expect(merged.filter((a) => a === "--sandbox").length).toBe(1);
    expect(merged.filter((a) => a === "--agent").length).toBe(1);
    expect(merged).toContain("override-agent");
    expect(merged).not.toContain("researcher");
    expect(merged).toContain("--process-per-session");
    expect(merged).toContain("--disable-telemetry");
    expect(merged).toContain("--include-default-customizations=false");
    expect(merged).toContain("--ide-mcp-port");
    expect(merged).toContain("8080");
    // `/tmp/extra-a` deduped; `/tmp/extra-b` kept
    expect(merged.filter((a) => a === "/tmp/extra-a").length).toBe(1);
    expect(merged).toContain("/tmp/extra-b");

    const cmd = describeEffectiveAcpCommand({ acpSandbox: true });
    expect(cmd).toBe("agy acp --sandbox");
  });

  test("normalizePublicHttpsUrl and cloudflared-named error handling work cleanly", async () => {
    expect(normalizePublicHttpsUrl("agy.example.com/")).toBe("https://agy.example.com");
    expect(normalizePublicHttpsUrl("https://agy.example.com///")).toBe("https://agy.example.com");
    expect(normalizePublicHttpsUrl("   ")).toBeNull();

    const res = await startCellularTunnel(
      { mode: "cloudflared-named", localPort: 8787 },
      async () => ({ exitCode: 1, stdout: "", stderr: "" }),
    );
    expect(res.provider).toBe("none");
    expect(res.error).toBeTruthy();
  });

  test("Linux systemd --user unit builder and lifecycle work cleanly for VPS deploys", async () => {
    const unit = buildSystemdUnitFile({
      bunBin: "/home/ubuntu/.bun/bin/bun",
      entryScript: "/home/ubuntu/aeolus/src/index.tsx",
      cwd: "/home/ubuntu",
      port: 8787,
      host: "127.0.0.1",
      tunnelMode: "cloudflared-named",
      withWeb: true,
      withTelegram: true,
      homeDir: "/home/ubuntu",
      stdoutLog: "/home/ubuntu/.gemini/aeolus/logs/remote.log",
      stderrLog: "/home/ubuntu/.gemini/aeolus/logs/remote.err.log",
    });

    expect(unit).toContain("[Unit]");
    expect(unit).toContain("Aeolus Remote Hub");
    expect(unit).toContain("ExecStart=/home/ubuntu/.bun/bin/bun run /home/ubuntu/aeolus/src/index.tsx remote --daemon-child --no-qr --cwd /home/ubuntu --port 8787 --host 127.0.0.1 --tunnel cloudflared-named --telegram");
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("WantedBy=default.target");

    const dir = mkdtempSync(join(tmpdir(), "aeolus-systemd-test-"));
    const unitPath = join(dir, SYSTEMD_SERVICE_NAME);
    const statePath = join(dir, "remote-daemon.json");
    const pidPath = join(dir, "remote-daemon.pid");
    const commands: string[][] = [];

    const mockRun = async (cmd: string[]) => {
      commands.push(cmd);
      if (cmd[0] === "systemctl" && cmd[2] === "is-active") {
        return { exitCode: 0, stdout: "active\n", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    try {
      const inst = await installAndStartDaemon({
        cwd: dir,
        port: 8787,
        tunnelMode: "cloudflared-named",
        systemdUnitPath: unitPath,
        remoteConfigPath: join(dir, "remote.json"),
        platform: "linux",
        runCommand: mockRun,
      });
      expect(inst.ok).toBe(true);
      expect(inst.message).toContain(SYSTEMD_SERVICE_NAME);
      const written = readFileSync(unitPath, "utf8");
      expect(written).toContain("--host 127.0.0.1");
      expect(commands.some((c) => c.join(" ") === "systemctl --user daemon-reload")).toBe(true);
      expect(
        commands.some((c) => c.join(" ") === `systemctl --user enable --now ${SYSTEMD_SERVICE_NAME}`),
      ).toBe(true);

      const st = await getDaemonStatus({
        systemdUnitPath: unitPath,
        statePath,
        platform: "linux",
        runCommand: mockRun,
      });
      expect(st.plistInstalled).toBe(true);
      expect(st.launchdLoaded).toBe(true);

      const stopped = await stopDaemon({
        systemdUnitPath: unitPath,
        statePath,
        pidPath,
        platform: "linux",
        runCommand: mockRun,
      });
      expect(stopped.ok).toBe(true);

      const uninst = await uninstallDaemon({
        systemdUnitPath: unitPath,
        statePath,
        pidPath,
        platform: "linux",
        runCommand: mockRun,
      });
      expect(uninst.ok).toBe(true);
      expect(uninst.message).toContain("systemd user service");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ConfigView switches across all 5 sections and triggers CLI/Guardrail/Remote updates", async () => {
    const state = createInitialAppState({
      cwd: "/tmp/demo",
      gitBranch: "main",
      themeId: "atelier",
      autoThemeByModel: false,
      eikonPreset: "braille",
      pinnedEikonId: null,
      showSidebar: true,
      showThoughtCloud: true,
      soundEnabled: false,
      tokenGuard: { ...DEFAULT_TOKEN_GUARD_CONFIG },
      customizations: { skills: [], agents: [], rules: [], hooks: [], mcpServers: [] },
    });
    const theme = resolveTheme("atelier");
    let cfg: AgyTuiConfig = { ...DEFAULT_TUI_CONFIG };
    let tg: TokenGuardConfig = { ...DEFAULT_TOKEN_GUARD_CONFIG };
    let remote: RemoteConfig = { ...DEFAULT_REMOTE_CONFIG };
    let restarted = false;

    const setup = await testRender(
      <ConfigView
        state={state}
        theme={theme}
        width={120}
        focused
        tuiConfig={cfg}
        remoteConfig={remote}
        activeAcpCommand="agy acp"
        localCloudflareTunnels={[{ id: "t1", name: "ousia-vault" }]}
        onSelectTheme={() => {}}
        onSelectModel={() => {}}
        onSelectMode={() => {}}
        onSetEffort={() => {}}
        onToggleAutoMorph={() => {}}
        onToggleEikonPreset={() => {}}
        onToggleSound={() => {}}
        onToggleSidebar={() => {}}
        onToggleThought={() => {}}
        onUpdateTuiConfig={(patch) => {
          cfg = { ...cfg, ...patch };
        }}
        onUpdateTokenGuard={(patch) => {
          tg = { ...tg, ...patch };
        }}
        onUpdateRemoteConfig={(patch) => {
          remote = { ...remote, ...patch };
        }}
        onRestartAcp={() => {
          restarted = true;
        }}
      />,
      { width: 120, height: 34 },
    );

    await setup.renderOnce();
    let frame = setup.captureCharFrame();
    expect(frame).toContain("Elemental Themes, Models & Cockpit Settings");
    expect(frame).toContain("[1] Appearance");
    expect(frame).toContain("[3] CLI/ACP");
    expect(frame).toContain("[4] Guardrails");
    expect(frame).toContain("[5] Remote");

    // Switch to Section 3 (CLI & ACP Flags) and toggle --sandbox + press r to restart ACP
    setup.mockInput.pressKey("3");
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("CLI & agy acp Launch Arguments");
    expect(frame).toContain("Terminal Sandbox");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(cfg.acpSandbox).toBe(true);
    setup.mockInput.pressKey("r");
    await setup.renderOnce();
    expect(restarted).toBe(true);

    // Switch to Section 4 (Guardrails) and toggle Master plugin switch
    setup.mockInput.pressKey("4");
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("Unified aeolus-guard Plugin");
    expect(frame).toContain("Guardrail Plugin Master");
    expect(frame).toContain("Context Pin Thresholds");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tg.enabled).toBe(false);
    // Wrap-scroll to bottom to confirm Verify-on-Stop & Post-Edit Syntax items render cleanly
    setup.mockInput.pressArrow("up");
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("Verify-on-Stop Gate");
    expect(frame).toContain("Post-Edit Syntax / LSP");

    // Switch to Section 5 (Remote & Tunnel) and cycle Tunnel Mode
    setup.mockInput.pressKey("5");
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("Remote Hub, Cellular Tunnel & Telegram");
    expect(frame).toContain("Cellular Tunnel Mode");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(remote.tunnelMode).toBe("cloudflared-named");

    setup.renderer.destroy();
  });
});
