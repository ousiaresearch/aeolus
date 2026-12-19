import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "../src/App.js";
import { DiffDrawer } from "../src/components/DiffDrawer.js";
import { PendingWritesModal } from "../src/components/PendingWritesModal.js";
import { PermissionModal } from "../src/components/PermissionModal.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import {
  captureCheckpoint,
  getSessionDiff,
  listCheckpoints,
  rollbackToCheckpoint,
} from "../src/store/checkpoints.js";
import {
  createPasteChip,
  expandPasteChips,
  extractActiveAtMention,
  fuzzyFilterFiles,
  interpolateInlineCommands,
  parseDirectShellCommand,
  popPromptStash,
  pushPromptStash,
  shouldCollapseToPasteChip,
} from "../src/store/composerUtils.js";
import { staticScreenPermission } from "../src/store/guardian.js";
import {
  approvePendingWrite,
  listPendingWrites,
  rejectPendingWrite,
  stagePendingWrite,
} from "../src/store/pendingWrites.js";
import { loadVerifyLedgerStatus, runVerifySuite } from "../src/store/verify.js";
import { createWorktree, listWorktrees, removeWorktree } from "../src/store/worktree.js";
import { resolveTheme } from "../src/themes/builtins.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "agy-phase2-tui-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("Shadow-git checkpoints & rollback", () => {
  test("captures checkpoints, computes diff, and rolls back workspace files cleanly", () => {
    const storeRoot = join(tempDir, "cp-store");
    const workDir = join(tempDir, "ws");
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, "hello.ts"), "export const v = 1;\n");

    const cp1 = captureCheckpoint(workDir, "initial state", 1, storeRoot);
    expect(cp1).not.toBeNull();

    // Mutate file + create a brand new file
    writeFileSync(join(workDir, "hello.ts"), "export const v = 2;\nexport const extra = true;\n");
    writeFileSync(join(workDir, "untracked.ts"), "export const temp = 99;\n");

    const diff = getSessionDiff(workDir, cp1!.sha, storeRoot);
    expect(diff.files.some((f) => f.path === "hello.ts")).toBe(true);
    expect(diff.totalAdded).toBeGreaterThanOrEqual(2);

    const listed = listCheckpoints(workDir, 10, storeRoot);
    expect(listed.length).toBeGreaterThanOrEqual(1);

    const rb = rollbackToCheckpoint(workDir, cp1!.shortSha, storeRoot);
    expect({ ok: rb.ok, error: rb.error }).toEqual({ ok: true, error: undefined });
    expect(readFileSync(join(workDir, "hello.ts"), "utf8")).toBe("export const v = 1;\n");
    expect(existsSync(join(workDir, "untracked.ts"))).toBe(false);
  });
});

describe("Zero-token /verify runner & ledger", () => {
  test("runs custom verification command and records pass timestamp in ledger", async () => {
    const ledgerPath = join(tempDir, "verify-ledger.json");
    const report = await runVerifySuite(tempDir, "echo verify-ok", ledgerPath);
    expect(report.ok).toBe(true);
    expect(report.steps[0]?.outputTail).toContain("verify-ok");

    const status = loadVerifyLedgerStatus(tempDir, ledgerPath);
    expect(status).not.toBeNull();
    expect(status!.lastVerifyPassAt).toBeGreaterThan(0);

    const failReport = await runVerifySuite(tempDir, "exit 2", ledgerPath);
    expect(failReport.ok).toBe(false);
    expect(failReport.steps[0]?.exitCode).toBe(2);
  });
});

describe("Git worktrees & CLI -w flag", () => {
  test("parses -w / --worktree CLI arguments", () => {
    expect(parseCliArgs(["-w", "feature-a"]).worktree).toBe("feature-a");
    expect(parseCliArgs(["--worktree"]).worktree).toBe(true);
  });

  test("creates, lists, and removes an isolated git worktree", () => {
    const repo = join(tempDir, "repo");
    const wtRoot = join(tempDir, "wts");
    mkdirSync(repo, { recursive: true });
    Bun.spawnSync(["git", "init"], { cwd: repo });
    Bun.spawnSync(["git", "config", "user.email", "test@agy.local"], { cwd: repo });
    Bun.spawnSync(["git", "config", "user.name", "Test"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "# test\n");
    Bun.spawnSync(["git", "add", "."], { cwd: repo });
    Bun.spawnSync(["git", "commit", "-m", "init"], { cwd: repo });

    const created = createWorktree(repo, "phase2-sandbox", wtRoot);
    expect(created.ok).toBe(true);
    expect(created.branch).toBe("agy/phase2-sandbox");
    expect(existsSync(created.path!)).toBe(true);

    const wts = listWorktrees(repo);
    expect(wts.length).toBe(2);

    const removed = removeWorktree(repo, "phase2-sandbox", true);
    expect(removed.ok).toBe(true);
    expect(listWorktrees(repo).length).toBe(1);
  });
});

describe("Guardian pre-screen & Staged pending writes", () => {
  test("staticScreenPermission blocks catastrophic commands and approves safe read-only ones", () => {
    const deny = staticScreenPermission({
      rpcId: 1,
      sessionId: "s1",
      toolCall: { title: "run_command", rawInput: { CommandLine: "rm -rf /" } },
      options: [],
    });
    expect(deny?.decision).toBe("deny");

    const credDeny = staticScreenPermission({
      rpcId: 2,
      sessionId: "s1",
      toolCall: { title: "read_file", rawInput: { CommandLine: "cat ~/.hermes/.env" } },
      options: [],
    });
    expect(credDeny?.decision).toBe("deny");

    const allow = staticScreenPermission({
      rpcId: 3,
      sessionId: "s1",
      toolCall: { title: "run_command", rawInput: { CommandLine: "git status" } },
      options: [],
    });
    expect(allow?.decision).toBe("allow");
    expect(allow?.risk).toBe("low");
  });

  test("stages, approves, and rejects MEMORY.md writes atomically", () => {
    const pendingDir = join(tempDir, "pending");
    const memPath = join(tempDir, "MEMORY.md");
    writeFileSync(memPath, "# Memory\n- Old fact\n");

    const rec = stagePendingWrite(
      {
        targetPath: memPath,
        afterContent: "# Memory\n- Old fact\n- New Phase 2 fact\n",
        summary: "Add Phase 2 fact",
      },
      pendingDir,
    );
    expect(rec.kind).toBe("memory");
    expect(listPendingWrites({ pendingDir }).length).toBe(1);

    const approved = approvePendingWrite(rec.id, pendingDir);
    expect(approved.ok).toBe(true);
    expect(readFileSync(memPath, "utf8")).toContain("New Phase 2 fact");
    expect(listPendingWrites({ pendingDir }).length).toBe(0);

    const rec2 = stagePendingWrite(
      { targetPath: memPath, afterContent: "bad", summary: "Reject me" },
      pendingDir,
    );
    expect(rejectPendingWrite(rec2.id, pendingDir).ok).toBe(true);
    expect(readFileSync(memPath, "utf8")).toContain("New Phase 2 fact");
  });
});

describe("Power Composer utilities", () => {
  test("stash push/pop, paste chips, !cmd, {!cmd}, and @file fuzzy ranking", async () => {
    const stashPath = join(tempDir, "stash.json");
    pushPromptStash("Draft alpha", stashPath);
    pushPromptStash("Draft beta", stashPath);
    const popped = popPromptStash(stashPath);
    expect(popped.popped?.text).toBe("Draft beta");
    expect(popped.remaining.length).toBe(1);

    const bigPaste = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(shouldCollapseToPasteChip(bigPaste)).toBe(true);
    const chip = createPasteChip(1, bigPaste);
    const expanded = expandPasteChips(`Inspect ${chip.token} please`, [chip]);
    expect(expanded).toContain("line 10");

    expect(parseDirectShellCommand("!git status")).toBe("git status");
    expect(parseDirectShellCommand("hello")).toBeNull();

    const interp = await interpolateInlineCommands("Branch is {!echo main-test}", tempDir);
    expect(interp.interpolatedCount).toBe(1);
    expect(interp.text).toBe("Branch is main-test");

    const mention = extractActiveAtMention("Check @src/app");
    expect(mention?.query).toBe("src/app");
    const ranked = fuzzyFilterFiles(
      ["README.md", "src/App.tsx", "src/store/appStore.ts", "test/render.test.tsx"],
      "app",
    );
    expect(ranked[0]).toBe("src/App.tsx");
  });
});

describe("Phase 2+ OpenTUI visual & interactive renders", () => {
  test("PermissionModal renders guardian verdict and inline 'No, and tell AGY…' steering input", async () => {
    const theme = resolveTheme("neon-10");
    let steered = "";
    const setup = await testRender(
      <PermissionModal
        request={{
          rpcId: 42,
          sessionId: "s1",
          toolCall: { title: "run_command", kind: "execute", rawInput: { CommandLine: "npm publish" } },
          options: [
            { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject_once", name: "Deny", kind: "reject_once" },
          ],
        }}
        theme={theme}
        terminalWidth={96}
        guardianVerdict={{
          decision: "ask",
          risk: "high",
          reason: "Publishes package to remote registry",
          source: "llm",
        }}
        onRespond={() => {}}
        onSteer={(msg) => {
          steered = msg;
        }}
      />,
      { width: 96, height: 32 },
    );
    await setup.renderOnce();
    const frame1 = setup.captureCharFrame();
    expect(frame1).toContain("GUARDIAN");
    expect(frame1).toContain("No, and tell AGY");

    // Press `t` to enter inline steer mode
    setup.mockInput.pressKey("t");
    await setup.renderOnce();
    const frame2 = setup.captureCharFrame();
    expect(frame2).toContain("STEER MODE");
    expect(frame2).toContain("No, and tell AGY what to do instead");

    // Type instruction containing `y` and `n` — must NOT trigger approve/deny shortcuts!
    await setup.mockInput.typeText("try dry-run");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(steered).toBe("try dry-run");

    setup.renderer.destroy();
  });

  test("DiffDrawer & PendingWritesModal render cleanly", async () => {
    const theme = resolveTheme("neon-10");
    const diffSetup = await testRender(
      <DiffDrawer
        cwd={tempDir}
        theme={theme}
        terminalWidth={110}
        terminalHeight={32}
        initialSnapshot={{
          baseLabel: "git HEAD",
          totalAdded: 3,
          totalRemoved: 1,
          unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1,3 @@\n-old\n+new\n",
          files: [
            {
              path: "src/a.ts",
              added: 3,
              removed: 1,
              diff: "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1,3 @@\n-old\n+new\n",
            },
          ],
        }}
        onClose={() => {}}
      />,
      { width: 110, height: 32 },
    );
    await diffSetup.renderOnce();
    const diffFrame = diffSetup.captureCharFrame();
    expect(diffFrame).toContain("SESSION DIFF DRAWER");
    expect(diffFrame).toContain("src/a.ts");
    diffSetup.renderer.destroy();

    const pwSetup = await testRender(
      <PendingWritesModal
        theme={theme}
        terminalWidth={96}
        initialRecords={[
          {
            id: "pw_test1",
            targetPath: "/tmp/MEMORY.md",
            kind: "memory",
            summary: "Remember Bun test pattern",
            beforeContent: "# Memory\n",
            afterContent: "# Memory\n- Use bun test\n",
            createdAt: new Date().toISOString(),
            status: "pending",
          },
        ]}
        onClose={() => {}}
      />,
      { width: 96, height: 30 },
    );
    await pwSetup.renderOnce();
    const pwFrame = pwSetup.captureCharFrame();
    expect(pwFrame).toContain("STAGED WRITE APPROVALS");
    expect(pwFrame).toContain("Remember Bun test pattern");
    pwSetup.renderer.destroy();
  });

  test("App renders multiline power composer, @file autocomplete, and queued prompts strip", async () => {
    const ws = join(tempDir, "app-ws");
    mkdirSync(join(ws, "src"), { recursive: true });
    writeFileSync(join(ws, "src", "alpha.ts"), "export const a = 1;\n");

    const setup = await testRender(
      <App
        cwd={ws}
        initialDraft="Inspect @alpha"
        offlineTestState={{
          activity: "working",
          statusNote: "Editing files",
          queuedPrompts: ["Run tests next"],
          wakeActive: true,
        }}
      />,
      { width: 116, height: 32 },
    );
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("@FILE AUTOCOMPLETE");
    expect(frame).toContain("src/alpha.ts");
    expect(frame).toContain("QUEUED (1)");
    expect(frame).toContain("Run tests next");
    setup.renderer.destroy();
  });
});
