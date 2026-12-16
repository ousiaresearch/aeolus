import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  formatOsc94Sequence,
  isOsc94Enabled,
  writeOsc94Progress,
} from "../src/utils/osc94Progress.js";
import {
  buildRemoteMicPlan,
  formatRemoteMicGuide,
  probeLocalMicTunnel,
} from "../src/utils/remoteMic.js";
import {
  AEOLUS_MCP_UI_RESOURCES,
  handleMcpJsonRpcRequest,
  listAeolusMcpTools,
} from "../src/store/mcpToolsServer.js";
import { createMission } from "../src/store/missions.js";

const REPO_ROOT = resolve(import.meta.dir, "..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("v0.2.0-rc2 Wave 4: Remote Mic, OSC 9;4 Terminal Progress & Antigravity App MCP Apps (ui://)", () => {
  test("Pillar 9: OSC 9;4 progress respects AGY_CLI_OSC94 overrides, terminal auto-detect & TTY gating", () => {
    expect(isOsc94Enabled({ AGY_CLI_OSC94: "on" })).toBe(true);
    expect(isOsc94Enabled({ AGY_CLI_OSC94: "off", TERM_PROGRAM: "ghostty" })).toBe(false);
    expect(isOsc94Enabled({ TERM_PROGRAM: "iTerm.app" })).toBe(true);
    expect(isOsc94Enabled({ TERM: "dumb" })).toBe(false);

    expect(formatOsc94Sequence("indeterminate")).toBe("\x1b]9;4;3;0\x07");
    expect(formatOsc94Sequence("normal", 64.4)).toBe("\x1b]9;4;1;64\x07");
    expect(formatOsc94Sequence("paused", 50)).toBe("\x1b]9;4;4;50\x07");
    expect(formatOsc94Sequence("clear")).toBe("\x1b]9;4;0;0\x07");

    const written: string[] = [];
    expect(
      writeOsc94Progress("indeterminate", undefined, {
        env: { AGY_CLI_OSC94: "on" },
        isTTY: false,
        write: (c) => written.push(c),
      }),
    ).toBe(false);
    expect(
      writeOsc94Progress("indeterminate", undefined, {
        env: { AGY_CLI_OSC94: "on" },
        isTTY: true,
        write: (c) => written.push(c),
      }),
    ).toBe(true);
    expect(written).toEqual(["\x1b]9;4;3;0\x07"]);
  });

  test("Pillar 9: aeolus remote mic builds SSH reverse tunnel plan, probes unused port safely & docs exist", async () => {
    const plan = buildRemoteMicPlan({ host: "ubuntu@vps.example.com", port: 4713 });
    expect(plan.localServeCmd).toBe("agy mic-serve --addr 127.0.0.1:4713");
    expect(plan.sshTunnelCmd).toBe("ssh -N -R 127.0.0.1:4713:127.0.0.1:4713 ubuntu@vps.example.com");
    expect(plan.remoteEnvCmd).toBe("ANTIGRAVITY_MIC=127.0.0.1:4713 aeolus");

    const guide = formatRemoteMicGuide(plan, false);
    expect(guide).toContain("agy mic-serve");
    expect(guide).toContain("ANTIGRAVITY_MIC");

    // Probing an unused high port returns false cleanly without throwing
    const reachable = await probeLocalMicTunnel(59871, 200);
    expect(reachable).toBe(false);

    const vpsDoc = readFileSync(join(REPO_ROOT, "docs", "VPS_DEPLOY.md"), "utf8");
    expect(vpsDoc).toContain("agy mic-serve");
  });

  test("Pillar 10: MCP server advertises resources capability, ui:// widgets & _meta.ui.resourceUri annotations", async () => {
    const dir = makeTempDir("aeolus-mcp-ui-");
    createMission({ goal: "Ship v0.2.0-rc2 cleanly", cwd: dir, remoteAgent: true }, { dir });

    // Tool definitions annotate briefing & missions with _meta.ui.resourceUri
    const tools = listAeolusMcpTools();
    expect(tools.length).toBe(28);
    const briefTool = tools.find((t) => t.name === "aeolus_daily_briefing");
    const missionTool = tools.find((t) => t.name === "aeolus_mission");
    expect(briefTool?._meta?.ui?.resourceUri).toBe("ui://aeolus/briefing");
    expect(missionTool?._meta?.ui?.resourceUri).toBe("ui://aeolus/missions");

    // initialize advertises tools + resources
    const init = await handleMcpJsonRpcRequest({ id: 1, method: "initialize", params: {} }, { dir });
    expect((init?.result as any)?.capabilities?.resources).toEqual({});

    // resources/list returns both ui:// widgets
    const listRes = await handleMcpJsonRpcRequest({ id: 2, method: "resources/list" }, { dir });
    const resources = (listRes?.result as any)?.resources ?? [];
    expect(resources.length).toBe(AEOLUS_MCP_UI_RESOURCES.length);
    expect(resources.map((r: any) => r.uri)).toEqual(["ui://aeolus/briefing", "ui://aeolus/missions"]);

    // resources/read renders live HTML cards for both URIs
    const briefRead = await handleMcpJsonRpcRequest(
      { id: 3, method: "resources/read", params: { uri: "ui://aeolus/briefing" } },
      { dir },
    );
    const briefHtml = (briefRead?.result as any)?.contents?.[0]?.text ?? "";
    expect(briefHtml.toLowerCase()).toContain("<!doctype html>");
    expect(briefHtml).toContain("Briefing");

    const misRead = await handleMcpJsonRpcRequest(
      { id: 4, method: "resources/read", params: { uri: "ui://aeolus/missions" } },
      { dir },
    );
    const misHtml = (misRead?.result as any)?.contents?.[0]?.text ?? "";
    expect(misHtml).toContain("Aeolus Autonomous Missions");
    expect(misHtml).toContain("Ship v0.2.0-rc2 cleanly");

    // Unknown URI returns clean JSON-RPC error
    const badRead = await handleMcpJsonRpcRequest(
      { id: 5, method: "resources/read", params: { uri: "ui://aeolus/nope" } },
      { dir },
    );
    expect(badRead?.error?.code).toBe(-32602);
  });
});
