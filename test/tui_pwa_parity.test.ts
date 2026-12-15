import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { appReducer, createInitialAppState } from "../src/store/appStore.js";

function makeMockBridge(dir: string): RemoteAcpBridge {
  const snap = {
    connected: true,
    busy: false,
    paused: false,
    cwd: dir,
    sessionId: "sess-1",
    sessionTitle: "Parity Test",
    currentModelId: "gemini-3-flash",
    currentModeId: "default",
    currentEffort: "high",
    models: [],
    modes: [],
    sessions: [],
    messages: [],
    pendingPermission: null,
    onboardingActive: false,
    pendingHatch: null,
    agentType: "default",
    agentTypes: [],
    proactive: null,
    quota: null,
    contextTokens: 0,
    contextWindow: 1_000_000,
    updatedAt: new Date().toISOString(),
  } as unknown as BridgeSnapshot;
  return {
    getSnapshot: () => snap,
    getOnboardingDir: () => dir,
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

describe("OpenTUI & Mobile Web PWA Fleet/Packs Parity", () => {
  test("TUI appReducer supports SET_OVERLAY for fleet and packs modals", () => {
    const init = createInitialAppState({
      cwd: "/tmp",
      gitBranch: "main",
      themeId: "aeolus-neon",
      autoThemeByModel: false,
      eikonPreset: "braille",
      pinnedEikonId: null,
      showSidebar: true,
      showThoughtCloud: false,
      soundEnabled: false,
      customizations: {
        skills: [],
        agents: [],
        rules: [],
        hooks: [],
        mcpServers: [],
      },
    });
    const s1 = appReducer(init, { type: "SET_OVERLAY", overlay: "fleet" });
    expect(s1.activeOverlay).toBe("fleet");
    const s2 = appReducer(s1, { type: "SET_OVERLAY", overlay: "packs" });
    expect(s2.activeOverlay).toBe("packs");
    const s3 = appReducer(s2, { type: "SET_OVERLAY", overlay: null });
    expect(s3.activeOverlay).toBeNull();
  });

  test("Mobile Web PWA exposes auth-gated GET /api/fleet & GET /api/packs and renders Fleet/Packs chips", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-pwa-parity-"));
    try {
      const token = "parity-test-secret-token";
      const handler = createMobileWebFetchHandler({
        bridge: makeMockBridge(tmp),
        token,
      });

      // Unauthorized requests blocked
      const unauthFleet = await handler(new Request("http://127.0.0.1:7878/api/fleet"));
      expect(unauthFleet?.status).toBe(401);
      const unauthPacks = await handler(new Request("http://127.0.0.1:7878/api/packs"));
      expect(unauthPacks?.status).toBe(401);

      // Authorized GET /api/fleet
      const fleetRes = await handler(
        new Request("http://127.0.0.1:7878/api/fleet", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(fleetRes?.status).toBe(200);
      expect(fleetRes?.headers.get("Cache-Control")).toBe("no-store");
      const fleetJson = (await fleetRes!.json()) as { ok: boolean; profiles: unknown[]; relays: unknown[] };
      expect(fleetJson.ok).toBe(true);
      expect(Array.isArray(fleetJson.profiles)).toBe(true);
      expect(Array.isArray(fleetJson.relays)).toBe(true);

      // Authorized GET /api/packs returns all 7 curated packs
      const packsRes = await handler(
        new Request("http://127.0.0.1:7878/api/packs", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(packsRes?.status).toBe(200);
      const packsJson = (await packsRes!.json()) as {
        ok: boolean;
        packs: Array<{ id: string; verdict: string }>;
      };
      expect(packsJson.ok).toBe(true);
      const ids = packsJson.packs.map((p) => p.id);
      expect(ids).toContain("chief-of-staff");
      expect(ids).toContain("game-playtester");
      expect(ids).toContain("study-tutor");
      expect(packsJson.packs.every((p) => p.verdict !== "blocked")).toBe(true);

      // Mobile PWA HTML includes chips & sheet loaders
      const html = buildMobileAppHtml();
      expect(html).toContain('data-sheet="fleet"');
      expect(html).toContain('data-sheet="packs"');
      expect(html).toContain("loadFleetSheet");
      expect(html).toContain("loadPacksSheet");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
