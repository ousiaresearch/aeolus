import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import { AgyAcpClient } from "../src/acp/client.js";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import { ensureFreshQuota } from "../src/remote/runner.js";
import { runDreamSparkCuriosity } from "../src/store/dreamSparks.js";
import { dispatchFlowEvent, saveFlows } from "../src/store/flows.js";
import { createMission, executeMissionStep } from "../src/store/missions.js";
import {
  clearDiscoveredModelPools,
  classifyModelPoolStrict,
  DEFAULT_AUXILIARY_MODEL,
  parseAgyUsageJson,
  parseGroupDescriptionModels,
  resolveAuxiliaryModel,
  resolvePreferredModelId,
  suggestPivotModel,
  type FirstPartyQuotaSnapshot,
} from "../src/store/quota.js";
import { draftRoutineFromText } from "../src/store/routineDraft.js";
import { runColdBtwQuestion, runHeadlessReview } from "../src/store/workflows.js";
import { resolveThemeForModel } from "../src/themes/builtins.js";

afterEach(() => {
  clearDiscoveredModelPools();
});

function makeUsageJson(opts: {
  g5: number;
  gW: number;
  c5: number;
  cW: number;
  gDesc?: string;
  cDesc?: string;
}): string {
  return JSON.stringify({
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description:
              opts.gDesc ??
              "Models within this group: Gemini Neon, Gemini Carbon, Gemini Helium, Gemini Hydrogen, Orchestrator (Neon), Orchestrator (Carbon)",
            buckets: [
              { id: "gemini-5h", name: "5h", window: "5h", remaining_fraction: opts.g5 },
              { id: "gemini-weekly", name: "weekly", window: "weekly", remaining_fraction: opts.gW },
            ],
          },
          {
            name: "Claude and GPT models",
            description:
              opts.cDesc ??
              "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
            buckets: [
              { id: "3p-5h", name: "5h", window: "5h", remaining_fraction: opts.c5 },
              { id: "3p-weekly", name: "weekly", window: "weekly", remaining_fraction: opts.cW },
            ],
          },
        ],
      },
    },
  });
}

describe("v0.2.3 Track A · Models, Gemini Helium, Quota Telemetry & ACP", () => {
  test("classifies Helium & live codenames safely, parses groups[].description, and stays fail-closed for unknown models", () => {
    expect(classifyModelPoolStrict("gemini-helium-high")).toBe("gemini");
    expect(classifyModelPoolStrict("Gemini Helium (XHigh)")).toBe("gemini");
    expect(classifyModelPoolStrict("helium")).toBe("gemini");
    expect(classifyModelPoolStrict("gemini-4-argon")).toBe("gemini");
    expect(classifyModelPoolStrict("argon-low")).toBe("gemini");
    expect(classifyModelPoolStrict("gemini-4-hydrogen-medium")).toBe("gemini");
    expect(classifyModelPoolStrict("Gemini Hydrogen (Low)")).toBe("gemini");
    expect(classifyModelPoolStrict("claude-sonnet-5-5-high")).toBe("third_party");
    expect(classifyModelPoolStrict("claude-opus-5-5-medium")).toBe("third_party");

    // Word-boundary safety: substrings shouldn't falsely match codenames
    expect(classifyModelPoolStrict("carbonara-experimental")).toBe("unknown");
    expect(classifyModelPoolStrict("neonatal-model")).toBe("unknown");
    expect(classifyModelPoolStrict("totally-unknown-xyz-99")).toBe("unknown");
    expect(classifyModelPoolStrict("")).toBe("unknown");

    // Group description parsing handles new future codenames cleanly
    const desc =
      "Models within this group: Gemini Neon, Gemini Helium, Gemini Krypton, Orchestrator (Neon)";
    expect(parseGroupDescriptionModels(desc)).toEqual([
      "Gemini Neon",
      "Gemini Helium",
      "Gemini Krypton",
      "Orchestrator (Neon)",
    ]);
    // Prose without "Models within this group:" does not pollute classification
    expect(parseGroupDescriptionModels("Shared weekly and 5-hour limits apply.")).toEqual([]);

    const snap = parseAgyUsageJson(
      makeUsageJson({
        g5: 0.8,
        gW: 0.8,
        c5: 0.9,
        cW: 0.9,
        gDesc: "Models within this group: Gemini Neon, Gemini Helium, Gemini Krypton",
        cDesc: "Models within this group: Claude Opus 5.5, Claude Aurora 5.5",
      }),
    );
    expect(snap.gemini?.listedModels).toContain("Gemini Krypton");
    expect(classifyModelPoolStrict("gemini-krypton-high", snap)).toBe("gemini");
    expect(classifyModelPoolStrict("krypton-low")).toBe("gemini");
    expect(classifyModelPoolStrict("claude-aurora-5-5-high", snap)).toBe("third_party");
    expect(classifyModelPoolStrict("unrelated-vendor-model", snap)).toBe("unknown");

    // Clear registry restores fail-closed behavior for non-built-in codenames
    clearDiscoveredModelPools();
    expect(classifyModelPoolStrict("gemini-krypton-high")).toBe("gemini"); // matches "gemini"
    expect(classifyModelPoolStrict("krypton-low")).toBe("unknown");
  });

  test("suggestPivotModel uses Math.min(5h, weekly) headroom and includes Helium", () => {
    const models = [
      { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
      { modelId: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
      { modelId: "claude-sonnet-5-5-medium", name: "Claude Sonnet 5.5 (Medium)" },
    ];

    // Claude 5h is 100%, BUT Claude weekly is only 10% -> must NOT pivot from Gemini (40% 5h, 80% wk) into Claude!
    const claudeWeeklyExhausted = parseAgyUsageJson(
      makeUsageJson({ g5: 0.4, gW: 0.8, c5: 1.0, cW: 0.1 }),
    );
    const downshift = suggestPivotModel(claudeWeeklyExhausted, "gemini-4-neon-high", models);
    expect(downshift).not.toBeNull();
    expect(downshift?.poolChanged).toBe(false);
    expect(downshift?.targetModel.modelId).toBe("gemini-helium-medium");

    // Gemini weekly is 12% (5h is 90%) -> MUST pivot to Claude (5h 90%, wk 85%)
    const geminiWeeklyLow = parseAgyUsageJson(
      makeUsageJson({ g5: 0.9, gW: 0.12, c5: 0.9, cW: 0.85 }),
    );
    const crossPool = suggestPivotModel(geminiWeeklyLow, "gemini-4-neon-high", models);
    expect(crossPool?.poolChanged).toBe(true);
    expect(crossPool?.targetModel.modelId).toBe("claude-sonnet-5-5-medium");

    // When on Claude with 0% weekly, pivoting back to Gemini picks healthy Gemini model
    const backToGemini = suggestPivotModel(
      claudeWeeklyExhausted,
      "claude-sonnet-5-5-medium",
      models,
    );
    expect(backToGemini?.poolChanged).toBe(true);
    expect(backToGemini?.targetModel.modelId).toBe("gemini-4-neon-high");

    // When on Claude and Neon is absent, Helium is selected on pivot back
    const heliumOnly = [
      { modelId: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
      { modelId: "claude-sonnet-5-5-medium", name: "Claude Sonnet 5.5 (Medium)" },
    ];
    const backToHelium = suggestPivotModel(
      claudeWeeklyExhausted,
      "claude-sonnet-5-5-medium",
      heliumOnly,
    );
    expect(backToHelium?.targetModel.modelId).toBe("gemini-helium-medium");

    // General toggle avoids opposite pool at 0% weekly when current pool has headroom
    const claudeZeroWeekly = parseAgyUsageJson(
      makeUsageJson({ g5: 0.8, gW: 0.8, c5: 1.0, cW: 0 }),
    );
    const stayInGemini = suggestPivotModel(claudeZeroWeekly, "gemini-4-neon-high", models);
    expect(stayInGemini?.poolChanged).toBe(false);
    expect(stayInGemini?.targetModel.modelId).toBe("gemini-helium-medium");
  });

  test("refreshQuota deduplicates concurrent calls, fetchAcpUsageReport guards promptInFlight without mutating messages, and reconnect restores prevEffort", async () => {
    let fetchCalls = 0;
    let resolveFetch!: (q: FirstPartyQuotaSnapshot) => void;
    let onUpdate: ((u: Record<string, unknown>) => void) | undefined;
    let onExit: ((code: number | null) => void) | undefined;
    let setEffortCalls: Array<{ sid: string; effort: string }> = [];
    let sessionCounter = 0;
    let concurrentBusyDuringUsage = false;

    const snapTemplate = parseAgyUsageJson(makeUsageJson({ g5: 0.75, gW: 0.8, c5: 0.95, cW: 0.95 }));
    let blockFetch = false;

    const bridge = new RemoteAcpBridge({
      cwd: process.cwd(),
      estopPath: join(tmpdir(), `aeolus-v023-no-estop-${Date.now()}`),
      autoReconnect: false,
      fetchQuota: async () => {
        fetchCalls += 1;
        if (!blockFetch) return { ...snapTemplate, fetchedAt: Date.now() };
        return new Promise<FirstPartyQuotaSnapshot>((r) => {
          resolveFetch = r;
        });
      },
      createClient: (cOpts: AcpClientOptions): AcpClientLike => {
        onUpdate = (u) => cOpts.onSessionUpdate?.("sess-1", u);
        onExit = cOpts.onExit;
        return {
          async start() {
            return { protocolVersion: 1, agentInfo: { name: "MockAgy", version: "1.6.0" } };
          },
          async newSession() {
            sessionCounter += 1;
            return {
              sessionId: `sess-${sessionCounter}`,
              models: {
                availableModels: [
                  { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
                  { modelId: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
                ],
                currentModelId: "gemini-4-neon-high",
              },
              modes: {
                availableModes: [{ id: "default", name: "Default" }],
                currentModeId: "default",
              },
              configOptions: [
                { id: "thought_level", category: "thought_level", name: "Effort", currentValue: "medium" },
              ],
            };
          },
          async resumeSession(sid) {
            return {
              sessionId: sid,
              models: {
                availableModels: [
                  { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
                  { modelId: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
                ],
                currentModelId: "gemini-4-neon-high",
              },
              modes: {
                availableModes: [{ id: "default", name: "Default" }],
                currentModeId: "default",
              },
              configOptions: [
                { id: "thought_level", category: "thought_level", name: "Effort", currentValue: "medium" },
              ],
            };
          },
          async listSessions() {
            return [];
          },
          async setModel() {},
          async setMode() {},
          async setEffort(sid, effort) {
            setEffortCalls.push({ sid, effort });
            return effort;
          },
          async prompt(_sid, text) {
            if (text === "/usage") {
              // While /usage is running, bridge must report busy (promptInFlight=true)
              concurrentBusyDuringUsage = bridge.isBusy();
              onUpdate?.({
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Session tokens: 1200\nGemini Models 5h: 75%\n" },
              });
            }
            return { stopReason: "end_turn" };
          },
          respondPermission() {},
          cancel() {},
          close() {},
        };
      },
    });

    await bridge.start();
    const beforeRefreshCalls = fetchCalls;

    // 1. Concurrent refreshQuota calls share one in-flight promise
    blockFetch = true;
    const p1 = bridge.refreshQuota();
    const p2 = bridge.refreshQuota();
    const p3 = bridge.refreshQuota();
    expect(fetchCalls).toBe(beforeRefreshCalls + 1);
    resolveFetch({ ...snapTemplate, fetchedAt: Date.now() });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    blockFetch = false;

    // 2. fetchAcpUsageReport sets promptInFlight and does NOT mutate state.messages
    const msgsBefore = bridge.getSnapshot().messages.length;
    const report = await bridge.fetchAcpUsageReport();
    expect(concurrentBusyDuringUsage).toBe(true);
    expect(bridge.isBusy()).toBe(false);
    expect(bridge.getSnapshot().messages.length).toBe(msgsBefore);
    expect(report).not.toBeNull();

    // 3. Reconnect restores prevEffort alongside model/mode
    setEffortCalls = [];
    await bridge.setEffort("xhigh");
    expect(setEffortCalls).toEqual([{ sid: "sess-1", effort: "xhigh" }]);
    setEffortCalls = [];
    const reconnect = (bridge as unknown as { connectClient: (sid: string | null) => Promise<void> }).connectClient;
    await reconnect.call(bridge, "sess-1");
    expect(setEffortCalls).toEqual([{ sid: "sess-1", effort: "xhigh" }]);

    void onExit;
    bridge.close();
  });

  test("AgyAcpClient.pumpStdout flushes a trailing JSON-RPC line without newline at EOF", async () => {
    const client = new AgyAcpClient({ cwd: process.cwd() });
    const received: unknown[] = [];
    (client as unknown as { handleMessage: (m: unknown) => void }).handleMessage = (m) => {
      received.push(m);
    };
    const payload = JSON.stringify({ jsonrpc: "2.0", id: 42, result: { ok: true } });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });
    await (client as unknown as { pumpStdout: (s: ReadableStream<Uint8Array>) => Promise<void> }).pumpStdout(stream);
    expect(received).toEqual([{ jsonrpc: "2.0", id: 42, result: { ok: true } }]);
  });

  test("ensureFreshQuota refreshes only when missing, errored, or older than maxAgeMs", async () => {
    let calls = 0;
    const now = 1_750_000_000_000;
    const fresh = parseAgyUsageJson(makeUsageJson({ g5: 0.7, gW: 0.7, c5: 0.9, cW: 0.9 }), now);
    const stale = { ...fresh, fetchedAt: now - 130_000 };
    const errored: FirstPartyQuotaSnapshot = { fetchedAt: now, groups: [], error: "timeout" };

    // Missing -> refreshes
    let current: FirstPartyQuotaSnapshot | null = null;
    await ensureFreshQuota(
      () => current,
      async () => {
        calls += 1;
        current = fresh;
        return fresh;
      },
      120_000,
      now,
    );
    expect(calls).toBe(1);

    // Fresh -> skips refresh
    await ensureFreshQuota(
      () => current,
      async () => {
        calls += 1;
        return fresh;
      },
      120_000,
      now + 30_000,
    );
    expect(calls).toBe(1);

    // Stale -> refreshes
    current = stale;
    await ensureFreshQuota(
      () => current,
      async () => {
        calls += 1;
        return fresh;
      },
      120_000,
      now,
    );
    expect(calls).toBe(2);

    // Errored -> refreshes
    current = errored;
    await ensureFreshQuota(
      () => current,
      async () => {
        calls += 1;
        return fresh;
      },
      120_000,
      now,
    );
    expect(calls).toBe(3);
  });

  test("post-run quota refresh settles admission leases in missions, flows, and dreamSparks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-v023-settle-"));
    try {
      const now = new Date("2026-12-18T12:00:00Z");
      const preQuota = parseAgyUsageJson(
        makeUsageJson({ g5: 0.8, gW: 0.8, c5: 0.9, cW: 0.9 }),
        now.getTime(),
      );
      const postQuota = parseAgyUsageJson(
        makeUsageJson({ g5: 0.78, gW: 0.79, c5: 0.9, cW: 0.9 }),
        now.getTime() + 5_000,
      );

      // Mission step calls refreshQuota post-run
      let missionRefreshes = 0;
      const created = createMission({ goal: "Verify settlement", cwd: dir }, { dir });
      expect(created.ok).toBe(true);
      if (created.ok) {
        const res = await executeMissionStep(created.mission.id, {
          dir,
          now,
          admission: {
            quota: preQuota,
            availableModels: [{ modelId: "gemini-helium-medium", name: "Gemini Helium (Medium)" }],
            upperOverrideBps: [300, 100],
            refreshQuota: async () => {
              missionRefreshes += 1;
              return postQuota;
            },
            enforceAdmission: true,
          },
          invokeStep: async () => ({
            ok: true,
            text: '{"status":"continue","summary":"step done","nextAction":"next"}',
          }),
        });
        expect(res.ok).toBe(true);
        expect(missionRefreshes).toBe(1);
      }

      // Flow prompt action calls refreshQuota post-run
      let flowRefreshes = 0;
      saveFlows(
        [
          {
            id: "f-settle",
            name: "Settle flow",
            enabled: true,
            trigger: "watch_fail",
            actions: [{ kind: "prompt", arg: "triage" }],
            cooldownSec: 0,
            runCount: 0,
            createdAt: now.toISOString(),
          },
        ],
        dir,
      );
      await dispatchFlowEvent(
        { trigger: "watch_fail", source: "api", summary: "down" },
        {
          dir,
          estopActive: false,
          now,
          admission: {
            quota: preQuota,
            availableModels: [{ modelId: "gemini-helium-low", name: "Gemini Helium (Low)" }],
            upperOverrideBps: [200, 100],
            refreshQuota: async () => {
              flowRefreshes += 1;
              return postQuota;
            },
            enforceAdmission: true,
          },
          executors: {
            prompt: async () => ({ status: "completed", output: "ok" }),
          },
        },
      );
      expect(flowRefreshes).toBe(1);

      // Dream spark calls refreshQuota post-run
      let sparkRefreshes = 0;
      await runDreamSparkCuriosity(
        [{ role: "user", content: "I love acoustic resonators" }],
        {
          dir,
          now,
          force: true,
          quota: preQuota,
          availableModels: [{ modelId: "gemini-4-hydrogen-low", name: "Gemini Hydrogen (Low)" }],
          upperOverrideBps: [200, 100],
          refreshQuota: async () => {
            sparkRefreshes += 1;
            return postQuota;
          },
          enforceAdmission: true,
          runCommand: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({ skip: true }),
            stderr: "",
          }),
        },
      );
      expect(sparkRefreshes).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("workflows headless agy -p commands include --disable-slash-commands and --print-timeout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-v023-wf-"));
    try {
      const captured: string[][] = [];
      const res = await runHeadlessReview({
        cwd: dir,
        arg: "cross",
        currentModelId: "gemini-4-neon-high",
        models: [
          { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
          { modelId: "claude-sonnet-5-5-medium", name: "Claude Sonnet 5.5 (Medium)" },
        ],
        runCommand: async (cmd) => {
          captured.push(cmd);
          if (cmd[0] === "git") return { exitCode: 0, stdout: "+const a = 1;", stderr: "" };
          return { exitCode: 0, stdout: "Clean diff.", stderr: "" };
        },
      });
      expect(res.ok).toBe(true);
      const agyCmd = captured.find((c) => c[0] === "agy")!;
      expect(agyCmd).toContain("--disable-slash-commands");
      expect(agyCmd).toContain("--print-timeout");

      const btwCaptured: string[][] = [];
      const btw = await runColdBtwQuestion("quick check?", "context", async (cmd) => {
        btwCaptured.push(cmd);
        return { exitCode: 0, stdout: "All good.", stderr: "" };
      });
      expect(btw.ok).toBe(true);
      expect(btwCaptured[0]).toContain("--disable-slash-commands");
      expect(btwCaptured[0]).toContain("--print-timeout");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("helium-2 theme matches Gemini Helium models and catalog resolution avoids legacy names", () => {
    expect(resolveThemeForModel("gemini-helium-high").id).toBe("helium-2");
    expect(resolveThemeForModel("gemini-4-helium-low").id).toBe("helium-2");
    expect(resolveThemeForModel("Gemini Helium (XHigh)").id).toBe("helium-2");
    expect(DEFAULT_AUXILIARY_MODEL).toBe("Gemini Hydrogen");

    const catalog = [
      { modelId: "gemini-helium-low", name: "Gemini Helium (Low)" },
      { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
    ];
    expect(resolvePreferredModelId(catalog, { tier: "fast" })).toBe("gemini-helium-low");
    expect(resolvePreferredModelId(catalog, { tier: "flagship" })).toBe("gemini-4-neon-high");
    expect(resolveAuxiliaryModel({ availableModels: catalog })).toBe("gemini-helium-low");

    const draft = draftRoutineFromText({
      text: "follow rss rust releases at 9am",
      availableModels: catalog,
    });
    expect(draft.model).toBe("gemini-helium-low");
  });
});
