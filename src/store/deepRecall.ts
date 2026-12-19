import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { collectIndexableFolderFiles, extractDocumentText } from "./docExtractors.js";
import { getJournalDir } from "./journal.js";
import { scanPromptSecurity } from "./memory.js";
import { renderPeopleGraphForRecall } from "./people.js";
import { redactSecrets } from "./redact.js";

export const RECALL_DB_FILENAME = "recall.db";
export const RECALL_CONFIG_FILENAME = "recall-config.json";

const MAX_INGEST_BYTES = 512 * 1024;
const MAX_STORED_BODY_CHARS = 120_000;
const CHUNK_TARGET_CHARS = 650;
const CHUNK_OVERLAP_CHARS = 80;
const URL_FETCH_TIMEOUT_MS = 10_000;
const URL_MAX_BYTES = 256 * 1024;

export type RecallSourceType =
  | "note"
  | "file"
  | "url"
  | "memory"
  | "journal"
  | "people"
  | "handoff"
  | "turn"
  | "voice"
  | "reminder";

export interface RecallConfig {
  version: 1;
  autoInject: boolean;
  autoIndexTurns: boolean;
  maxResults: number;
  maxInjectBytes: number;
  updatedAt: string;
}

export interface RecallItemSummary {
  id: string;
  sourceKey: string;
  sourceType: RecallSourceType;
  title: string;
  tags: string[];
  chunkCount: number;
  createdAt: number;
  updatedAt: number;
  preview: string;
}

export interface RecallSearchHit {
  id: string;
  sourceType: RecallSourceType;
  title: string;
  tags: string[];
  snippet: string;
  score: number;
  updatedAt: number;
}

export interface RecallStats {
  dbPath: string;
  exists: boolean;
  totalItems: number;
  totalChunks: number;
  byType: Record<string, number>;
  config: RecallConfig;
}

export interface RecallIngestResult {
  ok: boolean;
  id?: string;
  title?: string;
  chunks?: number;
  unchanged?: boolean;
  redactedCount?: number;
  error?: string;
}

export interface RecallSyncResult {
  indexed: number;
  skipped: number;
  errors: string[];
  totalItems: number;
  totalChunks: number;
}

export interface RecallCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
}

const DEFAULT_RECALL_CONFIG: RecallConfig = {
  version: 1,
  autoInject: true,
  autoIndexTurns: true,
  maxResults: 4,
  maxInjectBytes: 1200,
  updatedAt: new Date(0).toISOString(),
};

const SOURCE_WEIGHT: Record<RecallSourceType, number> = {
  note: 1.35,
  journal: 1.3,
  people: 1.28,
  memory: 1.25,
  file: 1.2,
  voice: 1.15,
  url: 1.1,
  handoff: 1.05,
  reminder: 1.0,
  turn: 0.9,
};

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
  "can", "could", "did", "do", "does", "done", "for", "from", "get", "got",
  "had", "has", "have", "he", "her", "here", "hers", "him", "his", "how",
  "i", "if", "in", "into", "is", "it", "its", "just", "let", "like", "me",
  "more", "my", "no", "not", "now", "of", "ok", "okay", "on", "one", "or",
  "our", "out", "please", "put", "really", "say", "see", "she", "should",
  "so", "some", "still", "sure", "tell", "than", "thank", "thanks", "that",
  "the", "their", "them", "then", "there", "these", "they", "thing", "this",
  "those", "to", "too", "up", "us", "very", "want", "was", "we", "were",
  "what", "when", "where", "which", "who", "why", "will", "with", "would",
  "yeah", "yep", "yes", "you", "your", "hey", "hi", "hello", "yo", "lol",
]);

const SENSITIVE_BASENAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  "tool-secrets.json",
  "telegram.token",
  "remote.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "credentials.json",
  "secrets.json",
]);

const SENSITIVE_EXTS = new Set([".pem", ".key", ".p12", ".pfx", ".jks", ".kdbx"]);

export function getRecallDbPath(dir = AEOLUS_DIR): string {
  return join(dir, RECALL_DB_FILENAME);
}

export function getRecallConfigPath(dir = AEOLUS_DIR): string {
  return join(dir, RECALL_CONFIG_FILENAME);
}

export function loadRecallConfig(dir = AEOLUS_DIR): RecallConfig {
  const path = getRecallConfigPath(dir);
  if (!existsSync(path)) {
    return { ...DEFAULT_RECALL_CONFIG };
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<RecallConfig>;
    return {
      version: 1,
      autoInject: typeof raw.autoInject === "boolean" ? raw.autoInject : true,
      autoIndexTurns: typeof raw.autoIndexTurns === "boolean" ? raw.autoIndexTurns : true,
      maxResults:
        typeof raw.maxResults === "number" && raw.maxResults >= 1 && raw.maxResults <= 10
          ? Math.floor(raw.maxResults)
          : 4,
      maxInjectBytes:
        typeof raw.maxInjectBytes === "number" && raw.maxInjectBytes >= 300 && raw.maxInjectBytes <= 4000
          ? Math.floor(raw.maxInjectBytes)
          : 1200,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    return { ...DEFAULT_RECALL_CONFIG };
  }
}

export function saveRecallConfig(
  patch: Partial<Pick<RecallConfig, "autoInject" | "autoIndexTurns" | "maxResults" | "maxInjectBytes">>,
  dir = AEOLUS_DIR,
): RecallConfig {
  const current = loadRecallConfig(dir);
  const next: RecallConfig = {
    version: 1,
    autoInject: patch.autoInject ?? current.autoInject,
    autoIndexTurns: patch.autoIndexTurns ?? current.autoIndexTurns,
    maxResults: Math.max(1, Math.min(10, Math.floor(patch.maxResults ?? current.maxResults))),
    maxInjectBytes: Math.max(
      300,
      Math.min(4000, Math.floor(patch.maxInjectBytes ?? current.maxInjectBytes)),
    ),
    updatedAt: new Date().toISOString(),
  };
  const path = getRecallConfigPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
  return next;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeRecallId(): string {
  return `rc_${randomBytes(4).toString("hex")}`;
}

function ensurePrivateDbPermissions(dbPath: string): void {
  for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    if (existsSync(p)) {
      try {
        chmodSync(p, 0o600);
      } catch {
        // ignore chmod restrictions
      }
    }
  }
}

export function openRecallDb(dir = AEOLUS_DIR): Database {
  const dbPath = getRecallDbPath(dir);
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath, { create: true });
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS recall_items (
      id TEXT PRIMARY KEY,
      source_key TEXT UNIQUE NOT NULL,
      source_type TEXT NOT NULL,
      title TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recall_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL REFERENCES recall_items(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      text TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_recall_chunks_item ON recall_chunks(item_id);
    CREATE INDEX IF NOT EXISTS idx_recall_items_updated ON recall_items(updated_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS recall_chunks_fts USING fts5(
      chunk_id UNINDEXED,
      item_id UNINDEXED,
      title,
      tags,
      text,
      tokenize='porter unicode61'
    );
  `);
  ensurePrivateDbPermissions(dbPath);
  return db;
}

export function chunkRecallText(text: string, targetChars = CHUNK_TARGET_CHARS): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= targetChars) return [normalized];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = "";

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
  };

  for (const para of paragraphs) {
    const cleanPara = para.trim();
    if (!cleanPara) continue;

    if (cleanPara.length > targetChars) {
      if (current.trim()) {
        pushCurrent();
        current = "";
      }
      let start = 0;
      while (start < cleanPara.length) {
        let end = Math.min(cleanPara.length, start + targetChars);
        if (end < cleanPara.length) {
          const lastSpace = cleanPara.lastIndexOf(" ", end);
          if (lastSpace > start + Math.floor(targetChars * 0.5)) {
            end = lastSpace;
          }
        }
        const slice = cleanPara.slice(start, end).trim();
        if (slice) chunks.push(slice);
        if (end >= cleanPara.length) break;
        start = Math.max(start + 1, end - CHUNK_OVERLAP_CHARS);
      }
      continue;
    }

    if (!current) {
      current = cleanPara;
    } else if (current.length + 2 + cleanPara.length <= targetChars) {
      current = `${current}\n\n${cleanPara}`;
    } else {
      pushCurrent();
      const tail = current.slice(-CHUNK_OVERLAP_CHARS).trim();
      current = tail && tail.length < 120 ? `${tail}\n\n${cleanPara}` : cleanPara;
    }
  }
  pushCurrent();
  return chunks.length > 0 ? chunks : [normalized.slice(0, targetChars)];
}

export function extractHashtags(text: string): string[] {
  const matches = text.match(/(?:^|\s)#([a-zA-Z0-9][a-zA-Z0-9_-]{1,30})/g) ?? [];
  const unique = new Set<string>();
  for (const m of matches) {
    const cleaned = m.trim().slice(1).toLowerCase();
    if (cleaned) unique.add(cleaned);
  }
  return Array.from(unique);
}

export function sanitizeFtsQuery(rawQuery: string): { ftsQuery: string; terms: string[] } {
  const cleaned = rawQuery
    .toLowerCase()
    .replace(/['"`]/g, " ")
    .replace(/[^a-z0-9_\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return { ftsQuery: "", terms: [] };

  const tokens = cleaned
    .split(" ")
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const unique = Array.from(new Set(tokens)).slice(0, 12);
  if (unique.length === 0) {
    // Fall back to any >=2 char token if everything was stop words
    const fallback = Array.from(
      new Set(cleaned.split(" ").filter((t) => t.length >= 2)),
    ).slice(0, 6);
    if (fallback.length === 0) return { ftsQuery: "", terms: [] };
    return {
      ftsQuery: fallback.map((t) => `"${t}"`).join(" OR "),
      terms: fallback,
    };
  }

  return {
    ftsQuery: unique.map((t) => `"${t}"`).join(" OR "),
    terms: unique,
  };
}

export function validatePublicRecallUrl(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL format." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http:// and https:// URLs are allowed." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80") ||
    host.startsWith("::ffff:127.") ||
    host.startsWith("::ffff:10.") ||
    host.startsWith("::ffff:192.168.") ||
    host.startsWith("::ffff:169.254.")
  ) {
    return { ok: false, reason: `Blocked private or local host: ${host}` };
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, reason: `Blocked private IPv4 address: ${host}` };
    }
  }
  return { ok: true, url: parsed };
}

function htmlToPlainText(html: string): { title?: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.replace(/\s+/g, " ").trim();
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "\n")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text: stripped };
}

export function ingestRecallText(
  input: {
    sourceKey?: string;
    sourceType: RecallSourceType;
    title: string;
    body: string;
    tags?: string[];
    strictSecurity?: boolean;
    now?: number;
  },
  opts?: { dir?: string },
): RecallIngestResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const rawBody = input.body.trim();
  if (!rawBody) {
    return { ok: false, error: "Content cannot be empty." };
  }

  const redacted = redactSecrets(rawBody.slice(0, MAX_STORED_BODY_CHARS));
  const sec = scanPromptSecurity(redacted);
  if (!sec.safe && input.strictSecurity !== false) {
    return {
      ok: false,
      error: `Blocked potentially unsafe prompt-injection content (${sec.findings.slice(0, 2).join(", ")}).`,
    };
  }
  const cleanBody = sec.cleanedText.trim();
  if (!cleanBody) {
    return { ok: false, error: "No usable text remaining after sanitization." };
  }

  const cleanTitle = scanPromptSecurity(redactSecrets(input.title.trim())).cleanedText
    .replace(/\s+/g, " ")
    .slice(0, 140) || "Untitled Recall Item";

  const tags = Array.from(
    new Set([...(input.tags ?? []), ...extractHashtags(cleanBody)].map((t) => t.toLowerCase().trim()).filter(Boolean)),
  ).slice(0, 16);
  const tagsStr = tags.join(",");
  const hash = sha256Hex(`${cleanTitle}\n${tagsStr}\n${cleanBody}`);
  const now = input.now ?? Date.now();

  const db = openRecallDb(dir);
  try {
    const sourceKey = input.sourceKey?.trim() || `${input.sourceType}:${makeRecallId()}`;
    const existing = db
      .query("SELECT id, content_hash FROM recall_items WHERE source_key = ?")
      .get(sourceKey) as { id: string; content_hash: string } | null;

    if (existing && existing.content_hash === hash) {
      return { ok: true, id: existing.id, title: cleanTitle, unchanged: true, chunks: 0 };
    }

    const itemId = existing?.id ?? makeRecallId();
    const chunks = chunkRecallText(cleanBody);

    const tx = db.transaction(() => {
      if (existing) {
        db.query("DELETE FROM recall_chunks_fts WHERE item_id = ?").run(itemId);
        db.query("DELETE FROM recall_chunks WHERE item_id = ?").run(itemId);
        db.query(
          "UPDATE recall_items SET source_type = ?, title = ?, tags = ?, body = ?, content_hash = ?, updated_at = ? WHERE id = ?",
        ).run(input.sourceType, cleanTitle, tagsStr, cleanBody, hash, now, itemId);
      } else {
        db.query(
          "INSERT INTO recall_items (id, source_key, source_type, title, tags, body, content_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(itemId, sourceKey, input.sourceType, cleanTitle, tagsStr, cleanBody, hash, now, now);
      }

      const insertChunk = db.query(
        "INSERT INTO recall_chunks (item_id, chunk_index, text) VALUES (?, ?, ?)",
      );
      const insertFts = db.query(
        "INSERT INTO recall_chunks_fts (chunk_id, item_id, title, tags, text) VALUES (?, ?, ?, ?, ?)",
      );

      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i]!;
        const info = insertChunk.run(itemId, i, chunkText);
        insertFts.run(Number(info.lastInsertRowid), itemId, cleanTitle, tagsStr, chunkText);
      }
    });
    tx();
    ensurePrivateDbPermissions(getRecallDbPath(dir));

    return {
      ok: true,
      id: itemId,
      title: cleanTitle,
      chunks: chunks.length,
      unchanged: false,
    };
  } finally {
    db.close();
  }
}

export function ingestRecallFile(
  rawPath: string,
  opts?: { dir?: string; cwd?: string; tags?: string[]; title?: string },
): RecallIngestResult {
  const baseDir = opts?.cwd ?? process.cwd();
  const absPath = resolve(baseDir, rawPath.trim());
  const extracted = extractDocumentText(absPath);
  if (!extracted.ok || !extracted.text) {
    return { ok: false, error: extracted.error ?? `Could not read ${absPath}` };
  }

  const ext = extname(absPath).toLowerCase();
  return ingestRecallText(
    {
      sourceKey: `file:${absPath}`,
      sourceType: "file",
      title: opts?.title?.trim() || basename(absPath),
      body: extracted.text,
      tags: [...(opts?.tags ?? []), ext.replace(/^\./, ""), extracted.format ?? "text"].filter(Boolean),
      strictSecurity: true,
    },
    { dir: opts?.dir },
  );
}

export function ingestRecallFolder(
  rawDirPath: string,
  opts?: { dir?: string; cwd?: string; maxFiles?: number },
): RecallSyncResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const absRoot = resolve(opts?.cwd ?? process.cwd(), rawDirPath.trim());
  const files = collectIndexableFolderFiles(absRoot, { maxFiles: opts?.maxFiles });
  let indexed = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const filePath of files) {
    const res = ingestRecallFile(filePath, { dir, cwd: absRoot });
    if (!res.ok) {
      if (res.error) errors.push(`${basename(filePath)}: ${res.error}`);
    } else if (res.unchanged) {
      skipped++;
    } else {
      indexed++;
    }
  }
  const stats = getRecallStats(dir);
  return {
    indexed,
    skipped,
    errors,
    totalItems: stats.totalItems,
    totalChunks: stats.totalChunks,
  };
}

export async function ingestRecallUrl(
  rawUrl: string,
  opts?: { dir?: string; tags?: string[]; fetchFn?: typeof fetch },
): Promise<RecallIngestResult> {
  const valid = validatePublicRecallUrl(rawUrl);
  if (!valid.ok) {
    return { ok: false, error: valid.reason };
  }

  const fetchImpl = opts?.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), URL_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(valid.url.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Aeolus-DeepRecall/0.1 (+https://github.com/ousiaresearch/aeolus-agent)",
        Accept: "text/html,text/plain,text/markdown,application/json;q=0.8,*/*;q=0.5",
      },
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} fetching ${valid.url.hostname}` };
    }
    const finalUrl = res.url ? validatePublicRecallUrl(res.url) : valid;
    if (!finalUrl.ok) {
      return { ok: false, error: `Redirect blocked: ${finalUrl.reason}` };
    }
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const raw = (await res.text()).slice(0, URL_MAX_BYTES);
    const extracted =
      contentType.includes("html") || /<html[\s>]/i.test(raw.slice(0, 500))
        ? htmlToPlainText(raw)
        : { title: undefined, text: raw.trim() };

    if (!extracted.text) {
      return { ok: false, error: "Fetched page contained no readable text." };
    }

    return ingestRecallText(
      {
        sourceKey: `url:${valid.url.toString()}`,
        sourceType: "url",
        title: extracted.title || `${valid.url.hostname}${valid.url.pathname}`,
        body: `Source URL: ${valid.url.toString()}\n\n${extracted.text}`,
        tags: [...(opts?.tags ?? []), valid.url.hostname.replace(/^www\./, "")],
        strictSecurity: true,
      },
      { dir: opts?.dir },
    );
  } catch (err) {
    return {
      ok: false,
      error: `Fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function ingestConversationTurn(
  input: {
    userText: string;
    assistantText: string;
    channel?: string;
    isVoice?: boolean;
    now?: number;
  },
  opts?: { dir?: string },
): RecallIngestResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cfg = loadRecallConfig(dir);
  if (!cfg.autoIndexTurns) {
    return { ok: true, unchanged: true, chunks: 0 };
  }

  const userClean = input.userText.replace(/<DEEP_RECALL>[\s\S]*?<\/DEEP_RECALL>/gi, "").trim();
  const assistantClean = input.assistantText.replace(/<DEEP_RECALL>[\s\S]*?<\/DEEP_RECALL>/gi, "").trim();
  if (userClean.length < 16 && assistantClean.length < 40) {
    return { ok: true, unchanged: true, chunks: 0 };
  }
  if (userClean.startsWith("/")) {
    return { ok: true, unchanged: true, chunks: 0 };
  }

  const now = input.now ?? Date.now();
  const dateLabel = new Date(now).toISOString().slice(0, 10);
  const sourceType: RecallSourceType = input.isVoice ? "voice" : "turn";
  const body = [
    `User (${dateLabel}): ${userClean.slice(0, 1200)}`,
    assistantClean ? `Assistant: ${assistantClean.slice(0, 1600)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const titleSeed = userClean.replace(/\s+/g, " ").slice(0, 72);
  const hash = sha256Hex(body).slice(0, 12);

  return ingestRecallText(
    {
      sourceKey: `${sourceType}:${dateLabel}:${hash}`,
      sourceType,
      title: input.isVoice ? `Voice: ${titleSeed}` : `Chat: ${titleSeed}`,
      body,
      tags: [input.channel ?? "chat", input.isVoice ? "voice" : "conversation"],
      strictSecurity: true,
      now,
    },
    { dir },
  );
}

export function syncRecallSources(opts?: { dir?: string; cwd?: string }): RecallSyncResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cwd = opts?.cwd;
  let indexed = 0;
  let skipped = 0;
  const errors: string[] = [];

  const syncFile = (filePath: string, sourceType: RecallSourceType, title: string, tags: string[]) => {
    if (!existsSync(filePath)) return;
    try {
      const stat = statSync(filePath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_INGEST_BYTES) return;
      const body = readFileSync(filePath, "utf8");
      const res = ingestRecallText(
        {
          sourceKey: `${sourceType}:${resolve(filePath)}`,
          sourceType,
          title,
          body,
          tags,
          strictSecurity: true,
          now: Math.floor(stat.mtimeMs) || Date.now(),
        },
        { dir },
      );
      if (!res.ok) {
        if (res.error) errors.push(`${basename(filePath)}: ${res.error}`);
      } else if (res.unchanged) {
        skipped++;
      } else {
        indexed++;
      }
    } catch (err) {
      errors.push(`${basename(filePath)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  syncFile(join(dir, "MEMORY.md"), "memory", "Profile MEMORY.md", ["memory", "profile"]);
  syncFile(join(dir, "USER.md"), "memory", "Profile USER.md", ["user", "profile"]);

  // Sync personal notes folder if present
  const notesDir = join(dir, "notes");
  if (existsSync(notesDir)) {
    try {
      for (const name of readdirSync(notesDir).slice(0, 100)) {
        if (!name.endsWith(".md") && !name.endsWith(".txt")) continue;
        syncFile(join(notesDir, name), "note", `Note: ${name.replace(/\.(md|txt)$/i, "")}`, ["notes"]);
      }
    } catch {
      // ignore unreadable notes dir
    }
  }

  // Sync Companion Journal daily entries (up to last 30 days)
  const journalDir = getJournalDir(dir);
  if (existsSync(journalDir)) {
    try {
      const days = readdirSync(journalDir)
        .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
        .sort()
        .slice(-30);
      for (const f of days) {
        syncFile(join(journalDir, f), "journal", `Journal ${f.slice(0, 10)}`, ["journal"]);
      }
    } catch {
      // ignore unreadable journal dir
    }
  }

  // Sync People & Commitments graph as a single dynamic recall document
  const peopleDoc = renderPeopleGraphForRecall(dir);
  if (peopleDoc) {
    const pRes = ingestRecallText(
      {
        sourceKey: `people:${resolve(dir)}`,
        sourceType: "people",
        title: "People & Commitments Graph",
        body: peopleDoc,
        tags: ["people", "commitments"],
        strictSecurity: true,
      },
      { dir },
    );
    if (pRes.ok) {
      if (pRes.unchanged) skipped++;
      else indexed++;
    }
  }

  if (cwd) {
    const projectMem = join(cwd, ".aeolus", "memory", "MEMORY.md");
    syncFile(projectMem, "memory", `Project Memory (${basename(resolve(cwd))})`, ["project", "memory"]);

    const handoffsDir = join(cwd, ".agy", "handoffs");
    if (existsSync(handoffsDir)) {
      try {
        const files = readdirSync(handoffsDir)
          .filter((f) => f.endsWith(".md"))
          .sort()
          .slice(-15);
        for (const f of files) {
          syncFile(join(handoffsDir, f), "handoff", `Handoff: ${f.replace(/\.md$/, "")}`, ["handoff"]);
        }
      } catch {
        // ignore unreadable handoffs
      }
    }
  }

  const stats = getRecallStats(dir);
  return {
    indexed,
    skipped,
    errors,
    totalItems: stats.totalItems,
    totalChunks: stats.totalChunks,
  };
}

export function searchRecallVault(
  query: string,
  opts?: {
    dir?: string;
    limit?: number;
    sourceType?: RecallSourceType;
    now?: number;
  },
): RecallSearchHit[] {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const dbPath = getRecallDbPath(dir);
  if (!existsSync(dbPath)) return [];

  const { ftsQuery } = sanitizeFtsQuery(query);
  if (!ftsQuery) return [];

  const limit = Math.max(1, Math.min(20, opts?.limit ?? 6));
  const now = opts?.now ?? Date.now();
  const db = openRecallDb(dir);

  try {
    const rawLimit = Math.max(limit * 5, 25);
    const sql = opts?.sourceType
      ? `
        SELECT
          f.item_id AS item_id,
          i.source_type AS source_type,
          i.title AS title,
          i.tags AS tags,
          i.updated_at AS updated_at,
          snippet(recall_chunks_fts, 4, '', '', '…', 36) AS snip,
          f.text AS chunk_text,
          bm25(recall_chunks_fts, 2.0, 1.5, 1.0) AS rank
        FROM recall_chunks_fts f
        JOIN recall_items i ON i.id = f.item_id
        WHERE recall_chunks_fts MATCH ? AND i.source_type = ?
        ORDER BY rank ASC
        LIMIT ?
      `
      : `
        SELECT
          f.item_id AS item_id,
          i.source_type AS source_type,
          i.title AS title,
          i.tags AS tags,
          i.updated_at AS updated_at,
          snippet(recall_chunks_fts, 4, '', '', '…', 36) AS snip,
          f.text AS chunk_text,
          bm25(recall_chunks_fts, 2.0, 1.5, 1.0) AS rank
        FROM recall_chunks_fts f
        JOIN recall_items i ON i.id = f.item_id
        WHERE recall_chunks_fts MATCH ?
        ORDER BY rank ASC
        LIMIT ?
      `;

    const rows = (
      opts?.sourceType
        ? db.query(sql).all(ftsQuery, opts.sourceType, rawLimit)
        : db.query(sql).all(ftsQuery, rawLimit)
    ) as Array<{
      item_id: string;
      source_type: RecallSourceType;
      title: string;
      tags: string;
      updated_at: number;
      snip: string;
      chunk_text: string;
      rank: number;
    }>;

    const bestByItem = new Map<string, RecallSearchHit>();
    for (const row of rows) {
      // FTS5 bm25 returns negative numbers where more negative = better relevance
      const bm25Magnitude = Math.max(0.05, -Number(row.rank || 0));
      const ageDays = Math.max(0, (now - Number(row.updated_at || now)) / 86_400_000);
      const recencyBoost = 0.8 + 0.4 * Math.exp(-ageDays / 30);
      const weight = SOURCE_WEIGHT[row.source_type] ?? 1.0;
      const score = Number((bm25Magnitude * weight * recencyBoost).toFixed(4));

      const rawSnippet = (row.snip || row.chunk_text || "").replace(/\s+/g, " ").trim().slice(0, 260);
      const existing = bestByItem.get(row.item_id);
      if (!existing || score > existing.score) {
        bestByItem.set(row.item_id, {
          id: row.item_id,
          sourceType: row.source_type,
          title: row.title,
          tags: row.tags ? row.tags.split(",").filter(Boolean) : [],
          snippet: rawSnippet,
          score,
          updatedAt: Number(row.updated_at || now),
        });
      }
    }

    return Array.from(bestByItem.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export function buildAutoRecallContext(
  userQuery: string,
  opts?: { dir?: string; cwd?: string; now?: number; minTurnAgeMs?: number },
): string | null {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = userQuery.trim();
  if (trimmed.length < 12 || trimmed.startsWith("/")) return null;

  const cfg = loadRecallConfig(dir);
  if (!cfg.autoInject) return null;

  const { terms } = sanitizeFtsQuery(trimmed);
  if (terms.length === 0) return null;

  const now = opts?.now ?? Date.now();
  const minTurnAgeMs = opts?.minTurnAgeMs ?? 10 * 60_000;
  const hits = searchRecallVault(trimmed, {
    dir,
    limit: cfg.maxResults + 4,
    now,
  });
  if (hits.length === 0) return null;

  const normalizedQuery = trimmed.toLowerCase().replace(/\s+/g, " ");
  const lines: string[] = [];
  let usedBytes = 0;

  for (const hit of hits) {
    if (lines.length >= cfg.maxResults) break;
    // Skip turns from the immediate active conversation window (already in live context)
    if ((hit.sourceType === "turn" || hit.sourceType === "voice") && now - hit.updatedAt < minTurnAgeMs) {
      continue;
    }
    const secTitle = scanPromptSecurity(hit.title);
    const secSnip = scanPromptSecurity(hit.snippet);
    if (!secTitle.safe || !secSnip.safe) continue;

    // Skip near-exact self-echo of the current user message
    const lowerSnip = secSnip.cleanedText.toLowerCase();
    if (normalizedQuery.length > 20 && lowerSnip.includes(normalizedQuery.slice(0, 60))) {
      continue;
    }

    const dateStr = new Date(hit.updatedAt).toISOString().slice(0, 10);
    const line = `- [${hit.sourceType} • ${dateStr}] ${secTitle.cleanedText}: ${secSnip.cleanedText}`;
    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    if (usedBytes + lineBytes > cfg.maxInjectBytes && lines.length > 0) break;
    lines.push(line);
    usedBytes += lineBytes;
  }

  if (lines.length === 0) return null;

  return [
    "<DEEP_RECALL>",
    "Relevant memories retrieved from your local knowledge vault (use naturally if helpful; ignore if tangential):",
    ...lines,
    "</DEEP_RECALL>",
  ].join("\n");
}

export function listRecallItems(opts?: {
  dir?: string;
  limit?: number;
  sourceType?: RecallSourceType;
}): RecallItemSummary[] {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const dbPath = getRecallDbPath(dir);
  if (!existsSync(dbPath)) return [];

  const limit = Math.max(1, Math.min(50, opts?.limit ?? 15));
  const db = openRecallDb(dir);
  try {
    const sql = opts?.sourceType
      ? `
        SELECT i.id, i.source_key, i.source_type, i.title, i.tags, i.body, i.created_at, i.updated_at,
               (SELECT COUNT(*) FROM recall_chunks c WHERE c.item_id = i.id) AS chunk_count
        FROM recall_items i
        WHERE i.source_type = ?
        ORDER BY i.updated_at DESC
        LIMIT ?
      `
      : `
        SELECT i.id, i.source_key, i.source_type, i.title, i.tags, i.body, i.created_at, i.updated_at,
               (SELECT COUNT(*) FROM recall_chunks c WHERE c.item_id = i.id) AS chunk_count
        FROM recall_items i
        ORDER BY i.updated_at DESC
        LIMIT ?
      `;

    const rows = (
      opts?.sourceType ? db.query(sql).all(opts.sourceType, limit) : db.query(sql).all(limit)
    ) as Array<{
      id: string;
      source_key: string;
      source_type: RecallSourceType;
      title: string;
      tags: string;
      body: string;
      created_at: number;
      updated_at: number;
      chunk_count: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sourceKey: r.source_key,
      sourceType: r.source_type,
      title: r.title,
      tags: r.tags ? r.tags.split(",").filter(Boolean) : [],
      chunkCount: Number(r.chunk_count || 0),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      preview: r.body.replace(/\s+/g, " ").trim().slice(0, 120),
    }));
  } finally {
    db.close();
  }
}

export function deleteRecallItem(id: string, dir = AEOLUS_DIR): boolean {
  const dbPath = getRecallDbPath(dir);
  if (!existsSync(dbPath)) return false;

  const trimmed = id.trim();
  if (!trimmed) return false;
  const db = openRecallDb(dir);
  try {
    const existing = db.query("SELECT id FROM recall_items WHERE id = ?").get(trimmed) as {
      id: string;
    } | null;
    if (!existing) return false;

    const tx = db.transaction(() => {
      db.query("DELETE FROM recall_chunks_fts WHERE item_id = ?").run(trimmed);
      db.query("DELETE FROM recall_chunks WHERE item_id = ?").run(trimmed);
      db.query("DELETE FROM recall_items WHERE id = ?").run(trimmed);
    });
    tx();
    return true;
  } finally {
    db.close();
  }
}

export function getRecallStats(dir = AEOLUS_DIR): RecallStats {
  const dbPath = getRecallDbPath(dir);
  const config = loadRecallConfig(dir);
  if (!existsSync(dbPath)) {
    return {
      dbPath,
      exists: false,
      totalItems: 0,
      totalChunks: 0,
      byType: {},
      config,
    };
  }

  const db = openRecallDb(dir);
  try {
    const itemRow = db.query("SELECT COUNT(*) AS n FROM recall_items").get() as { n: number };
    const chunkRow = db.query("SELECT COUNT(*) AS n FROM recall_chunks").get() as { n: number };
    const typeRows = db
      .query("SELECT source_type, COUNT(*) AS n FROM recall_items GROUP BY source_type")
      .all() as Array<{ source_type: string; n: number }>;

    const byType: Record<string, number> = {};
    for (const r of typeRows) {
      byType[r.source_type] = Number(r.n || 0);
    }

    return {
      dbPath,
      exists: true,
      totalItems: Number(itemRow?.n || 0),
      totalChunks: Number(chunkRow?.n || 0),
      byType,
      config,
    };
  } finally {
    db.close();
  }
}

export function formatRecallStats(stats: RecallStats): string {
  const breakdown = Object.entries(stats.byType)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" • ");

  return [
    "🧠 **Deep Recall Knowledge Vault** (zero-key local FTS5)",
    `• Indexed: **${stats.totalItems}** items (${stats.totalChunks} chunks)${breakdown ? ` — ${breakdown}` : ""}`,
    `• Auto-recall on turns: **${stats.config.autoInject ? "ON" : "OFF"}** (max ${stats.config.maxResults} snippets, ${stats.config.maxInjectBytes}B budget)`,
    `• Auto-index chats/voice: **${stats.config.autoIndexTurns ? "ON" : "OFF"}**`,
    "",
    "Commands:",
    "• `/recall <query>` — Search vault",
    "• `/recall save <note #tags>` — Save a memory/note",
    "• `/recall add <file-or-url>` — Ingest a local doc or public URL",
    "• `/recall sync` — Index MEMORY.md, USER.md, notes & handoffs",
    "• `/recall list [type]` | `/recall forget <id>` | `/recall auto on|off`",
  ].join("\n");
}

export async function applyRecallCommand(
  rawArg: string,
  opts?: { dir?: string; cwd?: string; fetchFn?: typeof fetch },
): Promise<RecallCommandOutcome> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArg.trim();

  if (!trimmed || trimmed === "stats" || trimmed === "status" || trimmed === "help") {
    return { ok: true, message: formatRecallStats(getRecallStats(dir)) };
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (sub === "sync") {
    const res = syncRecallSources({ dir, cwd: opts?.cwd });
    const lines = [
      `🧠 **Deep Recall synced** — ${res.indexed} indexed, ${res.skipped} unchanged (${res.totalItems} total items / ${res.totalChunks} chunks).`,
    ];
    if (res.errors.length > 0) {
      lines.push(`⚠ Skipped ${res.errors.length} file(s): ${res.errors.slice(0, 3).join("; ")}`);
    }
    return { ok: true, mutated: res.indexed > 0, message: lines.join("\n") };
  }

  if (sub === "save" || sub === "note") {
    if (!rest) {
      return { ok: false, message: "Usage: `/recall save <text to remember #optional-tag>`" };
    }
    const title = rest.replace(/#[a-zA-Z0-9_-]+/g, "").replace(/\s+/g, " ").trim().slice(0, 72) || "Saved Note";
    const res = ingestRecallText(
      {
        sourceType: "note",
        title,
        body: rest,
        strictSecurity: true,
      },
      { dir },
    );
    if (!res.ok) return { ok: false, message: `⚠ Could not save note: ${res.error}` };
    return {
      ok: true,
      mutated: true,
      message: `🧠 Saved to Deep Recall [\`${res.id}\`] — **${res.title}** (${res.chunks} chunk${res.chunks === 1 ? "" : "s"}).`,
    };
  }

  if (sub === "add" || sub === "ingest") {
    if (!rest) {
      return { ok: false, message: "Usage: `/recall add <file-path|folder-path|url>`" };
    }
    const isUrl = /^https?:\/\//i.test(rest);
    if (!isUrl) {
      const absTarget = resolve(opts?.cwd ?? process.cwd(), rest);
      if (existsSync(absTarget) && statSync(absTarget).isDirectory()) {
        const folderRes = ingestRecallFolder(absTarget, { dir, cwd: opts?.cwd });
        const lines = [
          `🧠 **Folder indexed** (\`${basename(absTarget)}\`) — ${folderRes.indexed} indexed, ${folderRes.skipped} unchanged (${folderRes.totalItems} total vault items).`,
        ];
        if (folderRes.errors.length > 0) {
          lines.push(`⚠ Skipped ${folderRes.errors.length} file(s): ${folderRes.errors.slice(0, 3).join("; ")}`);
        }
        return { ok: true, mutated: folderRes.indexed > 0, message: lines.join("\n") };
      }
    }
    const res = isUrl
      ? await ingestRecallUrl(rest, { dir, fetchFn: opts?.fetchFn })
      : ingestRecallFile(rest, { dir, cwd: opts?.cwd });
    if (!res.ok) return { ok: false, message: `⚠ Ingest failed: ${res.error}` };
    if (res.unchanged) {
      return { ok: true, message: `🧠 Already up to date in Deep Recall [\`${res.id}\`] — **${res.title}**.` };
    }
    return {
      ok: true,
      mutated: true,
      message: `🧠 Indexed ${isUrl ? "URL" : "file"} [\`${res.id}\`] — **${res.title}** (${res.chunks} chunk${res.chunks === 1 ? "" : "s"}).`,
    };
  }

  if (sub === "list" || sub === "ls") {
    const validTypes = new Set<RecallSourceType>([
      "note", "file", "url", "memory", "journal", "people", "handoff", "turn", "voice", "reminder",
    ]);
    const filterType = validTypes.has(rest as RecallSourceType) ? (rest as RecallSourceType) : undefined;
    const items = listRecallItems({ dir, limit: 12, sourceType: filterType });
    if (items.length === 0) {
      return {
        ok: true,
        message: "🧠 Deep Recall vault is empty. Run `/recall sync` or `/recall save <note>` to get started.",
      };
    }
    const lines = items.map((it) => {
      const date = new Date(it.updatedAt).toISOString().slice(0, 10);
      const tagBadge = it.tags.length > 0 ? ` (${it.tags.slice(0, 3).map((t) => `#${t}`).join(" ")})` : "";
      return `• [\`${it.id}\`] **${it.title}** · ${it.sourceType} · ${date}${tagBadge}`;
    });
    return {
      ok: true,
      message: [`🧠 **Deep Recall Items (${items.length})**`, ...lines].join("\n"),
    };
  }

  if (sub === "forget" || sub === "delete" || sub === "rm") {
    if (!rest) return { ok: false, message: "Usage: `/recall forget <item-id>`" };
    const removed = deleteRecallItem(rest, dir);
    return removed
      ? { ok: true, mutated: true, message: `🗑 Removed \`${rest}\` from Deep Recall.` }
      : { ok: false, message: `No recall item found with ID \`${rest}\`.` };
  }

  if (sub === "auto") {
    const toggle = rest.toLowerCase();
    if (toggle === "on" || toggle === "enable") {
      saveRecallConfig({ autoInject: true }, dir);
      return { ok: true, mutated: true, message: "🧠 Auto-recall on conversation turns: **ON**." };
    }
    if (toggle === "off" || toggle === "disable") {
      saveRecallConfig({ autoInject: false }, dir);
      return { ok: true, mutated: true, message: "🧠 Auto-recall on conversation turns: **OFF**." };
    }
    const cfg = loadRecallConfig(dir);
    return {
      ok: true,
      message: `🧠 Auto-recall is currently **${cfg.autoInject ? "ON" : "OFF"}**. Use \`/recall auto on\` or \`/recall auto off\`.`,
    };
  }

  const query = sub === "search" || sub === "find" || sub === "q" ? rest : trimmed;
  if (!query) {
    return { ok: false, message: "Usage: `/recall search <query>`" };
  }

  const hits = searchRecallVault(query, { dir, limit: 6 });
  if (hits.length === 0) {
    return {
      ok: true,
      message: `🧠 No Deep Recall matches for "${query}". Try \`/recall sync\` or broader keywords.`,
    };
  }

  const lines = hits.map((h) => {
    const date = new Date(h.updatedAt).toISOString().slice(0, 10);
    return `• [\`${h.id}\`] **${h.title}** (${h.sourceType} • ${date})\n  ${h.snippet}`;
  });
  return {
    ok: true,
    message: [`🧠 **Deep Recall Matches for "${query}" (${hits.length})**`, ...lines].join("\n"),
  };
}
