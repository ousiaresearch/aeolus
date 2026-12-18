import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { ChatMessage } from "./appStore.js";
import { AEOLUS_DIR } from "./discovery.js";
import { classifyModelPool } from "./quota.js";
import { redactSecrets, redactSecretsWithCount } from "./redact.js";

export const SESSION_INDEX_DB_PATH = join(AEOLUS_DIR, "search.db");

export type TranscriptSource = "agy" | "hermes" | "claude" | "codex";

export interface IndexedSessionSummary {
  sessionId: string;
  source: TranscriptSource;
  title: string;
  cwd: string;
  model: string;
  updatedAt: string;
  messageCount: number;
  tokensIn: number;
  tokensOut: number;
  cacheRead: number;
  toolsJson: string;
  sourcePath: string;
}

export interface SearchHit {
  sessionId: string;
  source: TranscriptSource;
  title: string;
  cwd: string;
  model: string;
  role: string;
  snippet: string;
  updatedAt: string;
  sourcePath: string;
  rank: number;
}

export interface IndexSyncReport {
  scannedFiles: number;
  indexedFiles: number;
  skippedFiles: number;
  totalSessions: number;
  totalMessages: number;
  bySource: Record<TranscriptSource, number>;
}

export interface SessionInsightsReport {
  generatedAt: string;
  totalSessions: number;
  totalMessages: number;
  bySource: Record<TranscriptSource, number>;
  poolBreakdown: {
    gemini: { sessions: number; tokens: number };
    thirdParty: { sessions: number; tokens: number };
    other: { sessions: number; tokens: number };
  };
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheHitPct: number;
  };
  topTools: Array<{ name: string; count: number }>;
  topWorkspaces: Array<{ cwd: string; sessions: number }>;
  recentDays: Array<{ day: string; sessions: number }>;
}

export interface ExportSessionOptions {
  sessionId: string;
  title: string;
  cwd: string;
  model: string;
  mode: string;
  messages: ChatMessage[];
  usage?: { inputTokens: number; outputTokens: number; cachedReadTokens: number };
  format: "md" | "json" | "html";
  outPath?: string;
}

export interface ExportSessionResult {
  path: string;
  format: "md" | "json" | "html";
  bytes: number;
  redactions: number;
  messageCount: number;
}

// Strict zero-secret path guard for foreign & local indexing
const FORBIDDEN_PATH_RE =
  /(?:^|[/\\])(?:\.env(?:\.[^/\\]+)?|auth\.json|credentials|secrets?\.json|telegram\.token|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx))$/i;

export function isForbiddenIndexPath(filePath: string): boolean {
  if (FORBIDDEN_PATH_RE.test(filePath)) return true;
  if (/[/\\]credentials[/\\]/i.test(filePath)) return true;
  return false;
}

export class SessionIndexDb {
  readonly db: Database;
  readonly dbPath: string;

  constructor(dbPath = SESSION_INDEX_DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        cwd TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0,
        tools_json TEXT NOT NULL DEFAULT '{}',
        source_path TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS indexed_files (
        file_path TEXT PRIMARY KEY,
        mtime_ms REAL NOT NULL,
        size_bytes INTEGER NOT NULL,
        session_id TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        session_id UNINDEXED,
        source UNINDEXED,
        role UNINDEXED,
        title,
        content,
        tokenize = 'porter unicode61'
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  upsertSession(
    summary: IndexedSessionSummary,
    messages: Array<{ role: string; content: string }>,
  ): void {
    const safeTitle = redactSecrets(summary.title || summary.sessionId);
    const tx = this.db.transaction(() => {
      this.db
        .query(
          `INSERT OR REPLACE INTO sessions (
            session_id, source, title, cwd, model, updated_at,
            message_count, tokens_in, tokens_out, cache_read, tools_json, source_path
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          summary.sessionId,
          summary.source,
          safeTitle,
          summary.cwd,
          summary.model,
          summary.updatedAt,
          messages.length,
          summary.tokensIn,
          summary.tokensOut,
          summary.cacheRead,
          summary.toolsJson,
          summary.sourcePath,
        );

      this.db.query("DELETE FROM messages_fts WHERE session_id = ?").run(summary.sessionId);
      const insertMsg = this.db.query(
        "INSERT INTO messages_fts (session_id, source, role, title, content) VALUES (?, ?, ?, ?, ?)",
      );
      for (const msg of messages) {
        const clean = redactSecrets(msg.content).trim();
        if (!clean) continue;
        insertMsg.run(summary.sessionId, summary.source, msg.role, safeTitle, clean.slice(0, 16_000));
      }
    });
    tx();
  }

  upsertLiveSession(opts: {
    sessionId: string;
    title: string;
    cwd: string;
    model: string;
    messages: ChatMessage[];
    tokensIn?: number;
    tokensOut?: number;
    cacheRead?: number;
  }): void {
    const toolCounts: Record<string, number> = {};
    const rows: Array<{ role: string; content: string }> = [];

    for (const msg of opts.messages) {
      if (msg.content?.trim()) {
        rows.push({ role: msg.role, content: msg.content });
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          const name = tc.title || tc.kind || "tool";
          toolCounts[name] = (toolCounts[name] ?? 0) + 1;
        }
      }
    }

    this.upsertSession(
      {
        sessionId: opts.sessionId,
        source: "agy",
        title: opts.title || opts.sessionId,
        cwd: opts.cwd,
        model: opts.model,
        updatedAt: new Date().toISOString(),
        messageCount: rows.length,
        tokensIn: opts.tokensIn ?? 0,
        tokensOut: opts.tokensOut ?? 0,
        cacheRead: opts.cacheRead ?? 0,
        toolsJson: JSON.stringify(toolCounts),
        sourcePath: "live://session",
      },
      rows,
    );
  }

  syncAllSources(options: { homeDir?: string; maxFilesPerSource?: number } = {}): IndexSyncReport {
    const home = options.homeDir ?? homedir();
    const limit = options.maxFilesPerSource ?? 150;
    let scannedFiles = 0;
    let indexedFiles = 0;
    let skippedFiles = 0;

    const candidates: Array<{ source: TranscriptSource; filePath: string }> = [];

    // 1. AGY local transcripts (~/.gemini/antigravity-cli/brain/*/transcript.jsonl)
    const agyBrain = join(home, ".gemini", "antigravity-cli", "brain");
    if (existsSync(agyBrain)) {
      const dirs = safeReaddir(agyBrain).slice(0, limit);
      for (const dir of dirs) {
        const p = join(agyBrain, dir, ".system_generated", "logs", "transcript.jsonl");
        if (existsSync(p)) candidates.push({ source: "agy", filePath: p });
      }
    }

    // 2. Hermes sessions (~/.hermes/sessions/ flat JSON + ~/.hermes/**/state.db SQLite)
    collectJsonTranscripts(join(home, ".hermes", "sessions"), "hermes", limit, candidates);

    // 3. Claude Code projects (~/.claude/projects/)
    collectJsonTranscripts(join(home, ".claude", "projects"), "claude", limit, candidates);

    // 4. Codex sessions (~/.codex/sessions/)
    collectJsonTranscripts(join(home, ".codex", "sessions"), "codex", limit, candidates);

    const checkFile = this.db.query<
      { mtime_ms: number; size_bytes: number },
      [string]
    >("SELECT mtime_ms, size_bytes FROM indexed_files WHERE file_path = ?");
    const markFile = this.db.query(
      "INSERT OR REPLACE INTO indexed_files (file_path, mtime_ms, size_bytes, session_id) VALUES (?, ?, ?, ?)",
    );

    for (const item of candidates) {
      scannedFiles += 1;
      if (isForbiddenIndexPath(item.filePath)) {
        skippedFiles += 1;
        continue;
      }

      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(item.filePath);
        if (!st.isFile() || st.size === 0 || st.size > 12 * 1024 * 1024) {
          skippedFiles += 1;
          continue;
        }
      } catch {
        skippedFiles += 1;
        continue;
      }

      const prev = checkFile.get(item.filePath);
      if (prev && Math.abs(prev.mtime_ms - st.mtimeMs) < 1 && prev.size_bytes === st.size) {
        skippedFiles += 1;
        continue;
      }

      const parsed = parseTranscriptFile(item.source, item.filePath, st.mtime);
      if (!parsed || parsed.messages.length === 0) {
        skippedFiles += 1;
        continue;
      }

      this.upsertSession(parsed.summary, parsed.messages);
      markFile.run(item.filePath, st.mtimeMs, st.size, parsed.summary.sessionId);
      indexedFiles += 1;
    }

    // 2b. Hermes SQLite state.db transcripts (~/.hermes/state.db & ~/.hermes/profiles/*/state.db)
    const hermesSql = this.syncHermesStateDbs(home, limit, checkFile, markFile);
    scannedFiles += hermesSql.scanned;
    indexedFiles += hermesSql.indexed;
    skippedFiles += hermesSql.skipped;

    const totals = this.getCounts();
    return {
      scannedFiles,
      indexedFiles,
      skippedFiles,
      totalSessions: totals.totalSessions,
      totalMessages: totals.totalMessages,
      bySource: totals.bySource,
    };
  }

  private syncHermesStateDbs(
    home: string,
    limit: number,
    checkFile: ReturnType<Database["query"]>,
    markFile: ReturnType<Database["query"]>,
  ): { scanned: number; indexed: number; skipped: number } {
    let scanned = 0;
    let indexed = 0;
    let skipped = 0;

    const dbCandidates: Array<{ dbPath: string; profile: string }> = [];
    const rootStateDb = join(home, ".hermes", "state.db");
    if (existsSync(rootStateDb)) {
      dbCandidates.push({ dbPath: rootStateDb, profile: "" });
    }
    const profilesRoot = join(home, ".hermes", "profiles");
    if (existsSync(profilesRoot)) {
      for (const prof of safeReaddir(profilesRoot)) {
        const p = join(profilesRoot, prof, "state.db");
        if (existsSync(p)) {
          dbCandidates.push({ dbPath: p, profile: prof });
        }
      }
    }

    interface HermesSessionRow {
      id: string;
      title: string | null;
      display_name: string | null;
      cwd: string | null;
      model: string | null;
      profile_name: string | null;
      started_at: number | null;
      last_activity_at: number | null;
      message_count: number | null;
      input_tokens: number | null;
      output_tokens: number | null;
      cache_read_tokens: number | null;
      tool_names: string | null;
      transcript_revision: number | null;
    }

    interface HermesMsgRow {
      role: string | null;
      content: string | null;
      tool_name: string | null;
    }

    for (const candidate of dbCandidates) {
      if (isForbiddenIndexPath(candidate.dbPath)) {
        skipped += 1;
        continue;
      }
      let hdb: Database | null = null;
      try {
        hdb = new Database(candidate.dbPath, { readonly: true });
        const tables = hdb
          .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sessions', 'messages')",
          )
          .all()
          .map((t) => t.name);
        if (!tables.includes("sessions") || !tables.includes("messages")) {
          continue;
        }

        // Inspect optional columns safely so older Hermes state.db schemas still work
        const sessCols = new Set(
          hdb
            .query<{ name: string }, []>("PRAGMA table_info(sessions)")
            .all()
            .map((c) => c.name),
        );
        const msgCols = new Set(
          hdb
            .query<{ name: string }, []>("PRAGMA table_info(messages)")
            .all()
            .map((c) => c.name),
        );

        const colOrNull = (name: string) => (sessCols.has(name) ? name : `NULL AS ${name}`);
        const hiddenClause = sessCols.has("hidden") ? "WHERE COALESCE(hidden, 0) = 0" : "";
        const orderExpr = sessCols.has("last_activity_at")
          ? "COALESCE(last_activity_at, started_at)"
          : "started_at";

        const sessRows = hdb
          .query<HermesSessionRow, [number]>(
            `SELECT id,
                    ${colOrNull("title")},
                    ${colOrNull("display_name")},
                    ${colOrNull("cwd")},
                    ${colOrNull("model")},
                    ${colOrNull("profile_name")},
                    ${colOrNull("started_at")},
                    ${colOrNull("last_activity_at")},
                    ${colOrNull("message_count")},
                    ${colOrNull("input_tokens")},
                    ${colOrNull("output_tokens")},
                    ${colOrNull("cache_read_tokens")},
                    ${colOrNull("tool_names")},
                    ${colOrNull("transcript_revision")}
             FROM sessions
             ${hiddenClause}
             ORDER BY ${orderExpr} DESC
             LIMIT ?`,
          )
          .all(limit);

        const msgFilter = msgCols.has("active")
          ? msgCols.has("compacted")
            ? "AND (active = 1 OR compacted = 1)"
            : "AND active = 1"
          : "";
        const toolNameExpr = msgCols.has("tool_name") ? "tool_name" : "NULL AS tool_name";
        const msgStmt = hdb.query<HermesMsgRow, [string]>(
          `SELECT role, content, ${toolNameExpr}
           FROM messages
           WHERE session_id = ? ${msgFilter}
           ORDER BY id ASC`,
        );

        for (const row of sessRows) {
          scanned += 1;
          const sidKey = `sqlite://${candidate.dbPath}#${row.id}`;
          const activitySec = Number(row.last_activity_at ?? row.started_at ?? 0);
          const mtimeMs = Math.round(activitySec * 1000);
          const revisionSig =
            Number(row.transcript_revision ?? 0) * 1_000_000 + Number(row.message_count ?? 0);

          const prev = checkFile.get(sidKey) as { mtime_ms: number; size_bytes: number } | null;
          if (prev && Math.abs(prev.mtime_ms - mtimeMs) < 1 && prev.size_bytes === revisionSig) {
            skipped += 1;
            continue;
          }

          const rawMsgs = msgStmt.all(row.id);
          const messages: Array<{ role: string; content: string }> = [];
          const toolCounts: Record<string, number> = {};

          for (const m of rawMsgs) {
            const role = (m.role ?? "assistant").trim() || "assistant";
            const content = typeof m.content === "string" ? m.content.trim() : "";
            if (m.tool_name && m.tool_name.trim()) {
              toolCounts[m.tool_name.trim()] = (toolCounts[m.tool_name.trim()] ?? 0) + 1;
            }
            if (content) {
              messages.push({ role, content });
            }
          }

          if (messages.length === 0) {
            skipped += 1;
            continue;
          }

          if (Object.keys(toolCounts).length === 0 && row.tool_names) {
            try {
              const parsedTools = JSON.parse(row.tool_names);
              if (Array.isArray(parsedTools)) {
                for (const t of parsedTools) {
                  if (typeof t === "string" && t.trim()) {
                    toolCounts[t.trim()] = (toolCounts[t.trim()] ?? 0) + 1;
                  }
                }
              }
            } catch {
              // ignore malformed tool_names JSON
            }
          }

          const profLabel = candidate.profile || row.profile_name || "";
          const sessionId = profLabel ? `hermes:${profLabel}:${row.id}` : `hermes:${row.id}`;
          const firstUser = messages.find((m) => m.role === "user")?.content ?? "";
          const title =
            (row.display_name || row.title || firstUser.slice(0, 80) || `Hermes ${row.id.slice(0, 8)}`).trim();
          const updatedAt =
            activitySec > 0 ? new Date(activitySec * 1000).toISOString() : new Date().toISOString();

          this.upsertSession(
            {
              sessionId,
              source: "hermes",
              title,
              cwd: row.cwd ?? "",
              model: row.model ?? "",
              updatedAt,
              messageCount: messages.length,
              tokensIn: Number(row.input_tokens ?? 0) || 0,
              tokensOut: Number(row.output_tokens ?? 0) || 0,
              cacheRead: Number(row.cache_read_tokens ?? 0) || 0,
              toolsJson: JSON.stringify(toolCounts),
              sourcePath: `${candidate.dbPath}#session=${row.id}`,
            },
            messages,
          );
          markFile.run(sidKey, mtimeMs, revisionSig, sessionId);
          indexed += 1;
        }
      } catch {
        skipped += 1;
      } finally {
        try {
          hdb?.close();
        } catch {
          // ignore
        }
      }
    }

    return { scanned, indexed, skipped };
  }

  getCounts(): {
    totalSessions: number;
    totalMessages: number;
    bySource: Record<TranscriptSource, number>;
  } {
    const bySource: Record<TranscriptSource, number> = {
      agy: 0,
      hermes: 0,
      claude: 0,
      codex: 0,
    };
    const rows = this.db
      .query<{ source: TranscriptSource; cnt: number }, []>(
        "SELECT source, COUNT(*) as cnt FROM sessions GROUP BY source",
      )
      .all();
    let totalSessions = 0;
    for (const r of rows) {
      if (r.source in bySource) bySource[r.source] = r.cnt;
      totalSessions += r.cnt;
    }
    const msgRow = this.db
      .query<{ total: number | null }, []>("SELECT SUM(message_count) as total FROM sessions")
      .get();
    return {
      totalSessions,
      totalMessages: msgRow?.total ?? 0,
      bySource,
    };
  }

  search(
    rawQuery: string,
    options: { source?: TranscriptSource | "all"; limit?: number } = {},
  ): SearchHit[] {
    const limit = Math.max(1, Math.min(100, options.limit ?? 25));
    const source = options.source ?? "all";
    const trimmed = rawQuery.trim();

    if (!trimmed) {
      const sql =
        source === "all"
          ? `SELECT session_id, source, title, cwd, model, updated_at, source_path
             FROM sessions ORDER BY updated_at DESC LIMIT ?`
          : `SELECT session_id, source, title, cwd, model, updated_at, source_path
             FROM sessions WHERE source = ? ORDER BY updated_at DESC LIMIT ?`;
      const rows = (
        source === "all"
          ? this.db.query(sql).all(limit)
          : this.db.query(sql).all(source, limit)
      ) as Array<{
        session_id: string;
        source: TranscriptSource;
        title: string;
        cwd: string;
        model: string;
        updated_at: string;
        source_path: string;
      }>;
      return rows.map((r, idx) => ({
        sessionId: r.session_id,
        source: r.source,
        title: r.title,
        cwd: r.cwd,
        model: r.model,
        role: "session",
        snippet: r.title,
        updatedAt: r.updated_at,
        sourcePath: r.source_path,
        rank: idx,
      }));
    }

    const ftsQuery = buildSafeFtsQuery(trimmed);
    if (!ftsQuery) return [];

    const sql =
      source === "all"
        ? `SELECT
             m.session_id, m.source, m.role,
             snippet(messages_fts, 4, '[', ']', '…', 18) AS snippet,
             bm25(messages_fts) AS rank,
             s.title, s.cwd, s.model, s.updated_at, s.source_path
           FROM messages_fts m
           JOIN sessions s ON s.session_id = m.session_id
           WHERE messages_fts MATCH ?
           ORDER BY rank ASC
           LIMIT ?`
        : `SELECT
             m.session_id, m.source, m.role,
             snippet(messages_fts, 4, '[', ']', '…', 18) AS snippet,
             bm25(messages_fts) AS rank,
             s.title, s.cwd, s.model, s.updated_at, s.source_path
           FROM messages_fts m
           JOIN sessions s ON s.session_id = m.session_id
           WHERE messages_fts MATCH ? AND m.source = ?
           ORDER BY rank ASC
           LIMIT ?`;

    const rows = (
      source === "all"
        ? this.db.query(sql).all(ftsQuery, limit)
        : this.db.query(sql).all(ftsQuery, source, limit)
    ) as Array<{
      session_id: string;
      source: TranscriptSource;
      role: string;
      snippet: string;
      rank: number;
      title: string;
      cwd: string;
      model: string;
      updated_at: string;
      source_path: string;
    }>;

    return rows.map((r) => ({
      sessionId: r.session_id,
      source: r.source,
      title: r.title,
      cwd: r.cwd,
      model: r.model,
      role: r.role,
      snippet: (r.snippet || r.title).replace(/\s+/g, " ").trim(),
      updatedAt: r.updated_at,
      sourcePath: r.source_path,
      rank: r.rank,
    }));
  }

  computeInsights(): SessionInsightsReport {
    const rows = this.db
      .query<
        {
          source: TranscriptSource;
          cwd: string;
          model: string;
          updated_at: string;
          message_count: number;
          tokens_in: number;
          tokens_out: number;
          cache_read: number;
          tools_json: string;
        },
        []
      >(
        `SELECT source, cwd, model, updated_at, message_count, tokens_in, tokens_out, cache_read, tools_json
         FROM sessions`,
      )
      .all();

    const bySource: Record<TranscriptSource, number> = {
      agy: 0,
      hermes: 0,
      claude: 0,
      codex: 0,
    };
    const poolBreakdown = {
      gemini: { sessions: 0, tokens: 0 },
      thirdParty: { sessions: 0, tokens: 0 },
      other: { sessions: 0, tokens: 0 },
    };
    let totalMessages = 0;
    let totalIn = 0;
    let totalOut = 0;
    let totalCache = 0;
    const toolMap = new Map<string, number>();
    const cwdMap = new Map<string, number>();
    const dayMap = new Map<string, number>();

    for (const r of rows) {
      if (r.source in bySource) bySource[r.source] += 1;
      totalMessages += r.message_count;
      totalIn += r.tokens_in;
      totalOut += r.tokens_out;
      totalCache += r.cache_read;

      const sessionTokens = r.tokens_in + r.tokens_out;
      const pool = classifyModelPool(r.model || (r.source === "claude" ? "claude" : r.source === "codex" ? "gpt" : ""));
      if (pool === "gemini") {
        poolBreakdown.gemini.sessions += 1;
        poolBreakdown.gemini.tokens += sessionTokens;
      } else if (pool === "third_party") {
        poolBreakdown.thirdParty.sessions += 1;
        poolBreakdown.thirdParty.tokens += sessionTokens;
      } else {
        poolBreakdown.other.sessions += 1;
        poolBreakdown.other.tokens += sessionTokens;
      }

      if (r.cwd) {
        cwdMap.set(r.cwd, (cwdMap.get(r.cwd) ?? 0) + 1);
      }

      const day = (r.updated_at || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        dayMap.set(day, (dayMap.get(day) ?? 0) + 1);
      }

      try {
        const parsedTools = JSON.parse(r.tools_json || "{}") as Record<string, number>;
        for (const [tool, count] of Object.entries(parsedTools)) {
          if (typeof count === "number" && count > 0) {
            toolMap.set(tool, (toolMap.get(tool) ?? 0) + count);
          }
        }
      } catch {
        // ignore malformed tools json
      }
    }

    const totalInputWithCache = totalIn + totalCache;
    const cacheHitPct =
      totalInputWithCache > 0 ? Math.round((totalCache / totalInputWithCache) * 100) : 0;

    return {
      generatedAt: new Date().toISOString(),
      totalSessions: rows.length,
      totalMessages,
      bySource,
      poolBreakdown,
      tokens: {
        input: totalIn,
        output: totalOut,
        cacheRead: totalCache,
        cacheHitPct,
      },
      topTools: [...toolMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({ name, count })),
      topWorkspaces: [...cwdMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([cwd, sessions]) => ({ cwd, sessions })),
      recentDays: [...dayMap.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 7)
        .map(([day, sessions]) => ({ day, sessions })),
    };
  }
}

export function buildSafeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["'()*^:]/g, "").trim())
    .filter(Boolean);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"*`).join(" AND ");
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function collectJsonTranscripts(
  rootDir: string,
  source: TranscriptSource,
  limit: number,
  out: Array<{ source: TranscriptSource; filePath: string }>,
  depth = 0,
): void {
  if (!existsSync(rootDir) || depth > 3) return;
  let added = 0;
  for (const name of safeReaddir(rootDir)) {
    if (added >= limit) break;
    const full = join(rootDir, name);
    if (isForbiddenIndexPath(full)) continue;
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        collectJsonTranscripts(full, source, limit - added, out, depth + 1);
      } else if (st.isFile()) {
        const ext = extname(name).toLowerCase();
        if (ext === ".jsonl" || ext === ".json" || ext === ".md") {
          out.push({ source, filePath: full });
          added += 1;
        }
      }
    } catch {
      // skip unreadable
    }
  }
}

function parseTranscriptFile(
  source: TranscriptSource,
  filePath: string,
  mtime: Date,
): { summary: IndexedSessionSummary; messages: Array<{ role: string; content: string }> } | null {
  try {
    const raw = readFileSync(filePath, "utf8");
    const ext = extname(filePath).toLowerCase();
    const messages: Array<{ role: string; content: string }> = [];
    const tools: Record<string, number> = {};
    let title = "";
    let cwd = "";
    let model = "";
    let tokensIn = 0;
    let tokensOut = 0;
    let cacheRead = 0;

    if (ext === ".jsonl") {
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const obj = JSON.parse(trimmed) as Record<string, unknown>;
          const typ = String(obj.type ?? obj.role ?? "").toLowerCase();
          if (!cwd && typeof obj.cwd === "string") cwd = obj.cwd;
          if (!model && typeof obj.model === "string") model = obj.model;

          const usage = obj.usage as Record<string, unknown> | undefined;
          if (usage) {
            if (typeof usage.input_tokens === "number") tokensIn += usage.input_tokens;
            if (typeof usage.output_tokens === "number") tokensOut += usage.output_tokens;
            if (typeof usage.cache_read_input_tokens === "number") {
              cacheRead += usage.cache_read_input_tokens;
            }
          }

          const toolName =
            typeof obj.tool_name === "string"
              ? obj.tool_name
              : typeof obj.name === "string" && typ.includes("tool")
                ? obj.name
                : null;
          if (toolName) tools[toolName] = (tools[toolName] ?? 0) + 1;

          const text = extractMessageText(obj);
          if (text) {
            const role =
              typ.includes("user")
                ? "user"
                : typ.includes("assistant") || typ.includes("planner") || typ.includes("model")
                  ? "assistant"
                  : typ.includes("tool")
                    ? "tool"
                    : "system";
            if (!title && role === "user") {
              title = cleanTitle(text);
            }
            messages.push({ role, content: text });
          }
        } catch {
          // ignore malformed jsonl line
        }
      }
    } else if (ext === ".json") {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (typeof obj.title === "string") title = cleanTitle(obj.title);
      if (typeof obj.cwd === "string") cwd = obj.cwd;
      if (typeof obj.model === "string") model = obj.model;
      const list = Array.isArray(obj.messages)
        ? obj.messages
        : Array.isArray(obj.history)
          ? obj.history
          : [];
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const text = extractMessageText(rec);
        if (!text) continue;
        const role = String(rec.role ?? "assistant");
        if (!title && role === "user") title = cleanTitle(text);
        messages.push({ role, content: text });
      }
    } else {
      // markdown transcript
      const clean = raw.trim();
      if (clean) {
        title = cleanTitle(clean.split("\n")[0] ?? basename(filePath));
        messages.push({ role: "assistant", content: clean });
      }
    }

    const baseId =
      source === "agy"
        ? basename(dirname(dirname(dirname(filePath))))
        : basename(filePath, ext);
    const sessionId = `${source}:${baseId}`;

    return {
      summary: {
        sessionId,
        source,
        title: title || baseId,
        cwd,
        model,
        updatedAt: mtime.toISOString(),
        messageCount: messages.length,
        tokensIn,
        tokensOut,
        cacheRead,
        toolsJson: JSON.stringify(tools),
        sourcePath: filePath,
      },
      messages,
    };
  } catch {
    return null;
  }
}

function extractMessageText(obj: Record<string, unknown>): string {
  const candidates = [obj.content, obj.response, obj.text, obj.message];
  for (const cand of candidates) {
    if (typeof cand === "string" && cand.trim()) {
      return cand.replace(/<\/?USER_REQUEST>/g, "").trim();
    }
    if (Array.isArray(cand)) {
      const joined = cand
        .map((part) => {
          if (typeof part === "string") return part;
          if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
            return (part as { text: string }).text;
          }
          return "";
        })
        .filter(Boolean)
        .join("\n")
        .trim();
      if (joined) return joined;
    }
    if (cand && typeof cand === "object" && typeof (cand as { content?: unknown }).content === "string") {
      return (cand as { content: string }).content.trim();
    }
  }
  return "";
}

function cleanTitle(raw: string): string {
  const single = raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*$/i, "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return single.slice(0, 96);
}

// ── Redacted /save Export (Markdown / JSON / HTML) ──────────────────────────

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportSessionTranscript(opts: ExportSessionOptions): ExportSessionResult {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const ext = opts.format === "md" ? "md" : opts.format === "json" ? "json" : "html";
  const defaultDir = join(AEOLUS_DIR, "exports");
  const outPath = opts.outPath
    ? resolve(opts.cwd, opts.outPath)
    : join(defaultDir, `session-${opts.sessionId.slice(0, 12)}-${stamp}.${ext}`);

  mkdirSync(dirname(outPath), { recursive: true });

  let totalRedactions = 0;
  const redact = (s: string): string => {
    const res = redactSecretsWithCount(s);
    totalRedactions += res.redactedCount;
    return res.text;
  };

  const safeTitle = redact(opts.title || opts.sessionId);
  const safeMessages = opts.messages.map((m) => ({
    id: m.id,
    role: m.role,
    createdAt: m.timestamp,
    text: redact(m.content),
    thought: m.thought ? redact(m.thought) : undefined,
    toolCalls: m.toolCalls?.map((tc) => ({
      title: redact(tc.title),
      kind: tc.kind,
      status: tc.status,
      output: tc.outputText ? redact(tc.outputText) : undefined,
    })),
  }));

  let serialized = "";
  if (opts.format === "json") {
    serialized = `${JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        sessionId: opts.sessionId,
        title: safeTitle,
        cwd: opts.cwd,
        model: opts.model,
        mode: opts.mode,
        usage: opts.usage ?? null,
        redactionsApplied: totalRedactions,
        messages: safeMessages,
      },
      null,
      2,
    )}\n`;
  } else if (opts.format === "md") {
    const lines = [
      `# ${safeTitle}`,
      "",
      `- **Session:** \`${opts.sessionId}\``,
      `- **Workspace:** \`${opts.cwd}\``,
      `- **Model / Mode:** ${opts.model} · ${opts.mode}`,
      `- **Exported:** ${new Date().toISOString()}`,
    ];
    if (opts.usage) {
      lines.push(
        `- **Tokens:** in=${opts.usage.inputTokens} · out=${opts.usage.outputTokens} · cache=${opts.usage.cachedReadTokens}`,
      );
    }
    lines.push("", "---", "");
    for (const m of safeMessages) {
      const label = m.role === "user" ? "User" : m.role === "assistant" ? "Antigravity" : "System";
      lines.push(`## ${label} (${new Date(m.createdAt).toLocaleTimeString()})`, "", m.text, "");
      if (m.toolCalls && m.toolCalls.length > 0) {
        lines.push("<details><summary>Tool Calls</summary>", "");
        for (const tc of m.toolCalls) {
          lines.push(`- **${tc.title}** [${tc.status}]`);
        }
        lines.push("", "</details>", "");
      }
    }
    serialized = `${lines.join("\n")}\n`;
  } else {
    const bodyCards = safeMessages
      .map((m) => {
        const cls = m.role === "user" ? "msg-user" : m.role === "assistant" ? "msg-asst" : "msg-sys";
        const toolsHtml =
          m.toolCalls && m.toolCalls.length > 0
            ? `<div class="tools">${m.toolCalls
                .map((tc) => `<span class="tool-pill">${escapeHtml(tc.title)} · ${escapeHtml(tc.status)}</span>`)
                .join("")}</div>`
            : "";
        return `<section class="msg ${cls}"><header><strong>${escapeHtml(m.role.toUpperCase())}</strong><span>${escapeHtml(new Date(m.createdAt).toLocaleTimeString())}</span></header><pre>${escapeHtml(m.text)}</pre>${toolsHtml}</section>`;
      })
      .join("\n");

    serialized = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(safeTitle)} — aeolus export</title>
<style>
  body { background:#0d1017; color:#e6edf3; font:14px/1.55 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif; margin:0; padding:24px; }
  main { max-width:900px; margin:0 auto; }
  h1 { color:#7ee787; margin:0 0 8px; font-size:20px; }
  .meta { color:#8b949e; font-size:12px; margin-bottom:20px; border-bottom:1px solid #21262d; padding-bottom:12px; }
  .msg { border:1px solid #21262d; border-radius:8px; padding:12px 14px; margin-bottom:14px; background:#161b22; }
  .msg-user { border-left:3px solid #58a6ff; }
  .msg-asst { border-left:3px solid #7ee787; }
  .msg header { display:flex; justify-content:space-between; font-size:11px; color:#8b949e; margin-bottom:8px; }
  pre { white-space:pre-wrap; word-break:break-word; margin:0; font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; }
  .tools { margin-top:8px; display:flex; flex-wrap:wrap; gap:6px; }
  .tool-pill { font-size:11px; background:#0d1017; border:1px solid #30363d; border-radius:4px; padding:2px 6px; color:#d2a8ff; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(safeTitle)}</h1>
  <div class="meta">Session <code>${escapeHtml(opts.sessionId)}</code> · ${escapeHtml(opts.model)} · ${escapeHtml(opts.mode)} · Redacted ${totalRedactions} secret(s)</div>
  ${bodyCards}
</main>
</body>
</html>
`;
  }

  writeFileSync(outPath, serialized, "utf8");
  return {
    path: outPath,
    format: opts.format,
    bytes: Buffer.byteLength(serialized, "utf8"),
    redactions: totalRedactions,
    messageCount: safeMessages.length,
  };
}
