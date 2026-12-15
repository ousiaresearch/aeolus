import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addJournalHabit,
  appendJournalEntry,
  applyJournalCommand,
  buildJournalBriefingSummary,
  buildProactiveJournalCue,
  checkInJournalHabit,
  parseJournalDirectives,
} from "../src/store/journal.js";
import {
  addCommitment,
  applyPeopleCommand,
  completeCommitment,
  listOpenCommitments,
  upsertPerson,
} from "../src/store/people.js";
import {
  extractDocxTextFromBuffer,
  extractPdfTextPureTs,
} from "../src/store/docExtractors.js";
import {
  applyRecallCommand,
  ingestRecallFile,
  ingestRecallFolder,
  searchRecallVault,
  syncRecallSources,
} from "../src/store/deepRecall.js";
import { buildDailyBriefing, formatDailyBriefing, formatDailyBriefingSpeechScript } from "../src/store/briefing.js";
import { callAeolusMcpTool } from "../src/store/mcpToolsServer.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Builds a minimal valid Stored ZIP buffer with one entry (for pure-TS .docx verification). */
function buildMinimalZip(entryName: string, contentUtf8: string): Uint8Array {
  const nameBytes = Buffer.from(entryName, "utf8");
  const dataBytes = Buffer.from(contentUtf8, "utf8");
  const lh = Buffer.alloc(30 + nameBytes.length);
  lh.writeUInt32LE(0x04034b50, 0); // local file header sig
  lh.writeUInt16LE(20, 4); // version needed
  lh.writeUInt16LE(0, 8); // method 0 (stored)
  lh.writeUInt32LE(dataBytes.length, 18); // compressed size
  lh.writeUInt32LE(dataBytes.length, 22); // uncompressed size
  lh.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(lh, 30);

  const cdOffset = lh.length + dataBytes.length;
  const cd = Buffer.alloc(46 + nameBytes.length);
  cd.writeUInt32LE(0x02014b50, 0); // central dir sig
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0, 10); // method 0
  cd.writeUInt32LE(dataBytes.length, 20);
  cd.writeUInt32LE(dataBytes.length, 24);
  cd.writeUInt16LE(nameBytes.length, 28);
  cd.writeUInt32LE(0, 42); // local header offset
  nameBytes.copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lh, dataBytes, cd, eocd]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 1: Companion Journal, People Graph & Rich Document/Folder Recall", () => {
  test("logs journal entries, tracks streaks, parses <aeolus-journal>, and feeds Briefing + Proactive cues", async () => {
    const dir = makeTempDir("aeolus-wave1-journal-");
    const day1 = new Date("2026-12-14T10:00:00.000Z");
    const day2 = new Date("2026-12-15T18:00:00.000Z");

    const fakeKey = ["sk", "ant", "api03", "journalredactiontest123456"].join("-");
    const entry = appendJournalEntry(
      { text: `Locked boss parry timing today #godot (never log ${fakeKey})`, mood: "energized", now: day2 },
      { dir },
    );
    expect(entry.ok).toBe(true);

    const h = addJournalHabit("Daily Walk", "daily", dir);
    expect(h.ok).toBe(true);
    expect(checkInJournalHabit("Daily Walk", { dir, now: day1 }).ok).toBe(true);
    const ci2 = checkInJournalHabit("Daily Walk", { dir, now: day2 });
    expect(ci2.ok).toBe(true);
    if (ci2.ok) expect(ci2.streak).toBe(2);

    const summary = buildJournalBriefingSummary(dir, day2);
    expect(summary?.entriesToday).toBe(1);
    expect(summary?.topStreaks[0]?.streak).toBe(2);

    const cue = buildProactiveJournalCue(dir, day2);
    expect(cue).toContain("boss parry timing");

    // Directive parsing
    const parsedDir = parseJournalDirectives(
      'Sounds awesome!\n<aeolus-journal mood="calm" tags="walk,ideas">Had an idea for dynamic boss music.</aeolus-journal>',
    );
    expect(parsedDir.found).toBe(true);
    expect(parsedDir.cleanText).toBe("Sounds awesome!");
    expect(parsedDir.entries[0]?.mood).toBe("calm");
    expect(parsedDir.entries[0]?.tags).toEqual(["walk", "ideas"]);

    // Briefing surfaces Journal & Habits + speech script
    const brief = await buildDailyBriefing({ dir, now: day2, includeQuota: false });
    expect(formatDailyBriefing(brief)).toContain("Journal & Habits");
    expect(formatDailyBriefingSpeechScript(brief)).toContain("Daily Walk streak is at 2 days");
  });

  test("manages People & Commitments graph, syncs into Deep Recall, and surfaces in Daily Briefing", async () => {
    const dir = makeTempDir("aeolus-wave1-people-");

    const p = upsertPerson(
      { name: "Sarah", relationship: "Playtester", note: "Loves tight dodge-roll frames" },
      dir,
    );
    expect(p.ok).toBe(true);

    const c = addCommitment(
      { personQuery: "Sarah", text: "Send Godot combat demo build", direction: "owed_by_me", dueDate: "Friday" },
      dir,
    );
    expect(c.ok).toBe(true);
    if (!c.ok) return;

    expect(listOpenCommitments(dir).length).toBe(1);

    // Sync into Deep Recall and search by person/context
    const sync = syncRecallSources({ dir });
    expect(sync.indexed).toBeGreaterThanOrEqual(1);
    const hits = searchRecallVault("Sarah dodge-roll Godot combat demo", { dir });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.sourceType).toBe("people");

    // Daily Briefing includes Open Commitments
    const brief = await buildDailyBriefing({ dir, includeQuota: false });
    expect(formatDailyBriefing(brief)).toContain("Open Commitments");
    expect(formatDailyBriefing(brief)).toContain("Sarah");

    expect(completeCommitment(c.commitment.id, dir).ok).toBe(true);
    expect(listOpenCommitments(dir).length).toBe(0);
  });

  test("extracts .docx and .pdf text locally and recursively indexes folders respecting .gitignore", async () => {
    const dir = makeTempDir("aeolus-wave1-docs-");
    const docsDir = makeTempDir("aeolus-wave1-folder-");

    // Pure-TS .docx extraction
    const docxXml =
      '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Aeolus Spec: Zero-Dependency DOCX Extraction &amp; Recall.</w:t></w:r></w:p></w:body></w:document>';
    const docxBuf = buildMinimalZip("word/document.xml", docxXml);
    const docxRes = extractDocxTextFromBuffer(docxBuf);
    expect(docxRes.ok).toBe(true);
    expect(docxRes.text).toContain("Zero-Dependency DOCX Extraction & Recall.");

    const docxPath = join(docsDir, "design.docx");
    writeFileSync(docxPath, docxBuf);

    // Pure-TS .pdf extraction
    const minimalPdf = "%PDF-1.4\n1 0 obj\n<< /Length 48 >>\nstream\nBT /F1 12 Tf (Aeolus Vulkan Frame Pacing) Tj ET\nendstream\nendobj\n%%EOF\n";
    expect(extractPdfTextPureTs(Buffer.from(minimalPdf, "latin1"))).toContain("Aeolus Vulkan Frame Pacing");
    const pdfPath = join(docsDir, "notes.pdf");
    writeFileSync(pdfPath, minimalPdf, "latin1");

    // Folder with .gitignore, ignored dir, sensitive .env, and valid nested doc
    writeFileSync(join(docsDir, ".gitignore"), "ignored-dir/\n*.tmp.md\n");
    mkdirSync(join(docsDir, "ignored-dir"), { recursive: true });
    writeFileSync(join(docsDir, "ignored-dir", "skip.md"), "SHOULD_NOT_BE_INDEXED");
    writeFileSync(join(docsDir, "scratch.tmp.md"), "SHOULD_NOT_BE_INDEXED_TMP");
    writeFileSync(join(docsDir, ".env"), "SECRET_TOKEN=neverindex");
    mkdirSync(join(docsDir, "nested"), { recursive: true });
    writeFileSync(join(docsDir, "nested", "architecture.md"), "Save slots use atomic rename on POSIX.");

    const folderRes = ingestRecallFolder(docsDir, { dir });
    expect(folderRes.indexed).toBe(3); // design.docx + notes.pdf + nested/architecture.md

    expect(searchRecallVault("DOCX Extraction", { dir }).length).toBe(1);
    expect(searchRecallVault("Vulkan Frame Pacing", { dir }).length).toBe(1);
    expect(searchRecallVault("atomic rename POSIX", { dir }).length).toBe(1);
    expect(searchRecallVault("SHOULD_NOT_BE_INDEXED", { dir }).length).toBe(0);

    // /recall add <folder> CLI/slash command works directly
    const cmdRes = await applyRecallCommand(`add ${docsDir}`, { dir });
    expect(cmdRes.ok).toBe(true);
    expect(cmdRes.message).toContain("Folder indexed");
    expect(ingestRecallFile(docxPath, { dir }).unchanged).toBe(true);
  });

  test("wires CLI, MCP tools (aeolus_journal, aeolus_people), and PWA /api/journal + /api/people", async () => {
    const dir = makeTempDir("aeolus-wave1-surf-");

    expect(parseCliArgs(["journal", "week"]).command).toBe("journal");
    expect(parseCliArgs(["people", "list"]).command).toBe("people");

    const jMcp = await callAeolusMcpTool("aeolus_journal", { action: "add", text: "Great sparring session" }, { dir });
    expect(jMcp.isError).toBeUndefined();
    const pMcp = await callAeolusMcpTool(
      "aeolus_people",
      { action: "promise", name: "Alex", text: "Share shader snippet", dueDate: "Monday" },
      { dir },
    );
    expect(pMcp.isError).toBeUndefined();

    const fakeBridge = { getOnboardingDir: () => dir, getSnapshot: () => ({ cwd: dir }) } as any;
    const handler = createMobileWebFetchHandler({ bridge: fakeBridge, token: "t1" });
    const jApi = await handler(
      new Request("http://127.0.0.1/api/journal", { headers: { Authorization: "Bearer t1" } }),
      {} as any,
    );
    expect(jApi?.status).toBe(200);
    const pApi = await handler(
      new Request("http://127.0.0.1/api/people", { headers: { Authorization: "Bearer t1" } }),
      {} as any,
    );
    expect(pApi?.status).toBe(200);

    expect(applyJournalCommand("today", { dir }).ok).toBe(true);
    expect(applyPeopleCommand("show Alex", { dir }).message).toContain("Share shader snippet");
  });
});
