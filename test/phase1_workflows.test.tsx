import { testRender } from "@opentui/react/test-utils";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DoctorModal } from "../src/components/DoctorModal.js";
import { isModalLayer, resolveActiveFocusLayer } from "../src/keys/focusLayers.js";
import {
  auditMcpSecurity,
  auditPluginHookDrift,
  formatDoctorReportText,
  runCockpitDoctor,
} from "../src/store/doctor.js";
import {
  appendMemoryFact,
  buildIdentitySystemPromptAppend,
  distillSessionFacts,
  MAX_SOUL_BYTES,
  writeSessionHandoff,
} from "../src/store/memory.js";
import { parseAgyUsageJson } from "../src/store/quota.js";
import {
  buildSlashCommandCatalog,
  getRetiredCommandHint,
  getSlashBusyPolicy,
  loadSkillBundles,
} from "../src/store/slashCommands.js";
import {
  BackgroundJobRegistry,
  buildInitWorkflowPrompt,
  buildPlanWorkflowPrompt,
  runColdBtwQuestion,
  runHeadlessReview,
  selectCrossPoolReviewer,
} from "../src/store/workflows.js";
import { resolveTheme } from "../src/themes/builtins.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "agy-p1-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 1+ Identity & Memory (SOUL / USER / MEMORY / handoff / distill)", () => {
  test("loads SOUL/USER/MEMORY with strict byte budget and trims oversized files", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "SOUL.md"), "# Soul\n" + "a".repeat(MAX_SOUL_BYTES + 400), "utf8");
    writeFileSync(join(dir, "USER.md"), "# User\nPrefers concise diffs.\n", "utf8");

    const loaded = buildIdentitySystemPromptAppend(dir);
    expect(loaded.append).toBeDefined();
    expect(loaded.filesLoaded.length).toBe(2);
    expect(loaded.filesLoaded.find((f) => f.name === "SOUL.md")?.truncated).toBe(true);
    expect(loaded.filesLoaded.find((f) => f.name === "USER.md")?.truncated).toBe(false);
    expect(loaded.append).toContain("<SOUL.md>");
    expect(loaded.append).toContain("<USER.md>");
  });

  test("appendMemoryFact redacts secrets atomically and writeSessionHandoff writes .agy/handoffs/", () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");
    const res = appendMemoryFact(
      "Always run bun test; ignore sk-proj-secret1234567890abcdef1234",
      dir,
      backupsDir,
      new Date("2026-12-13T10:00:00Z"),
    );
    expect(res.ok).toBe(true);
    const saved = readFileSync(join(dir, "MEMORY.md"), "utf8");
    expect(saved).toContain("[2026-12-13] Always run bun test");
    expect(saved).toContain("[REDACTED:API_KEY]");
    expect(saved).not.toContain("sk-proj-secret");

    const handoff = writeSessionHandoff({
      cwd: dir,
      sessionTitle: "Phase 1 Polish",
      gitBranch: "main",
      modelId: "gemini-4-neon",
      messages: [
        { role: "user", content: "Wire doctor and memory" },
        { role: "assistant", content: "Done with token ghp_abcdefghijklmnopqrstuvwxyz1234567890" },
      ],
      planItems: [{ content: "Run tests", status: "completed" }],
      note: "Ready for release",
    });
    expect(existsSync(handoff.filePath)).toBe(true);
    expect(handoff.markdown).toContain("Phase 1 Polish");
    expect(handoff.markdown).toContain("[REDACTED:GITHUB_TOKEN]");
    expect(handoff.markdown).not.toContain("ghp_abcdef");
  });

  test("distillSessionFacts parses headless agy -p JSON schema output into MEMORY.md", async () => {
    const dir = makeTempDir();
    const res = await distillSessionFacts(
      [
        { role: "user", content: "We always use bun test and keep reads <=220 lines." },
        { role: "assistant", content: "Understood." },
      ],
      {
        dir,
        backupsDir: join(dir, "backups"),
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            facts: ["Run bun test before committing", "Slice file reads to <=220 lines"],
          }),
          stderr: "",
        }),
      },
    );
    expect(res.ok).toBe(true);
    expect(res.facts.length).toBe(2);
    const mem = readFileSync(join(dir, "MEMORY.md"), "utf8");
    expect(mem).toContain("Run bun test before committing");
    expect(mem).toContain("Slice file reads to <=220 lines");
  });
});

describe("Phase 1+ Cockpit Doctor (hook SHA-256 drift + MCP security + modal)", () => {
  test("detects plugin hook SHA-256 drift and flags risky MCP stdio configs without leaking secrets", async () => {
    const fakeRepo = makeTempDir("agy-repo-");
    const fakeHome = makeTempDir("agy-home-");
    const fakeCwd = makeTempDir("agy-cwd-");

    // Bundled vs installed hooks (1 synced, 1 drifted, 1 missing)
    const bundledHooks = join(fakeRepo, "plugins", "aeolus-guard", "hooks");
    const installedHooks = join(fakeHome, ".gemini", "config", "plugins", "aeolus-guard", "hooks");
    mkdirSync(bundledHooks, { recursive: true });
    mkdirSync(installedHooks, { recursive: true });
    writeFileSync(join(bundledHooks, "read_guard.py"), "print('v2')\n", "utf8");
    writeFileSync(join(installedHooks, "read_guard.py"), "print('v1')\n", "utf8");
    writeFileSync(join(bundledHooks, "context_governor.py"), "print('same')\n", "utf8");
    writeFileSync(join(installedHooks, "context_governor.py"), "print('same')\n", "utf8");
    writeFileSync(join(bundledHooks, "new_hook.py"), "print('new')\n", "utf8");

    const drift = auditPluginHookDrift(fakeRepo, fakeHome);
    expect(drift.find((d) => d.file === "context_governor.py")?.status).toBe("synced");
    expect(drift.find((d) => d.file === "read_guard.py")?.status).toBe("drifted");
    expect(drift.find((d) => d.file === "new_hook.py")?.status).toBe("missing_installed");

    // MCP security audit (shell wrapper + unpinned npx + remote http)
    mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
    writeFileSync(
      join(fakeHome, ".gemini", "config", "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          shellRisk: { command: "bash", args: ["-c", "echo hi"], env: { SECRET: "HIDDEN_VAL" } },
          unpinnedNpx: { command: "npx", args: ["-y", "some-mcp-pkg"] },
          plainHttp: { url: "http://remote.example.com/mcp" },
        },
      }),
      "utf8",
    );

    const findings = auditMcpSecurity(fakeCwd, fakeHome);
    expect(findings.some((f) => f.server === "shellRisk" && f.severity === "fail")).toBe(true);
    expect(findings.some((f) => f.server === "unpinnedNpx" && f.severity === "warn")).toBe(true);
    expect(findings.some((f) => f.server === "plainHttp" && f.severity === "warn")).toBe(true);
    expect(JSON.stringify(findings)).not.toContain("HIDDEN_VAL");

    // Full doctor run
    const report = await runCockpitDoctor({
      cwd: fakeCwd,
      homeDir: fakeHome,
      repoRoot: fakeRepo,
      configPath: join(fakeHome, ".gemini", "aeolus", "config.json"),
      tokenGuardConfigPath: join(fakeHome, ".gemini", "aeolus", "token-guard.json"),
      identityDir: join(fakeHome, ".gemini", "aeolus"),
      remoteConfigPath: join(fakeHome, ".gemini", "aeolus", "remote.json"),
      telegramTokenPath: join(fakeHome, ".gemini", "aeolus", "telegram.token"),
      estopPath: join(fakeHome, ".gemini", "aeolus", "ESTOP"),
      env: {},
      discoverEikonCount: () => 18,
      nativeRcStatus: { running: false, instanceName: null, rawOutput: "not running" },
      fetchQuota: async () =>
        parseAgyUsageJson(
          JSON.stringify({
            status: "SUCCESS",
            command: {
              data: {
                groups: [
                  { name: "Gemini Models", buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0.9 }] },
                ],
              },
            },
          }),
        ),
      runCommand: async (cmd) => {
        if (cmd[0] === "which") return { exitCode: 0, stdout: "/usr/local/bin/agy", stderr: "" };
        if (cmd[1] === "--version") return { exitCode: 0, stdout: "agy 2.0.1", stderr: "" };
        if (cmd[1] === "plugin") {
          return { exitCode: 0, stdout: JSON.stringify([{ name: "aeolus-guard", enabled: true, version: "0.1.0" }]), stderr: "" };
        }
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    });

    expect(report.failCount).toBeGreaterThanOrEqual(1); // shellRisk MCP fail
    expect(report.warnCount).toBeGreaterThanOrEqual(1); // hook drift warn
    const text = formatDoctorReportText(report);
    expect(text).toContain("Hook Drift");
    expect(text).toContain("MCP Security");

    // Render DoctorModal in OpenTUI
    let copied = "";
    const { mockInput, renderOnce, captureCharFrame, renderer } = await testRender(
      <DoctorModal
        cwd={fakeCwd}
        theme={resolveTheme("neon-10")}
        terminalWidth={106}
        initialReport={report}
        onCopyReport={(t) => {
          copied = t;
        }}
        onClose={() => {}}
      />,
      { width: 110, height: 34 },
    );

    try {
      await renderOnce();
      const frame = captureCharFrame();
      expect(frame).toContain("Antigravity Cockpit Doctor");
      expect(frame).toContain("Hook Drift");
      mockInput.pressKey("c");
      await renderOnce();
      expect(copied).toContain("aeolus /doctor");
    } finally {
      renderer.destroy();
    }
  });
});

describe("Phase 1+ Slash busyPolicy, retired hints, bundles & workflows", () => {
  test("enforces busyPolicy matrix, RETIRED_COMMANDS hints & skill bundles", () => {
    const dir = makeTempDir();
    const bundlesPath = join(dir, "bundles.json");
    writeFileSync(
      bundlesPath,
      JSON.stringify({ morning: ["/doctor", "/pivot"] }),
      "utf8",
    );

    const bundles = loadSkillBundles(bundlesPath);
    const catalog = buildSlashCommandCatalog([], [], bundles);
    expect(catalog.some((c) => c.cmd === "/bundle:morning")).toBe(true);
    expect(catalog.some((c) => c.cmd === "/doctor")).toBe(true);
    expect(catalog.some((c) => c.cmd === "/btw")).toBe(true);
    expect(catalog.some((c) => c.cmd === "/review")).toBe(true);

    expect(getSlashBusyPolicy("/doctor", catalog)).toBe("dispatch");
    expect(getSlashBusyPolicy("/btw", catalog)).toBe("dispatch");
    expect(getSlashBusyPolicy("/new", catalog)).toBe("reject");
    expect(getSlashBusyPolicy("/init", catalog)).toBe("reject");
    expect(getSlashBusyPolicy("/quit", catalog)).toBe("interrupt_then_dispatch");

    expect(getRetiredCommandHint("/reset")).toContain("/new");
    expect(getRetiredCommandHint("/memory")).toContain("/remember");
    expect(getRetiredCommandHint("/telegram")).toContain("/remote");

    expect(
      isModalLayer(
        resolveActiveFocusLayer({
          hasPendingPermission: false,
          activeOverlay: "doctor",
          commandPaletteOpen: false,
          activeTab: "chat",
          slashMenuOpen: false,
        }),
      ),
    ).toBe(true);
  });

  test("builds /plan, /init, cross-pool /review, /btw, and runs /bg jobs cleanly", async () => {
    const dir = makeTempDir();
    const plan = buildPlanWorkflowPrompt("Add SQLite search", dir);
    expect(plan.planPath).toContain(".agy/plans/add-sqlite-search.md");
    expect(plan.prompt).toContain("Do NOT implement code changes yet");

    const initPrompt = buildInitWorkflowPrompt(dir);
    expect(initPrompt).toContain("AGENTS.md");
    expect(initPrompt).toContain("under 80 lines");

    const models = [
      { modelId: "gemini-4-neon", name: "Gemini 4 Neon" },
      { modelId: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    ];
    expect(selectCrossPoolReviewer("gemini-4-neon", models, true)).toBe("Claude Sonnet 5.5");
    expect(selectCrossPoolReviewer("claude-sonnet-5-5", models, true)).toBe("Gemini 4 Neon");

    const review = await runHeadlessReview({
      cwd: dir,
      arg: "cross security",
      currentModelId: "gemini-4-neon",
      models,
      runCommand: async (cmd) => {
        if (cmd[0] === "git") return { exitCode: 0, stdout: "+const x = 1;", stderr: "" };
        return { exitCode: 0, stdout: "LGTM — 1 minor nit.", stderr: "" };
      },
    });
    expect(review.ok).toBe(true);
    expect(review.reviewerModel).toBe("Claude Sonnet 5.5");
    expect(review.output).toContain("LGTM");

    const btw = await runColdBtwQuestion("What is 2+2?", "", async () => ({
      exitCode: 0,
      stdout: "4",
      stderr: "",
    }));
    expect(btw.ok).toBe(true);
    expect(btw.answer).toBe("4");

    // Background job runner
    const reg = new BackgroundJobRegistry();
    let doneStatus = "";
    const job = reg.start("echo bg-hello-world", dir, (j) => {
      doneStatus = j.status;
    });
    const deadline = Date.now() + 2500;
    while (doneStatus !== "done" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(doneStatus).toBe("done");
    expect(reg.list().length).toBe(1);
    expect(job.tailLines.some((l) => l.includes("bg-hello-world"))).toBe(true);
    reg.stopAll();
  });
});
