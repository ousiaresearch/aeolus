import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  exportSessionTranscript,
  isForbiddenIndexPath,
  SessionIndexDb,
} from "../src/store/sessionIndex.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "agy-p3-search-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("Phase 3+ Unified FTS5 Search, /insights & /save", () => {
  test("indexes agy + foreign transcripts (hermes/claude/codex), skips secret paths, and redacts content", () => {
    const fakeHome = join(tempDir, "home");
    const dbPath = join(tempDir, "search.db");

    // Create mock agy transcript
    const agyLogDir = join(fakeHome, ".gemini/antigravity-cli/brain/sess-agy-1/.system_generated/logs");
    mkdirSync(agyLogDir, { recursive: true });
    writeFileSync(
      join(agyLogDir, "transcript.jsonl"),
      [
        JSON.stringify({
          type: "USER_INPUT",
          content: "Build FTS5 search across foreign sessions",
          cwd: "/repo/agy-tui",
          model: "Gemini 4 Neon",
        }),
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          content: "Implemented bun:sqlite FTS5 with token sk-ant-api03-SECRETSECRETSECRET1234567890",
          usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 800 },
          tool_name: "write_file",
        }),
      ].join("\n"),
      "utf8",
    );

    // Create mock hermes session + forbidden secret files that MUST be skipped
    const hermesDir = join(fakeHome, ".hermes/sessions");
    mkdirSync(join(hermesDir, "credentials"), { recursive: true });
    writeFileSync(join(hermesDir, ".env"), "OPENAI_API_KEY=sk-proj-forbidden12345678901234567890\n", "utf8");
    writeFileSync(join(hermesDir, "auth.json"), '{"token":"secret"}\n', "utf8");
    writeFileSync(join(hermesDir, "credentials", "oauth.json"), '{"secret":"never"}\n', "utf8");
    writeFileSync(
      join(hermesDir, "hermes-1.json"),
      JSON.stringify({
        title: "Hermes Telegram Gateway Architecture",
        cwd: "/repo/hermes",
        model: "claude-opus-4-6",
        messages: [
          { role: "user", content: "How does Telegram long polling avoid deadlocks?" },
          { role: "assistant", content: "Dispatch approval prompts asynchronously while polling." },
        ],
      }),
      "utf8",
    );

    // Create mock claude & codex transcripts
    const claudeDir = join(fakeHome, ".claude/projects/demo");
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(
      join(claudeDir, "claude-1.jsonl"),
      JSON.stringify({ role: "user", content: "Refactor shadow git checkpoint rollback", model: "claude-sonnet-4-6" }) + "\n",
      "utf8",
    );
    const codexDir = join(fakeHome, ".codex/sessions");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, "codex-1.jsonl"),
      JSON.stringify({ role: "assistant", content: "Verified SQLite DAG topological sort", model: "gpt-5" }) + "\n",
      "utf8",
    );

    expect(isForbiddenIndexPath(join(hermesDir, ".env"))).toBe(true);
    expect(isForbiddenIndexPath(join(hermesDir, "auth.json"))).toBe(true);
    expect(isForbiddenIndexPath(join(hermesDir, "credentials", "oauth.json"))).toBe(true);

    const db = new SessionIndexDb(dbPath);
    try {
      const report = db.syncAllSources({ homeDir: fakeHome });
      expect(report.totalSessions).toBe(4);
      expect(report.bySource.agy).toBe(1);
      expect(report.bySource.hermes).toBe(1);
      expect(report.bySource.claude).toBe(1);
      expect(report.bySource.codex).toBe(1);

      // Search across all sources (matches both user & assistant messages mentioning FTS5)
      const hits = db.search("FTS5");
      expect(hits.length).toBe(2);
      expect(hits.every((h) => h.source === "agy")).toBe(true);
      // Secret MUST be redacted in FTS5 index!
      const assistantHit = hits.find((h) => h.role === "assistant");
      expect(assistantHit).toBeDefined();
      expect(assistantHit!.snippet).not.toContain("SECRETSECRETSECRET");
      expect(assistantHit!.snippet).toContain("[REDACTED:API_KEY]");

      // Source filtering works
      const hermesHits = db.search("deadlocks", { source: "hermes" });
      expect(hermesHits.length).toBe(1);
      expect(db.search("deadlocks", { source: "codex" }).length).toBe(0);

      // Forbidden secret file content never indexed
      expect(db.search("forbidden12345678901234567890").length).toBe(0);

      // Insights telemetry aggregation
      const insights = db.computeInsights();
      expect(insights.totalSessions).toBe(4);
      expect(insights.poolBreakdown.gemini.sessions).toBe(1);
      expect(insights.poolBreakdown.thirdParty.sessions).toBe(3);
      expect(insights.tokens.cacheRead).toBe(800);
      expect(insights.tokens.cacheHitPct).toBe(40); // 800 / (1200 + 800)
      expect(insights.topTools[0]).toEqual({ name: "write_file", count: 1 });
    } finally {
      db.close();
    }
  });

  test("exports secret-redacted Markdown, JSON, and HTML transcripts via /save", () => {
    const sampleMessages = [
      {
        id: "m1",
        role: "user" as const,
        content: "Use key ghp_1234567890abcdefghij1234567890abcd to test export",
        timestamp: Date.now(),
      },
      {
        id: "m2",
        role: "assistant" as const,
        content: "Done! Verified output cleanly.",
        timestamp: Date.now(),
      },
    ];

    for (const format of ["md", "json", "html"] as const) {
      const outPath = join(tempDir, `export.${format}`);
      const res = exportSessionTranscript({
        sessionId: "sess-export-1",
        title: "Secret Export Test",
        cwd: tempDir,
        model: "Gemini 4 Neon",
        mode: "auto",
        messages: sampleMessages,
        usage: { inputTokens: 100, outputTokens: 50, cachedReadTokens: 80 },
        format,
        outPath,
      });

      expect(existsSync(res.path)).toBe(true);
      expect(res.redactions).toBeGreaterThanOrEqual(1);
      const body = readFileSync(res.path, "utf8");
      expect(body).not.toContain("ghp_1234567890");
      expect(body).toContain("[REDACTED:GITHUB_TOKEN]");
      if (format === "html") expect(body).toContain("<!doctype html>");
      if (format === "json") expect(JSON.parse(body).redactionsApplied).toBeGreaterThanOrEqual(1);
    }
  });
});
