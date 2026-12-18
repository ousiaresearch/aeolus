import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { callAeolusMcpTool, listAeolusMcpTools } from "../src/store/mcpToolsServer.js";
import { commitPendingHatch, parseHatchDirectives, stagePendingHatch } from "../src/store/onboarding.js";
import {
  addProjectBookmark,
  applyProjectCommand,
  getProjectsPath,
  inspectProjectWorkspace,
} from "../src/store/projects.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import type { BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";

describe("Multi-Project Switcher (/project) & First-60-Seconds Polish", () => {
  let rootDir = "";
  let profileDir = "";
  let gameDir = "";
  let appDir = "";

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), "aeolus-proj-"));
    profileDir = join(rootDir, "profile");
    gameDir = join(rootDir, "solar-blade");
    appDir = join(rootDir, "aeolus-app");
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(join(gameDir, ".aeolus", "memory"), { recursive: true });
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(gameDir, "project.godot"), "[application]\n", "utf8");
    writeFileSync(join(gameDir, ".aeolus", "memory", "MEMORY.md"), "# Game Memory\n", "utf8");
    writeFileSync(join(appDir, "bun.lock"), "", "utf8");
    writeFileSync(join(appDir, "tsconfig.json"), "{}", "utf8");
  });

  afterEach(() => {
    if (rootDir) rmSync(rootDir, { recursive: true, force: true });
  });

  test("bookmarks projects at 0o600, rejects root/$HOME, inspects stack/memory & switches cleanly", () => {
    expect(addProjectBookmark({ name: "home", path: homedir(), dir: profileDir }).ok).toBe(false);
    expect(addProjectBookmark({ name: "root", path: "/", dir: profileDir }).ok).toBe(false);

    const added = applyProjectCommand(`add solar-blade ${gameDir} --desc "indie action RPG"`, {
      dir: profileDir,
      cwd: appDir,
    });
    expect(added.ok).toBe(true);
    expect(added.message).toContain("godot");
    expect(statSync(getProjectsPath(profileDir)).mode & 0o777).toBe(0o600);

    const info = inspectProjectWorkspace(gameDir);
    expect(info.stack).toContain("godot");
    expect(info.hasProjectMemory).toBe(true);

    const pathOut = applyProjectCommand("path solar-blade", { dir: profileDir });
    expect(pathOut.ok).toBe(true);
    expect(pathOut.rawPath).toBe(gameDir);

    const sw = applyProjectCommand("solar-blade", { dir: profileDir, cwd: appDir });
    expect(sw.ok).toBe(true);
    expect(sw.switchTo?.path).toBe(gameDir);
    expect(sw.message).toContain("project memory loaded");

    const rm = applyProjectCommand("rm solar-blade", { dir: profileDir });
    expect(rm.ok).toBe(true);
  });

  test("exposes aeolus_projects MCP tool and PWA /api/projects + workspace switch", async () => {
    expect(listAeolusMcpTools().length).toBe(32);
    expect(listAeolusMcpTools().some((t) => t.name === "aeolus_projects")).toBe(true);

    addProjectBookmark({ name: "solar-blade", path: gameDir, dir: profileDir });
    const mcp = await callAeolusMcpTool("aeolus_projects", {}, { dir: profileDir, cwd: appDir });
    expect(mcp.isError).toBeFalsy();
    expect(mcp.content[0]?.text).toContain("solar-blade");
    expect(mcp.content[0]?.text).toContain("godot");

    let switchedTo = "";
    const snap = {
      connected: true,
      busy: false,
      paused: false,
      cwd: appDir,
      sessionId: "sess-proj",
      sessionTitle: "Proj Test",
      currentModelId: "gemini-2.5-pro",
      currentModeId: "default",
      effort: "medium",
      messages: [],
      pendingPermissions: [],
      models: [],
      modes: [],
      quota: null,
      contextTokensUsed: 0,
      contextTokensLimit: 200000,
      activeToolCalls: [],
      statusText: "idle",
    } as unknown as BridgeSnapshot;
    const bridge = {
      getSnapshot: () => snap,
      getOnboardingDir: () => profileDir,
      isBusy: () => false,
      broadcastSnapshot: () => {},
      switchWorkspace: async (p: string) => {
        switchedTo = p;
        return { ok: true, message: `Switched to ${p}` };
      },
    } as unknown as RemoteAcpBridge;

    const handler = createMobileWebFetchHandler({ bridge, token: "tok-proj" });
    const unauth = await handler(new Request("http://localhost/api/projects"));
    expect(unauth?.status).toBe(401);

    const listRes = await handler(
      new Request("http://localhost/api/projects", {
        headers: { Authorization: "Bearer tok-proj" },
      }),
    );
    expect(listRes?.status).toBe(200);
    const listJson = (await listRes?.json()) as { projects: Array<{ name: string }> };
    expect(listJson.projects[0]?.name).toBe("solar-blade");

    const swRes = await handler(
      new Request("http://localhost/api/action", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok-proj",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type: "project_cmd", args: "switch solar-blade" }),
      }),
    );
    expect(swRes?.status).toBe(200);
    expect(switchedTo).toBe(gameDir);
  });

  test("commitPendingHatch includes the First-60-Seconds Quick Wins footer", () => {
    const parsed = parseHatchDirectives(
      '<aeolus-hatch>\n<file name="IDENTITY.md">- Name: Helios\n- Sigil: ☀</file>\n<file name="SOUL.md">Warm sparring partner.</file>\n</aeolus-hatch>',
      { agentType: "companion" },
    );
    const staged = stagePendingHatch(parsed, { dir: profileDir, surface: "telegram" });
    const committed = commitPendingHatch(staged.id, { dir: profileDir, surface: "telegram" });
    expect(committed.ok).toBe(true);
    expect(committed.message).toContain("Next 60s:");
    expect(committed.message).toContain("/briefing");
    expect(committed.message).toContain("/connect gmail");
    expect(committed.message).toContain("/fleet council");
  });
});
