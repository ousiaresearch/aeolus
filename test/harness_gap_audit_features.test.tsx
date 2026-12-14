import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { EmbeddedTerminalDrawer } from "../src/components/EmbeddedTerminalDrawer.js";
import {
  RemoteAcpBridge,
  type AcpClientLike,
} from "../src/remote/acpBridge.js";
import { relayProactiveNotification } from "../src/remote/channelRelay.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import {
  buildWebhookPrompt,
  createWebhookTrigger,
  removeWebhookTrigger,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/remote/webhooks.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import {
  generateShellCompletion,
  parseCompletionShell,
} from "../src/setup/completions.js";
import { appReducer, createInitialAppState } from "../src/store/appStore.js";
import {
  buildCiFixPrompt,
  buildPrCreatePrompt,
  buildPrReviewPrompt,
  formatCiChecksSummary,
  formatPrListSummary,
  getPrChecksStatus,
  listOpenPullRequests,
} from "../src/store/ghWorkflows.js";
import {
  loadProjectPolicy,
  matchAllowRules,
  staticScreenPermission,
} from "../src/store/guardian.js";
import {
  formatLspReport,
  parseGoVetDiagnostics,
  parsePyrightJson,
  parseTscDiagnostics,
} from "../src/store/lspClient.js";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import {
  computeQuotaBurnForecast,
  recordQuotaSample,
  type FirstPartyQuotaSnapshot,
} from "../src/store/quota.js";
import {
  maybeStageAutoMemory,
  searchSemanticMemory,
} from "../src/store/semanticMemory.js";
import {
  checkForAeolusUpdate,
  isNewerVersion,
  normalizeVersionTag,
} from "../src/store/updateCheck.js";
import {
  parseBatchArgs,
  WorktreeSwarmCoordinator,
} from "../src/store/worktreeSwarm.js";
import { resolveTheme } from "../src/themes/builtins.js";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeFakeBridgeClient(opts?: {
  onPrompt?: (
    text: string,
    images?: Array<{ mimeType: string; data: string }>,
    audio?: Array<{ mimeType: string; data: string }>,
  ) => Promise<{ stopReason?: string; usage?: { inputTokens?: number; cachedReadTokens?: number } }>;
  onCancel?: () => void;
}) {
  const prompts: Array<{
    text: string;
    images?: Array<{ mimeType: string; data: string }>;
    audio?: Array<{ mimeType: string; data: string }>;
  }> = [];
  let sessionUpdateCb: ((sid: string, update: Record<string, unknown>) => void) | null = null;
  let cancelCount = 0;

  const client: AcpClientLike = {
    async start() {
      return { protocolVersion: 1, agentInfo: { name: "FakeACP", version: "1.5.30" } };
    },
    async newSession() {
      return {
        sessionId: "sess-gap-test",
        models: { currentModelId: "gemini-4-neon-high", availableModels: [] },
        modes: { currentModeId: "default", availableModes: [] },
      };
    },
    async listSessions() {
      return [];
    },
    async resumeSession(sessionId) {
      return { sessionId };
    },
    async setMode() {},
    async setModel() {},
    async prompt(_sid, text, images, audio) {
      prompts.push({ text, images, audio });
      if (opts?.onPrompt) {
        return await opts.onPrompt(text, images, audio);
      }
      return { stopReason: "end_turn", usage: { inputTokens: 1200, cachedReadTokens: 0 } };
    },
    cancel() {
      cancelCount++;
      opts?.onCancel?.();
    },
    respondPermission() {},
    close() {},
  };

  return {
    client,
    prompts,
    getCancelCount: () => cancelCount,
    emitUpdate: (update: Record<string, unknown>) => sessionUpdateCb?.("sess-gap-test", update),
    bindFactory: () => (cOpts: { onSessionUpdate?: (sid: string, u: Record<string, unknown>) => void }) => {
      sessionUpdateCb = cOpts.onSessionUpdate ?? null;
      return client;
    },
  };
}

describe("Gap Audit 1 — Webhooks, PWA Multimodal Upload, SW & Channel Relay", () => {
  test("HMAC-SHA256 webhook verification, POST /api/webhook/:id, POST /api/upload, and GET /sw.js", async () => {
    const dir = makeTempDir("aeolus-gap-web-");
    try {
      const whPath = join(dir, "webhooks.json");
      const inboundDir = join(dir, "inbound");
      const estopPath = join(dir, "ESTOP");

      const trigger = createWebhookTrigger(
        {
          id: "ci-hook",
          name: "CI Failure",
          promptTemplate: "Investigate {{event}}: {{payload}}",
          cwd: dir,
          secret: "top-secret-hmac",
        },
        whPath,
      );
      expect(trigger.id).toBe("ci-hook");
      const body = JSON.stringify({ workflow: "test", status: "failed" });
      const sig = signWebhookPayload(body, "top-secret-hmac");
      expect(verifyWebhookSignature(body, sig, "top-secret-hmac")).toBe(true);
      expect(verifyWebhookSignature(body, "sha256=deadbeef", "top-secret-hmac")).toBe(false);
      expect(buildWebhookPrompt(trigger, "workflow_run", body)).toContain("Investigate workflow_run");

      const fake = makeFakeBridgeClient();
      const bridge = new RemoteAcpBridge({
        cwd: dir,
        estopPath,
        createClient: fake.bindFactory(),
        fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      });
      await bridge.start();

      let ranPrompt = "";
      const handler = createMobileWebFetchHandler({
        bridge,
        token: "test-token-123",
        inboundDir,
        webhooksPath: whPath,
        webhookRunner: async (prompt) => {
          ranPrompt = prompt;
          return { ok: true, output: "Triaged failure" };
        },
      });

      // Service Worker endpoint
      const swRes = await handler(new Request("http://127.0.0.1:8787/sw.js"));
      expect(swRes?.status).toBe(200);
      expect(swRes?.headers.get("Content-Type")).toContain("javascript");

      // Webhook rejected with bad signature
      const badWh = await handler(
        new Request("http://127.0.0.1:8787/api/webhook/ci-hook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Aeolus-Signature-256": "sha256=0000",
          },
          body,
        }),
      );
      expect(badWh?.status).toBe(401);

      // Webhook accepted with valid signature
      const okWh = await handler(
        new Request("http://127.0.0.1:8787/api/webhook/ci-hook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Hub-Signature-256": sig,
            "X-GitHub-Event": "workflow_run",
          },
          body,
        }),
      );
      expect(okWh?.status).toBe(200);
      expect(ranPrompt).toContain("workflow_run");

      // Multimodal audio upload dispatches native ACP audio block
      const audioBase64 = Buffer.from("fake-webm-audio").toString("base64");
      const upRes = await handler(
        new Request("http://127.0.0.1:8787/api/upload", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer test-token-123",
            Origin: "http://127.0.0.1:8787",
          },
          body: JSON.stringify({
            filename: "voice.webm",
            mimeType: "audio/webm",
            dataBase64: audioBase64,
            caption: "Summarize this note",
          }),
        }),
      );
      expect(upRes?.status).toBe(200);
      expect(fake.prompts.length).toBe(1);
      expect(fake.prompts[0]?.audio?.[0]?.mimeType).toBe("audio/webm");

      expect(removeWebhookTrigger("ci-hook", whPath)).toBe(true);
      bridge.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("relayProactiveNotification delivers to Discord and Slack webhooks", async () => {
    const sent: Array<{ url: string; body: string }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      sent.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response("ok", { status: 204 });
    }) as typeof fetch;

    const results = await relayProactiveNotification(
      "Scheduled check passed",
      {
        discordWebhookUrl: "https://discord.com/api/webhooks/1/abc",
        slackWebhookUrl: "https://hooks.slack.com/services/T0/B0/XYZ",
      },
      mockFetch,
    );
    expect(results.discord).toBe(true);
    expect(results.slack).toBe(true);
    expect(sent[0]?.body).toContain("Scheduled check passed");
    expect(sent[1]?.body).toContain("Scheduled check passed");
  });
});

describe("Gap Audit 2 — Semantic Memory, Project Memory, Allow Rules & Real LSP", () => {
  test("searchSemanticMemory ranks project .aeolus/memory + CLAUDE.md and maybeStageAutoMemory writes pending", () => {
    const dir = makeTempDir("aeolus-gap-mem-");
    const home = join(dir, "aeolus-home");
    const project = join(dir, "project");
    try {
      mkdirSync(join(project, ".aeolus", "memory"), { recursive: true });
      mkdirSync(home, { recursive: true });
      writeFileSync(
        join(project, ".aeolus", "memory", "MEMORY.md"),
        "# Project Memory\nAlways run bunx tsc --noEmit and bun test before pushing.\n",
        "utf8",
      );
      writeFileSync(
        join(project, "CLAUDE.md"),
        "# Claude Repo Notes\nUse OpenTUI flexShrink=0 above scrollbox panels.\n",
        "utf8",
      );

      const hits = searchSemanticMemory("OpenTUI flexShrink scrollbox", {
        cwd: project,
        aeolusDir: home,
        limit: 5,
      });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]?.path).toContain("CLAUDE.md");

      const identity = buildIdentitySystemPromptAppend(home, { cwd: project });
      expect(identity.append).toContain("Project Memory");
      expect(identity.append).toContain("Claude Repo Notes");

      const staged = maybeStageAutoMemory({
        messages: [
          {
            role: "assistant",
            content:
              "Architecture rule: always verify bunx tsc --noEmit before committing changes to src/store/guardian.ts.",
          },
        ],
        cwd: project,
        pendingDir: join(home, "pending"),
      });
      expect(staged).not.toBeNull();
      expect(staged?.status).toBe("pending");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("declarative allowRules + .aeolus/policy.json obey hard-deny and denyRules precedence", () => {
    const dir = makeTempDir("aeolus-gap-policy-");
    try {
      mkdirSync(join(dir, ".aeolus"), { recursive: true });
      writeFileSync(
        join(dir, ".aeolus", "policy.json"),
        JSON.stringify({
          allowRules: ["Bash(git status*)", "Bash(bun test*)"],
          denyRules: ["*--force*"],
        }),
        "utf8",
      );
      const policy = loadProjectPolicy(dir);
      expect(policy.allowRules).toContain("Bash(git status*)");

      expect(matchAllowRules("git status -s", policy.allowRules)).toBe("Bash(git status*)");
      // Compound shell chaining must NEVER be auto-allowed
      expect(matchAllowRules("git status && rm -rf /", policy.allowRules)).toBeNull();

      const allowed = staticScreenPermission(
        {
          rpcId: 1,
          sessionId: "s",
          toolCall: {
            toolCallId: "t1",
            title: "Run command",
            kind: "execute",
            rawInput: { command: "git status -sb" },
          },
          options: [],
        },
        { cwd: dir },
      );
      expect(allowed?.decision).toBe("allow");

      const denied = staticScreenPermission(
        {
          rpcId: 2,
          sessionId: "s",
          toolCall: {
            toolCallId: "t2",
            title: "Run command",
            kind: "execute",
            rawInput: { command: "git status --force" },
          },
          options: [],
        },
        { cwd: dir },
      );
      expect(denied?.decision).toBe("deny");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("LSP diagnostic parsers handle tsc, pyright JSON, and go vet", () => {
    const tscDiags = parseTscDiagnostics(
      "src/app.ts(14,7): error TS2322: Type 'number' is not assignable to type 'string'.\n",
      "/repo",
    );
    expect(tscDiags).toHaveLength(1);
    expect(tscDiags[0]?.code).toBe("TS2322");
    expect(tscDiags[0]?.line).toBe(14);

    const pyDiags = parsePyrightJson(
      JSON.stringify({
        generalDiagnostics: [
          {
            file: "/repo/a.py",
            severity: "error",
            message: "Cannot assign int to str",
            rule: "reportAssignmentType",
            range: { start: { line: 3, character: 2 } },
          },
        ],
      }),
      "/repo",
    );
    expect(pyDiags).toHaveLength(1);
    expect(pyDiags[0]?.line).toBe(4);

    const goDiags = parseGoVetDiagnostics("./main.go:22:5: unreachable code\n", "/repo");
    expect(goDiags).toHaveLength(1);
    expect(goDiags[0]?.line).toBe(22);

    const formatted = formatLspReport({
      tool: "tsc",
      diagnostics: tscDiags,
      durationMs: 42,
      ok: false,
      summary: "1 error",
    });
    expect(formatted).toContain("TS2322");
  });
});

describe("Gap Audit 3 & 4 — GitHub /pr /ci, Quota Burn ETA & Worktree Swarm", () => {
  test("listOpenPullRequests, getPrChecksStatus, and prompt builders", async () => {
    const fakeRunner = async (args: string[]) => {
      if (args[0] === "pr" && args[1] === "list") {
        return {
          ok: true,
          exitCode: 0,
          stdout: JSON.stringify([
            { number: 42, title: "Add swarm", state: "OPEN", headRefName: "feat/swarm", isDraft: false },
          ]),
          stderr: "",
        };
      }
      return {
        ok: true,
        exitCode: 0,
        stdout: JSON.stringify([
          { name: "unit-tests", state: "FAILURE", bucket: "fail", link: "https://example.com/1" },
        ]),
        stderr: "",
      };
    };

    const listRes = await listOpenPullRequests("/repo", fakeRunner);
    expect(listRes.ok).toBe(true);
    expect(formatPrListSummary(listRes.prs)).toContain("#42");

    const checksRes = await getPrChecksStatus("/repo", undefined, fakeRunner);
    expect(checksRes.ok).toBe(true);
    expect(formatCiChecksSummary(checksRes.checks, "")).toContain("unit-tests");
    expect(buildPrCreatePrompt("release")).toContain("gh pr create");
    expect(buildPrReviewPrompt("42")).toContain("#42");
    expect(buildCiFixPrompt(checksRes.checks, "")).toContain("unit-tests");
  });

  test("computeQuotaBurnForecast calculates burn rate and ignores quota reset jumps", () => {
    const t0 = Date.now() - 30 * 60_000;
    const forecast = computeQuotaBurnForecast("gemini", [
      { timestamp: t0, geminiFiveHourPct: 12 },
      // Quota reset jump back to 100%
      { timestamp: t0 + 10 * 60_000, geminiFiveHourPct: 100 },
      { timestamp: t0 + 25 * 60_000, geminiFiveHourPct: 80 },
    ]);
    expect(forecast).not.toBeNull();
    expect(forecast?.remainingPct).toBe(80);
    expect(forecast?.burnPctPerHour).toBeGreaterThan(70);
    expect(forecast?.summary).toContain("80% left");
  });

  test("parseBatchArgs and WorktreeSwarmCoordinator execute tasks with concurrency cap and ESTOP", async () => {
    const parsed = parseBatchArgs("--max 3 fix auth | add tests | update docs");
    expect(parsed.maxConcurrency).toBe(3);
    expect(parsed.tasks).toEqual(["fix auth", "add tests", "update docs"]);

    const dir = makeTempDir("aeolus-gap-swarm-");
    try {
      const coordinator = new WorktreeSwarmCoordinator();
      const ran: string[] = [];
      const records = await coordinator.runBatch({
        cwd: dir,
        tasks: ["task A", "task B"],
        maxConcurrency: 2,
        estopPath: join(dir, "ESTOP"),
        createWorktreeFn: (_cwd, name) => ({ ok: true, path: dir, branch: `agy/${name}` }),
        workerRunner: async (worker, onLine) => {
          ran.push(worker.task);
          onLine(`Completed ${worker.task}`);
          return { ok: true, exitCode: 0, diffSummary: "1 file changed" };
        },
      });
      expect(records).toHaveLength(2);
      expect(records.every((r) => r.status === "done")).toBe(true);
      expect(ran).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Gap Audit 5 & 6 — EmbeddedTerminal, Completions, UpdateCheck, CLI & Hard-Pin Auto-Compact", () => {
  test("EmbeddedTerminalDrawer renders cleanly in offline test mode", async () => {
    const theme = resolveTheme("atelier");
    const setup = await testRender(
      <EmbeddedTerminalDrawer
        theme={theme}
        cwd={process.cwd()}
        disableSpawn
        onClose={() => {}}
      />,
      { width: 90, height: 24 },
    );
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Embedded PTY");
    expect(frame).toContain("Esc");
  });

  test("shell completions, semver update check, and CLI flags (--inline, webhook, completion, upgrade)", async () => {
    expect(parseCompletionShell("ZSH")).toBe("zsh");
    expect(parseCompletionShell("invalid")).toBeNull();
    expect(generateShellCompletion("bash")).toContain("_aeolus_completions");
    expect(generateShellCompletion("zsh")).toContain("#compdef aeolus");
    expect(generateShellCompletion("fish")).toContain("complete -c aeolus");

    expect(normalizeVersionTag("v0.2.0")).toBe("0.2.0");
    expect(isNewerVersion("0.1.0-rc1", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.1.0-rc1", "0.1.0-rc2")).toBe(true);
    expect(isNewerVersion("0.2.0", "0.1.9")).toBe(false);

    const dir = makeTempDir("aeolus-gap-upd-");
    try {
      const cachePath = join(dir, "update-check.json");
      const res = await checkForAeolusUpdate({
        currentVersion: "0.1.0-rc1",
        cachePath,
        fetchImpl: (async () =>
          Response.json({
            tag_name: "v0.1.0",
            html_url: "https://github.com/ousiaresearch/aeolus/releases/tag/v0.1.0",
          })) as unknown as typeof fetch,
      });
      expect(res.updateAvailable).toBe(true);
      expect(res.latestVersion).toBe("0.1.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(parseCliArgs(["--inline"]).inline).toBe(true);
    expect(parseCliArgs(["webhook", "list"]).command).toBe("webhook");
    expect(parseCliArgs(["completion", "zsh"]).command).toBe("completion");
    expect(parseCliArgs(["upgrade", "--check"]).command).toBe("upgrade");
  });

  test("hard-pin crossing auto-compacts and continues instead of freezing (including timeout recovery)", async () => {
    const dir = makeTempDir("aeolus-gap-hardpin-");
    try {
      // 1. Happy path: context crosses hard pin -> auto-compacts -> immediately sends user prompt
      const fake = makeFakeBridgeClient({
        onPrompt: async (text) => {
          if (text.startsWith("/compact")) {
            fake.emitUpdate({ sessionUpdate: "usage_update", used: 18_000, size: 1_048_576 });
            return { stopReason: "end_turn", usage: { inputTokens: 18_000, cachedReadTokens: 0 } };
          }
          return { stopReason: "end_turn", usage: { inputTokens: 20_000, cachedReadTokens: 0 } };
        },
      });
      const bridge = new RemoteAcpBridge({
        cwd: dir,
        estopPath: join(dir, "ESTOP"),
        createClient: fake.bindFactory(),
        fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      });
      await bridge.start();
      fake.emitUpdate({ sessionUpdate: "usage_update", used: 320_000, size: 1_048_576 });
      expect(bridge.shouldAutoCompactHardPin(240_000).overHardPin).toBe(true);

      const res = await bridge.sendPrompt("Continue implementing tests");
      expect(res.ok).toBe(true);
      expect(fake.prompts.length).toBe(2);
      expect(fake.prompts[0]?.text.startsWith("/compact")).toBe(true);
      expect(fake.prompts[1]?.text).toBe("Continue implementing tests");
      expect(bridge.getSnapshot().contextUsage.used).toBe(18_000);
      bridge.close();

      // 2. Stuck compaction path: /compact times out -> cancels compaction and STILL runs user prompt
      const stuck = makeFakeBridgeClient({
        onPrompt: async (text) => {
          if (text.startsWith("/compact")) {
            return await new Promise(() => {}); // intentionally hangs
          }
          return { stopReason: "end_turn", usage: { inputTokens: 25_000, cachedReadTokens: 0 } };
        },
      });
      const bridge2 = new RemoteAcpBridge({
        cwd: dir,
        estopPath: join(dir, "ESTOP"),
        createClient: stuck.bindFactory(),
        fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      });
      await bridge2.start();
      stuck.emitUpdate({ sessionUpdate: "usage_update", used: 350_000, size: 1_048_576 });
      const res2 = await bridge2.sendPrompt("Keep moving", undefined, { compactTimeoutMs: 40 });
      expect(res2.ok).toBe(true);
      expect(stuck.getCancelCount()).toBe(1);
      expect(stuck.prompts.map((p) => p.text.slice(0, 8))).toEqual(["/compact", "Keep mov"]);
      bridge2.close();

      // 3. appStore reducer drops contextUsage.used cleanly on CONTEXT_COMPACTED & TURN_FINISHED(wasCompact)
      const init = createInitialAppState({
        cwd: dir,
        gitBranch: "main",
        themeId: "atelier",
        autoThemeByModel: false,
        eikonPreset: "braille",
        pinnedEikonId: null,
        showSidebar: true,
        showThoughtCloud: false,
        soundEnabled: false,
        customizations: { skills: [], agents: [], mcpServers: [], rules: [], hooks: [] },
      });
      const high = appReducer(init, {
        type: "ACP_SESSION_UPDATE",
        update: { sessionUpdate: "usage_update", used: 310_000, size: 1_048_576 },
      });
      expect(high.contextUsage.used).toBe(310_000);
      const compacted = appReducer(high, { type: "CONTEXT_COMPACTED", used: 14_000 });
      expect(compacted.contextUsage.used).toBe(14_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
