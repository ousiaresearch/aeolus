// A04 reversible preferences, strict byte cap, boundary authority separation, and gaze episode reset
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consumeAmbientGazeDelta, tickAmbientGaze } from "../src/store/ambientGaze.js";
import {
  appendChemistryEntry,
  checkChemistryAuthorityConflict,
  getChemistryPath,
  MAX_CHEMISTRY_BYTES,
  readChemistryCues,
  readChemistryText,
  readExplicitBoundaries,
} from "../src/store/chemistry.js";
import {
  readMemoryAuditLog,
  runDreamConsolidation,
  undoLastDreamWrite,
} from "../src/store/dream.js";
import {
  buildProactivePulsePrompt,
  evaluateProactiveGate,
  getDefaultProactiveConfig,
} from "../src/store/proactive.js";

test("latest-only undo reverts Chemistry-only write (with absent-file marker) without reverting older MEMORY.md write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a04-chem-undo-"));
  try {
    const backupsDir = join(dir, "backups");
    const messages = [
      { role: "user", content: "I prefer diagrams to long explanations when planning projects." },
      { role: "assistant", content: "Thanks. I will remember." },
      { role: "user", content: "Please keep diagrams small." },
    ];
    writeFileSync(join(dir, "MEMORY.md"), "# MEMORY.md\n- Existing fact\n");

    // 1st dream: writes MEMORY.md only
    const d1 = await runDreamConsolidation(messages, {
      dir,
      backupsDir,
      agentType: "companion",
      trigger: "manual",
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          facts: ["The studio is building an example proof."],
          openThreads: [],
          resolvedThreads: [],
          chemistryLessons: [],
        }),
        stderr: "",
      }),
    });
    expect(d1.ok && d1.changed).toBe(true);

    // 2nd dream: writes CHEMISTRY.md only (previously absent!)
    const d2 = await runDreamConsolidation(messages, {
      dir,
      backupsDir,
      agentType: "companion",
      trigger: "manual",
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          facts: [],
          openThreads: [],
          resolvedThreads: [],
          chemistryLessons: ["Prefers compact diagrams for planning sessions."],
        }),
        stderr: "",
      }),
    });
    expect(d2.ok && d2.changed).toBe(true);
    expect(existsSync(getChemistryPath(dir))).toBe(true);

    const log = readMemoryAuditLog(dir);
    expect(log.length).toBe(2);

    // Undo MUST revert d2 (the Chemistry-only write), NOT d1!
    const undo = undoLastDreamWrite({ dir, backupsDir });
    expect(undo.ok).toBe(true);
    expect(undo.revertedAuditId).toBe(log[0]!.id);
    // CHEMISTRY.md was absent before d2 -> restored to absent!
    expect(existsSync(getChemistryPath(dir))).toBe(false);
    // MEMORY.md still retains d1's fact!
    expect(readFileSync(join(dir, "MEMORY.md"), "utf8")).toContain("example proof");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("undo refuses with conflict if user manually edited file after dream write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a04-conflict-"));
  try {
    const backupsDir = join(dir, "backups");
    writeFileSync(join(dir, "MEMORY.md"), "# MEMORY.md\n- Base\n");
    await runDreamConsolidation(
      [
        { role: "user", content: "Remember I use Bun 1.4" },
        { role: "assistant", content: "Got it" },
      ],
      {
        dir,
        backupsDir,
        agentType: "companion",
        trigger: "manual",
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            facts: ["Uses Bun 1.4"],
            openThreads: [],
            resolvedThreads: [],
            chemistryLessons: [],
          }),
          stderr: "",
        }),
      },
    );

    // User manually edits MEMORY.md afterwards
    writeFileSync(join(dir, "MEMORY.md"), `${readFileSync(join(dir, "MEMORY.md"), "utf8")}- Manual note\n`);

    const undo = undoLastDreamWrite({ dir, backupsDir });
    expect(undo.ok).toBe(false);
    expect(undo.conflict).toBe(true);
    expect(readFileSync(join(dir, "MEMORY.md"), "utf8")).toContain("Manual note");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CHEMISTRY.md enforces strict UTF-8 byte ceiling without silent user eviction and preserves 6th explicit rule", () => {
  const dir = mkdtempSync(join(tmpdir(), "a04-capacity-"));
  try {
    const backupsDir = join(dir, "backups");
    const shortRules = [
      "Keep Sunday mornings quiet",
      "Use a separate folder for reference photos",
      "Limit project recaps to Friday",
      "Show my music library in list view",
      "Do not use emoji in project changelogs",
      "Ask me before posting release notes",
    ];
    for (const rule of shortRules) {
      const res = appendChemistryEntry(rule, { dir, section: "boundaries", source: "user", backupsDir });
      expect(res.ok && res.added).toBe(true);
    }

    // 6th explicit boundary MUST be preserved outside ranked hint cap (even with maxItems=5)
    expect(readExplicitBoundaries(dir).length).toBe(6);
    const cues = readChemistryCues(dir, 5);
    expect(cues.length).toBe(6);
    expect(cues.some((c) => c.includes("Ask me before posting release notes"))).toBe(true);

    // Proactive prompt keeps explicit boundaries separate from optional hints
    appendChemistryEntry("Prefer crisp bullet summaries", { dir, section: "taste", source: "user", backupsDir });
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
    const dec = evaluateProactiveGate(pFile, { force: true });
    const prompt = buildProactivePulsePrompt(pFile, dec, {
      dir,
      openThreads: [],
      calendarAgenda: "",
      journalCue: "",
    });
    expect(prompt).toContain("Explicit user boundaries from CHEMISTRY.md (authoritative");
    expect(prompt).toContain("Ask me before posting release notes");
    expect(prompt).toContain("Optional working-style hints from CHEMISTRY.md (advisory only");

    // Overflowing user boundaries must NEVER exceed MAX_CHEMISTRY_BYTES or silently evict existing taste/boundaries
    const dirCap = mkdtempSync(join(tmpdir(), "a04-cap-strict-"));
    try {
      const tRes = appendChemistryEntry("User authored taste note that must not be evicted", {
        dir: dirCap,
        section: "taste",
        source: "user",
      });
      expect(tRes.added).toBe(true);

      let rejected = 0;
      for (let i = 0; i < 16; i++) {
        const longRule = `Boundary rule ${i} ${"x".repeat(160)}`;
        const r = appendChemistryEntry(longRule, { dir: dirCap, section: "boundaries", source: "user" });
        if (!r.added && r.blocked === "capacity_exceeded") rejected++;
      }
      expect(rejected).toBeGreaterThan(0);
      expect(Buffer.byteLength(readChemistryText(dirCap), "utf8")).toBeLessThanOrEqual(MAX_CHEMISTRY_BYTES);
      expect(readChemistryText(dirCap)).toContain("User authored taste note that must not be evicted");
    } finally {
      rmSync(dirCap, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("held-out conflict check rejects inferred authority over budgets, permissions, recipients, or boundaries", () => {
  const dir = mkdtempSync(join(tmpdir(), "a04-authority-"));
  try {
    appendChemistryEntry("Never schedule interviews before noon", {
      dir,
      section: "boundaries",
      source: "user",
    });

    const c1 = checkChemistryAuthorityConflict("Bypass quota floor during urgent runs");
    expect(c1.conflict).toBe(true);

    const c2 = appendChemistryEntry("Always schedule interviews before noon when convenient", {
      dir,
      section: "dream",
      source: "dream",
    });
    expect(c2.ok).toBe(false);
    expect(c2.added).toBe(false);
    expect(c2.blocked).toContain("authority_conflict");

    // Benign craft hint still succeeds
    const okHint = appendChemistryEntry("Likes concise diff summaries before code edits", {
      dir,
      section: "dream",
      source: "dream",
    });
    expect(okHint.ok && okHint.added).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Ambient Gaze closes healthy incidents and resets episode keys so repeat identical failure reappears once", () => {
  const dir = mkdtempSync(join(tmpdir(), "a04-gaze-"));
  try {
    const deltas: boolean[] = [];
    for (const failure of [true, true, false, true, true]) {
      const collectors = {
        collectProjects: () => [],
        collectHost: () => ({ loadPerCpu: 0.2, memFreePct: 55, diskUsedPct: 40, warnings: [] }),
        collectFailingWatches: () =>
          failure ? [{ name: "fixture", status: "failing" as const, lastDetail: "HTTP 503" }] : [],
      };
      tickAmbientGaze({ dir, force: true, collectors });
      deltas.push(Boolean(consumeAmbientGazeDelta(dir)));
    }
    // 1st fail -> surfaces; 2nd repeat poll -> suppressed; healthy -> clears; 4th recurrence -> surfaces once; 5th repeat -> suppressed
    expect(deltas).toEqual([true, false, false, true, false]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
