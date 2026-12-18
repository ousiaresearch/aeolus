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
import {
  applySparksCommand,
  assertInsideSparksSandbox,
  getSparksMdPath,
  getSparksSandboxRoot,
  materializeSparkProof,
  readUnseenSparkCue,
  recordDreamSpark,
  runDreamSparkCuriosity,
  sanitizeSparkProofHtml,
} from "../src/store/dreamSparks.js";
import { runDreamConsolidation, undoLastDreamWrite } from "../src/store/dream.js";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import {
  buildProactivePulsePrompt,
  evaluateProactiveGate,
  getDefaultProactiveConfig,
  saveProactivePresence,
} from "../src/store/proactive.js";
import {
  STAGE_SANDBOX_CSP,
  listStageItems,
  parseStageDirectives,
  readStageItemContent,
  registerStageItem,
} from "../src/store/stage.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";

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

describe("Wave 3 — Autonomous Curiosity & Sandboxed Dream Sparks (dreamSparks.ts)", () => {
  test("blocks path-traversal & symlink escapes, sanitizes external scripts, and enforces 1-proof-per-24h cap", () => {
    const dir = makeTempDir();
    const now = new Date("2026-12-17T11:30:00Z");

    const r1 = recordDreamSpark({
      title: "Harmonic Pendulum Study",
      question: "How do coupled phase ratios look as SVG Lissajous brass traces?",
      note: "Tiny offline interactive proof exploring phase ratios.",
      deservesProof: true,
      dir,
      now,
    });
    expect(r1.ok).toBe(true);
    expect(r1.spark).toBeDefined();
    expect(readFileSync(getSparksMdPath(dir), "utf8")).toContain("[DREAM SPARK · SANDBOXED]");

    // Reject path traversal outside sparks/
    const trav = assertInsideSparksSandbox(join(dir, "..", "escape.html"), dir);
    expect(trav.ok).toBe(false);

    // Reject symlink escape inside sparks/ pointing outside
    const outsideDir = makeTempDir("aeolus-outside-");
    const symLinkPath = join(getSparksSandboxRoot(dir), "evil-link");
    mkdirSync(getSparksSandboxRoot(dir), { recursive: true });
    symlinkSync(outsideDir, symLinkPath);
    const symCheck = assertInsideSparksSandbox(join(symLinkPath, "index.html"), dir);
    expect(symCheck.ok).toBe(false);

    // External script/link sanitization
    const dirtyHtml = `<!doctype html><html><head><link rel="stylesheet" href="https://evil.example/a.css"><script src="https://evil.example/x.js"></script></head><body><script>console.log("ok")</script></body></html>`;
    const san = sanitizeSparkProofHtml(dirtyHtml);
    expect(san.strippedExternalCount).toBe(2);
    expect(san.html).not.toContain("evil.example");
    expect(san.html).toContain('console.log("ok")');

    // Materialize first proof cleanly
    const m1 = materializeSparkProof({ sparkId: r1.spark!.id, html: dirtyHtml, dir, now });
    expect(m1.ok).toBe(true);
    expect(m1.artifactPath).toBeDefined();
    expect(existsSync(m1.artifactPath!)).toBe(true);
    expect(readFileSync(m1.artifactPath!, "utf8")).not.toContain("evil.example");

    // Second proof within 24h is rejected by 1-proof-per-24h cap
    const r2 = recordDreamSpark({
      title: "Second Spark Same Day",
      question: "Another thought",
      note: "Note",
      deservesProof: true,
      dir,
      now: new Date("2026-12-17T15:00:00Z"),
    });
    const m2 = materializeSparkProof({
      sparkId: r2.spark!.id,
      html: "<html><body>hi</body></html>",
      dir,
      now: new Date("2026-12-17T15:00:00Z"),
    });
    expect(m2.ok).toBe(false);
    expect(m2.message).toContain("1-proof-per-24h cap");

    // Unseen spark cue surfaces cleanly for proactive prompt + /sparks commands work
    const cue = readUnseenSparkCue(dir);
    expect(cue?.cueText).toContain("[DREAM SPARK · SANDBOXED");
    expect(applySparksCommand("list", { dir }).message).toContain("Harmonic Pendulum Study");
    expect(applySparksCommand(`open ${r1.spark!.id}`, { dir }).stagePath).toBe(m1.artifactPath);
    expect(applySparksCommand(`dismiss ${r1.spark!.id}`, { dir }).ok).toBe(true);
  });

  test("runDreamSparkCuriosity enforces novelty prompt and materializes selective proof when deserving", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "MEMORY.md"), "# MEMORY.md\n- Active project: Pan music app\n", "utf8");
    let capturedPrompt = "";

    const res = await runDreamSparkCuriosity(
      [{ role: "user", content: "We love engraving lines turning into Braille glyphs." }],
      {
        dir,
        agentType: "companion",
        now: new Date("2026-12-17T10:00:00Z"),
        runCommand: async (args) => {
          capturedPrompt = args[args.length - 1] ?? "";
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              skip: false,
              title: "Tactile Topography Dot Field",
              question: "Can elevation contour lines dissolve smoothly into Braille density?",
              note: "Minimal offline canvas study inspired by engraving mechanics.",
              deservesProof: true,
              proofHtml: "<!doctype html><html><body><canvas id='c'></canvas></body></html>",
            }),
            stderr: "",
          };
        },
      },
    );

    expect(capturedPrompt).toContain("AVOID duplicating");
    expect(capturedPrompt).toContain("Pan music app");
    expect(res.ok).toBe(true);
    expect(res.created).toBe(true);
    expect(res.materializedProof).toBe(true);
    expect(res.spark?.artifactPath && existsSync(res.spark.artifactPath)).toBe(true);
  });
});

describe("Wave 4 — Shared Vision (Look) & Sandboxed Live Stage", () => {
  test("parses <aeolus-stage>, enforces containment, serves CSP-locked /api/stage/:id, and wires PWA Look + Stage UI", async () => {
    const dir = makeTempDir();
    const ws = makeTempDir("aeolus-stage-ws-");
    const outsideDir = makeTempDir("aeolus-stage-out-");
    const outsideHtml = join(outsideDir, "secret.html");
    writeFileSync(outsideHtml, "<html><body>OUTSIDE</body></html>", "utf8");

    // 1. Parse directive cleanly
    const parsed = parseStageDirectives(
      `Look at this:\n<aeolus-stage path="${join(ws, "proof.html")}" title="Phase Study" />`,
    );
    expect(parsed.cleanText).toBe("Look at this:");
    expect(parsed.items.length).toBe(1);
    expect(parsed.items[0]!.title).toBe("Phase Study");

    // 2. Containment blocks files outside sparks/, stage/, and workspace
    const blocked = registerStageItem({ path: outsideHtml, title: "Evil", dir, workspaceDir: ws });
    expect(blocked.ok).toBe(false);

    // 3. Valid proof inside workspace registers & sanitizes external scripts
    const proofPath = join(ws, "proof.html");
    writeFileSync(
      proofPath,
      `<!doctype html><html><head><script src="https://cdn.evil/x.js"></script></head><body><h1>Phase Study</h1></body></html>`,
      "utf8",
    );
    const reg = registerStageItem({ path: proofPath, title: "Phase Study", dir, workspaceDir: ws });
    expect(reg.ok).toBe(true);
    expect(reg.item).toBeDefined();

    // 4. Materialized Dream Spark automatically appears in listStageItems
    const spk = recordDreamSpark({
      title: "Braille Horizon",
      question: "Contour density?",
      note: "Tiny canvas study",
      deservesProof: true,
      dir,
    });
    materializeSparkProof({
      sparkId: spk.spark!.id,
      html: "<!doctype html><html><body><svg></svg></body></html>",
      dir,
    });
    const allItems = listStageItems({ dir, workspaceDir: ws });
    expect(allItems.length).toBe(2);
    expect(allItems.some((i) => i.source === "spark" && i.title === "Braille Horizon")).toBe(true);

    // 5. Auth-gated /api/stage & CSP-locked /api/stage/:id endpoints
    const fakeBridge: any = {
      getOnboardingDir: () => dir,
      getSnapshot: () => ({ cwd: ws, messages: [], paused: false }),
    };
    const handler = createMobileWebFetchHandler({ bridge: fakeBridge, token: "stage-tok" });

    const unauth = await handler(new Request("http://127.0.0.1:4190/api/stage"));
    expect(unauth?.status).toBe(401);

    const listRes = await handler(
      new Request("http://127.0.0.1:4190/api/stage", {
        headers: { Authorization: "Bearer stage-tok" },
      }),
    );
    expect(listRes?.status).toBe(200);
    const listJson = (await listRes!.json()) as { ok: boolean; items: Array<{ id: string; title: string }> };
    expect(listJson.ok).toBe(true);
    expect(listJson.items.length).toBe(2);

    const itemRes = await handler(
      new Request(`http://127.0.0.1:4190/api/stage/${reg.item!.id}?token=stage-tok`),
    );
    expect(itemRes?.status).toBe(200);
    expect(itemRes!.headers.get("Content-Security-Policy")).toBe(STAGE_SANDBOX_CSP);
    expect(itemRes!.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const body = await itemRes!.text();
    expect(body).toContain("<h1>Phase Study</h1>");
    expect(body).not.toContain("cdn.evil");

    // 6. Direct readStageItemContent check + PWA Look camera & Stage markup + JS syntax check
    expect(readStageItemContent(reg.item!.id, { dir, workspaceDir: ws }).ok).toBe(true);
    const pwaHtml = buildMobileAppHtml();
    expect(pwaHtml).toContain('id="cameraInput"');
    expect(pwaHtml).toContain('capture="environment"');
    expect(pwaHtml).toContain('id="lookBtn"');
    expect(pwaHtml).toContain('data-sheet="stage"');
    expect(pwaHtml).toContain('sandbox", "allow-scripts"');
    const scripts = [...pwaHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const m of scripts) {
      expect(() => new Function(m[1]!)).not.toThrow();
    }
  });
});
