import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildStreamJsonArgs,
  StreamJsonWorker,
  type SpawnedStreamProcess,
} from "../src/acp/streamJsonWorker.js";
import {
  compactIdleAgyConversations,
  parseAcpUsageReport,
} from "../src/store/agyConversations.js";
import {
  buildIdentitySystemPromptAppend,
  buildImaginePrompt,
  MAX_SYSTEM_PROMPT_APPEND_BYTES,
} from "../src/store/memory.js";
import {
  createMission,
  createWarmMissionExecutor,
  executeMissionStep,
  parseStartMissionArgs,
} from "../src/store/missions.js";
import {
  getDefaultProactiveConfig,
  runProactiveDreamTick,
  saveProactivePresence,
} from "../src/store/proactive.js";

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

function createMockStreamProcess(
  onWrite: (line: string, emit: (obj: Record<string, unknown>) => void) => void,
): { proc: SpawnedStreamProcess; close: (code?: number) => void } {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let resolveExit!: (code: number) => void;
  const enc = new TextEncoder();
  const stdout = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const exited = new Promise<number>((r) => {
    resolveExit = r;
  });
  let closed = false;
  const emit = (obj: Record<string, unknown>) => {
    if (!closed) controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
  };
  const close = (code = 0) => {
    if (closed) return;
    closed = true;
    try {
      controller.close();
    } catch {
      // ignore
    }
    resolveExit(code);
  };
  const proc: SpawnedStreamProcess = {
    stdin: {
      write(chunk) {
        const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        for (const line of text.split("\n")) {
          if (line.trim()) onWrite(line, emit);
        }
        return text.length;
      },
      end() {
        close(0);
      },
    },
    stdout,
    exited,
    kill() {
      close(0);
    },
  };
  return { proc, close };
}

describe("v0.2.0-rc2 Wave 1: Native Nano Banana /imagine, Warm stream-json Workers & Auto-Compact", () => {
  test("Pillar 1: /imagine defaults to native zero-key Nano Banana and archetypes receive concise hint", () => {
    const def = buildImaginePrompt("pixel art solar knight sprite sheet");
    expect(def.provider).toBe("native");
    expect(def.prompt).toContain("image-generator");
    expect(def.prompt).toContain("<aeolus-send-file");

    const byo = buildImaginePrompt("cyberpunk skyline --provider fal");
    expect(byo.provider).toBe("fal");
    expect(byo.cleanBrief).toBe("cyberpunk skyline");
    expect(byo.prompt).toContain("aeolus_generate_image");

    const dir = makeTempDir("aeolus-img-hint-");
    writeFileSync(join(dir, "SOUL.md"), "# Soul\nCreative game designer.\n");
    writeFileSync(join(dir, "onboarding.json"), JSON.stringify({ status: "completed", agentType: "gamedev" }));
    const gamedevPrompt = buildIdentitySystemPromptAppend(dir, { channel: "telegram" });
    expect(gamedevPrompt.append).toContain("image-generator");
    expect(Buffer.byteLength(gamedevPrompt.append ?? "", "utf8")).toBeLessThanOrEqual(MAX_SYSTEM_PROMPT_APPEND_BYTES);

    const engDir = makeTempDir("aeolus-img-eng-");
    writeFileSync(join(engDir, "SOUL.md"), "# Soul\nStaff engineer.\n");
    writeFileSync(join(engDir, "onboarding.json"), JSON.stringify({ status: "completed", agentType: "engineer" }));
    const engPrompt = buildIdentitySystemPromptAppend(engDir, { channel: "telegram" });
    expect(engPrompt.append ?? "").not.toContain("image-generator");
  });

  test("Pillar 2: Warm stream-json worker reuses process across turns, tracks cache, and powers missions", async () => {
    const args = buildStreamJsonArgs({
      cwd: "/tmp",
      model: "gemini-4-neon-high",
      effort: "high",
      ephemeralSettings: { enableTerminalSandbox: true },
      remoteAgent: true,
      remoteProject: "cloud-proj",
    });
    expect(args).toContain("--input-format");
    expect(args).toContain("stream-json");
    expect(args).toContain("--settings");
    expect(args).toContain("--remote-agent");
    expect(args).toContain("cloud-proj");

    let spawnCount = 0;
    let turnNum = 0;
    const worker = new StreamJsonWorker("test-warm", {
      cwd: "/tmp",
      idleTtlMs: 0,
      spawnFn: () => {
        spawnCount += 1;
        return createMockStreamProcess((_line, emit) => {
          turnNum += 1;
          emit({
            event: "result",
            status: "SUCCESS",
            conversation_id: "conv-warm-1",
            response: `Turn ${turnNum} complete`,
            usage: {
              input_tokens: 4000,
              output_tokens: 200,
              cache_read_tokens: turnNum === 1 ? 0 : 3500,
              total_tokens: 4200,
            },
          });
        }).proc;
      },
    });

    const t1 = await worker.sendTurn("First step");
    const t2 = await worker.sendTurn("Second step");
    expect(spawnCount).toBe(1);
    expect(t1.ok).toBe(true);
    expect(t1.reusedWarmWorker).toBe(false);
    expect(t2.ok).toBe(true);
    expect(t2.reusedWarmWorker).toBe(true);
    expect(worker.getStats().totalCacheReadTokens).toBe(3500);
    worker.close();

    // Mission integration with --remote flag + warm executor
    const parsed = parseStartMissionArgs("Run cloud build --remote --steps 4");
    expect(parsed.remoteAgent).toBe(true);
    const dir = makeTempDir("aeolus-warm-mis-");
    const created = createMission({ goal: parsed.goal, remoteAgent: parsed.remoteAgent, cwd: dir }, { dir });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    let missionSpawns = 0;
    let stepCalls = 0;
    const executor = createWarmMissionExecutor({
      workerOpts: {
        idleTtlMs: 0,
        spawnFn: () => {
          missionSpawns += 1;
          return createMockStreamProcess((_line, emit) => {
            stepCalls += 1;
            const body =
              stepCalls === 1
                ? `<mission-status>continue</mission-status><mission-summary>Built module</mission-summary><mission-next>Run tests</mission-next>`
                : `<mission-status>complete</mission-status><mission-summary>All tests passed</mission-summary>`;
            emit({ event: "result", status: "SUCCESS", response: body });
          }).proc;
        },
      },
    });
    const s1 = await executeMissionStep(created.mission.id, { dir, invokeStep: executor });
    const s2 = await executeMissionStep(created.mission.id, { dir, invokeStep: executor });
    expect(s1.ok).toBe(true);
    expect(s2.ok).toBe(true);
    expect(missionSpawns).toBe(1);
    if (s2.ok) expect(s2.mission.status).toBe("completed");
  });

  test("Pillar 3: ACP /usage parser extracts metrics and overnight /dream auto-compacts idle conversations", async () => {
    const parsed = parseAcpUsageReport(
      "Context window: 42.5%\nInput tokens: 120.5k · Output tokens: 8,400 · Cached read: 95k\nGemini 5h remaining: 84%\nClaude/GPT 5h remaining: 91%",
    );
    expect(parsed.contextUsedPct).toBe(42.5);
    expect(parsed.cumulativeInputTokens).toBe(120500);
    expect(parsed.cumulativeOutputTokens).toBe(8400);
    expect(parsed.cumulativeCachedTokens).toBe(95000);
    expect(parsed.geminiRemainingPct).toBe(84);
    expect(parsed.thirdPartyRemainingPct).toBe(91);

    const dir = makeTempDir("aeolus-compact-");
    let compactCalls = 0;
    const execFn = (args: string[]) => {
      compactCalls += 1;
      expect(args).toEqual(["conversations", "compact"]);
      return { ok: true, stdout: "Compacted 3 idle conversations (saved 14.2 MB)", stderr: "" };
    };
    const r1 = compactIdleAgyConversations({ dir, now: 1_000_000, execFn });
    expect(r1.ok).toBe(true);
    expect(r1.ran).toBe(true);
    expect(compactCalls).toBe(1);

    // Throttled within 24h unless force: true
    const r2 = compactIdleAgyConversations({ dir, now: 1_000_000 + 60_000, execFn });
    expect(r2.ran).toBe(false);
    expect(compactCalls).toBe(1);

    const r3 = compactIdleAgyConversations({ dir, now: 1_000_000 + 60_000, force: true, execFn });
    expect(r3.ran).toBe(true);
    expect(compactCalls).toBe(2);

    // Overnight /dream automatically compacts by default, and respects opt-out
    const dreamDir = makeTempDir("aeolus-dream-cmp-");
    saveProactivePresence(
      {
        config: getDefaultProactiveConfig("companion", { dir: dreamDir, enabled: true }),
        runtime: {
          lastUserActivityAt: new Date(Date.now() - 120 * 60_000).toISOString(),
          lastStatus: "idle",
          deliveredToday: 0,
          consecutiveUnanswered: 0,
          totalDelivered: 0,
          totalSilent: 0,
        },
      },
      dreamDir,
    );
    let dreamCompacts = 0;
    const res = await runProactiveDreamTick({
      dir: dreamDir,
      force: true,
      messages: [
        { role: "user", content: "Let's ship Aeolus v0.2.0-rc2 with warm stream-json missions" },
        { role: "assistant", content: "Done! Wired warm stream-json worker and overnight conversation compaction." },
      ],
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          durableFacts: ["Aeolus v0.2.0-rc2 uses warm stream-json workers"],
          openThreads: ["Finish Wave 2 plugin bundle"],
          resolvedThreads: [],
        }),
        stderr: "",
      }),
      compactFn: () => {
        dreamCompacts += 1;
        return { ok: true, ran: true, output: "Compacted 2 conversations" };
      },
    });
    expect(res.ran).toBe(true);
    expect(dreamCompacts).toBe(1);
    expect(res.compactResult?.ran).toBe(true);
  });
});
