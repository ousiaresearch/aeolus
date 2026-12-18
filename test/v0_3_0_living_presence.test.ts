import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_CHEMISTRY_BYTES,
  appendChemistryEntry,
  applyChemistryCommand,
  clearDreamChemistryLessons,
  getChemistryPath,
  readChemistryCues,
  readChemistryText,
} from "../src/store/chemistry.js";
import {
  applyGazeCommand,
  collectRegisteredProjects,
  consumeAmbientGazeDelta,
  tickAmbientGaze,
} from "../src/store/ambientGaze.js";
import { addProjectBookmark } from "../src/store/projects.js";
import { runDreamConsolidation, undoLastDreamWrite } from "../src/store/dream.js";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import {
  buildProactivePulsePrompt,
  evaluateProactiveGate,
  getDefaultProactiveConfig,
  saveProactivePresence,
} from "../src/store/proactive.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-v030-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 1 — Relational & Craft Memory (CHEMISTRY.md)", () => {
  test("appends sections, redacts secrets, deduplicates, enforces 2KB ceiling preserving boundaries, and clears dream lessons", () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");

    // 1. User boundary + rhythm + taste
    const b1 = appendChemistryEntry("Never mirror active projects as unsolicited overnight surprises.", {
      section: "boundaries",
      dir,
      backupsDir,
    });
    expect(b1.ok).toBe(true);
    expect(b1.added).toBe(true);

    const r1 = appendChemistryEntry("Quiet hours 01:00–06:30 EST; early riser.", {
      section: "rhythms",
      dir,
      backupsDir,
    });
    expect(r1.added).toBe(true);

    // Secret redaction check
    const sec = appendChemistryEntry("Prefers key sk-ant-api03-secret12345678901234567890 hidden", {
      section: "taste",
      dir,
      backupsDir,
    });
    expect(sec.added).toBe(true);
    expect(readChemistryText(dir)).not.toContain("sk-ant-api03-secret");

    // Duplicate suppression
    const dup = appendChemistryEntry("Never mirror active projects as unsolicited overnight surprises.", {
      section: "boundaries",
      dir,
      backupsDir,
    });
    expect(dup.ok).toBe(true);
    expect(dup.added).toBe(false);
    expect(dup.duplicate).toBe(true);

    // Budget enforcement trims oldest dream lessons first while preserving user boundaries
    for (let i = 0; i < 16; i++) {
      appendChemistryEntry(
        `Dream lesson #${i}: enjoys tight crisp instrument aesthetics and honest measurements over hype (${"x".repeat(80)})`,
        { section: "dream", source: "dream", dir, backupsDir, maxBytes: 1200 },
      );
    }
    const afterBudget = readChemistryText(dir);
    expect(Buffer.byteLength(afterBudget, "utf8")).toBeLessThanOrEqual(1200);
    expect(afterBudget).toContain("Never mirror active projects");

    // Clear dream lessons preserves manual entries
    const cleared = clearDreamChemistryLessons(dir, { backupsDir });
    expect(cleared.ok).toBe(true);
    expect(cleared.removed).toBeGreaterThan(0);
    const afterClear = readChemistryText(dir);
    expect(afterClear).toContain("Never mirror active projects");
    expect(afterClear).not.toContain("(dream)");

    // Command surface
    const show = applyChemistryCommand("show", { dir });
    expect(show.ok).toBe(true);
    expect(show.message).toContain("CHEMISTRY.md");
    expect(show.message).toContain(`${MAX_CHEMISTRY_BYTES}B`);
  });

  test("injects CHEMISTRY.md into buildIdentitySystemPromptAppend & proactive prompts, and blocks symlink escapes", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "MEMORY.md"), "# MEMORY.md\n- Project Aeolus\n", "utf8");
    appendChemistryEntry("Direct sparring paired with Socratic follow-ups.", {
      section: "taste",
      dir,
    });
    appendChemistryEntry("Never touch live repos overnight without explicit permission.", {
      section: "boundaries",
      dir,
    });

    const idRes = buildIdentitySystemPromptAppend(dir);
    expect(idRes.filesLoaded.some((f) => f.name === "CHEMISTRY.md")).toBe(true);
    expect(idRes.append ?? "").toContain("<CHEMISTRY.md>");
    expect(idRes.append ?? "").toContain("Direct sparring paired with Socratic follow-ups.");

    // Proactive prompt weaves explicit boundaries & chemistry cues
    const cfg = getDefaultProactiveConfig("companion", { dir, enabled: true });
    cfg.quietHours = null;
    const pFile = {
      config: cfg,
      runtime: {
        lastStatus: "idle" as const,
        deliveredToday: 0,
        consecutiveUnanswered: 0,
        totalDelivered: 0,
        totalSilent: 0,
      },
    };
    saveProactivePresence(pFile, dir);
    const dec = evaluateProactiveGate(pFile, { force: true });
    const prompt = buildProactivePulsePrompt(pFile, dec, { dir });
    expect(prompt).toContain("CHEMISTRY.md");
    expect(prompt).toContain("Never touch live repos overnight");
    expect(readChemistryCues(dir, 2)[0]).toContain("Never touch live repos overnight");

    // Symlink escape blocked cleanly
    const escapeDir = makeTempDir();
    const outsideFile = join(escapeDir, "secret.md");
    writeFileSync(outsideFile, "OUTSIDE_SECRET", "utf8");
    const badDir = makeTempDir();
    symlinkSync(outsideFile, getChemistryPath(badDir));
    const badRes = buildIdentitySystemPromptAppend(badDir);
    expect(badRes.append ?? "").not.toContain("OUTSIDE_SECRET");
    expect(badRes.warnings.some((w) => w.includes("Blocked CHEMISTRY.md"))).toBe(true);
  });

  test("runDreamConsolidation extracts chemistryLessons into CHEMISTRY.md and /memory undo rolls both back", async () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");
    writeFileSync(join(dir, "MEMORY.md"), "# MEMORY.md\n- Existing fact\n", "utf8");
    writeFileSync(join(dir, "CHEMISTRY.md"), "# CHEMISTRY.md\n\n## Explicit Boundaries\n- Keep things tight.\n", "utf8");

    const messages = [
      { role: "user" as const, content: "Remember I wake up at 6:30 AM EST and love original surprises." },
      { role: "assistant" as const, content: "Got it, locking in 6:30 AM EST and original creative sparks." },
      { role: "user" as const, content: "Also we are building Aeolus v0.3.0 Living Presence now." },
    ];

    const dreamRes = await runDreamConsolidation(messages, {
      dir,
      backupsDir,
      agentType: "companion",
      trigger: "manual",
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          facts: ["Building Aeolus v0.3.0 Living Presence"],
          openThreads: ["Ship Wave 1-4 of v0.3.0"],
          resolvedThreads: [],
          chemistryLessons: ["Prefers original creative surprises over echoes of active projects."],
        }),
        stderr: "",
      }),
    });

    expect(dreamRes.ok).toBe(true);
    expect(dreamRes.changed).toBe(true);
    expect(dreamRes.addedChemistry?.length).toBe(1);
    expect(readChemistryText(dir)).toContain("Prefers original creative surprises");
    expect(readFileSync(join(dir, "MEMORY.md"), "utf8")).toContain("Aeolus v0.3.0 Living Presence");

    // Undo rolls back both MEMORY.md and CHEMISTRY.md
    const undo = undoLastDreamWrite({ dir, backupsDir });
    expect(undo.ok).toBe(true);
    expect(readFileSync(join(dir, "MEMORY.md"), "utf8")).not.toContain("Aeolus v0.3.0 Living Presence");
    expect(readChemistryText(dir)).not.toContain("Prefers original creative surprises");
    expect(readChemistryText(dir)).toContain("Keep things tight.");
  });
});

describe("Wave 2 — Ambient Workbench Gaze (ambientGaze.ts)", () => {
  test("injects <AMBIENT_DELTA> once on real change, suppresses steady-state (0 tokens), and respects /gaze on|off", () => {
    const dir = makeTempDir();
    let dirty = 2;
    let watchFail = false;
    let diskWarn: string[] = [];

    const collectors = {
      collectProjects: () => [{ name: "aeolus", path: "/tmp/aeolus", branch: "main", dirtyCount: dirty }],
      collectFailingWatches: () =>
        watchFail ? [{ name: "downlink", status: "failing" as const, lastDetail: "HTTP 503" }] : [],
      collectHost: () => ({ loadPerCpu: 0.4, memFreePct: 62, diskUsedPct: 45, warnings: diskWarn }),
    };

    const t1 = tickAmbientGaze({ dir, now: new Date("2026-12-17T10:00:00Z"), force: true, collectors });
    expect(t1.ran).toBe(true);
    expect(t1.changed).toBe(true);
    expect(t1.pendingDelta).toContain("<AMBIENT_DELTA>");
    expect(t1.pendingDelta).toContain("project/aeolus (main): 2 dirty");

    // One-shot consumption returns the delta once, then null on second turn
    const d1 = consumeAmbientGazeDelta(dir, new Date("2026-12-17T10:01:00Z"));
    expect(d1).toContain("<AMBIENT_DELTA>");
    expect(consumeAmbientGazeDelta(dir, new Date("2026-12-17T10:02:00Z"))).toBeNull();

    // Steady state re-scan produces NO new pending delta (0 tokens!)
    const t2 = tickAmbientGaze({ dir, now: new Date("2026-12-17T10:10:00Z"), force: true, collectors });
    expect(t2.changed).toBe(false);
    expect(t2.pendingDelta).toBeNull();

    // Real new signal (failing watch + host disk warning) queues fresh delta
    watchFail = true;
    diskWarn = ["disk 91% used"];
    const t3 = tickAmbientGaze({ dir, now: new Date("2026-12-17T10:20:00Z"), force: true, collectors });
    expect(t3.changed).toBe(true);
    expect(t3.pendingDelta).toContain("watch/downlink: FAILING (HTTP 503)");
    expect(t3.pendingDelta).toContain("host: disk 91% used");

    // Turning gaze off clears pending delta immediately
    const offRes = applyGazeCommand("off", { dir });
    expect(offRes.ok).toBe(true);
    expect(consumeAmbientGazeDelta(dir)).toBeNull();
  });

  test("only scans explicitly registered /projects bookmarks and ignores unregistered sibling directories", () => {
    const dir = makeTempDir();
    const workspaceRoot = makeTempDir("aeolus-gaze-ws-");
    const registeredRepo = join(workspaceRoot, "registered-app");
    const unregisteredRepo = join(workspaceRoot, "secret-sibling");
    mkdirSync(registeredRepo, { recursive: true });
    mkdirSync(unregisteredRepo, { recursive: true });

    const added = addProjectBookmark({ name: "registered-app", path: registeredRepo, dir });
    expect(added.ok).toBe(true);

    const signals = collectRegisteredProjects(dir);
    expect(signals.map((s) => s.name)).toEqual(["registered-app"]);
    expect(signals.some((s) => s.path === unregisteredRepo)).toBe(false);
  });
});
