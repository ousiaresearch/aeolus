import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity, type AnchorMessageInput } from "./memory.js";
import { stagePendingWrite, type PendingWriteRecord } from "./pendingWrites.js";
import { redactSecrets } from "./redact.js";

export interface SemanticMemoryDoc {
  id: string;
  source: "global_memory" | "project_memory" | "handoff" | "instructions" | "aletheia";
  path: string;
  text: string;
}

export interface SemanticMemoryHit {
  source: SemanticMemoryDoc["source"];
  path: string;
  snippet: string;
  score: number;
}

export interface SemanticSearchOptions {
  cwd?: string;
  aeolusDir?: string;
  aletheiaDbPath?: string;
  limit?: number;
}

function tokenizeTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const features: string[] = [];
  for (const w of words) {
    features.push(w);
    if (w.length >= 4) {
      for (let i = 0; i <= w.length - 3; i++) {
        features.push(`~${w.slice(i, i + 3)}`);
      }
    }
  }
  return features;
}

function toTermFreq(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}

function splitIntoChunks(text: string, maxChars = 420): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 12);
  const out: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      out.push(para);
    } else {
      for (let i = 0; i < para.length; i += maxChars) {
        out.push(para.slice(i, i + maxChars).trim());
      }
    }
  }
  return out;
}

function loadAletheiaDocs(dbPath: string): SemanticMemoryDoc[] {
  if (!existsSync(dbPath)) return [];
  let db: Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true });
    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));
    const candidateTable = names.has("memories")
      ? "memories"
      : names.has("claims")
        ? "claims"
        : names.has("facts")
          ? "facts"
          : null;
    if (!candidateTable) return [];
    const cols = db
      .query(`PRAGMA table_info(${candidateTable})`)
      .all() as Array<{ name: string }>;
    const textCol = cols.find((c) => /^(content|text|claim|fact|summary|body)$/i.test(c.name))?.name;
    if (!textCol) return [];
    const rows = db
      .query(`SELECT ${textCol} AS body FROM ${candidateTable} LIMIT 400`)
      .all() as Array<{ body?: string }>;
    return rows
      .filter((r) => typeof r.body === "string" && r.body.trim().length > 8)
      .map((r, idx) => ({
        id: `aletheia:${idx}`,
        source: "aletheia" as const,
        path: dbPath,
        text: redactSecrets(r.body!.trim()),
      }));
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function collectSemanticMemoryCorpus(opts: SemanticSearchOptions = {}): SemanticMemoryDoc[] {
  const baseDir = opts.aeolusDir ?? AEOLUS_DIR;
  const cwd = opts.cwd ?? process.cwd();
  const docs: SemanticMemoryDoc[] = [];

  const pushFile = (source: SemanticMemoryDoc["source"], filePath: string) => {
    try {
      if (!existsSync(filePath)) return;
      const raw = readFileSync(filePath, "utf8");
      if (!raw.trim()) return;
      const chunks = splitIntoChunks(redactSecrets(raw));
      chunks.forEach((chunk, idx) => {
        docs.push({ id: `${source}:${filePath}#${idx}`, source, path: filePath, text: chunk });
      });
    } catch {
      // skip unreadable file
    }
  };

  // Global identity & memory
  pushFile("global_memory", join(baseDir, "MEMORY.md"));
  pushFile("global_memory", join(baseDir, "USER.md"));

  // Project-scoped memory & instructions (`.aeolus/memory/MEMORY.md`, `CLAUDE.md`, `AGENTS.md`)
  pushFile("project_memory", join(cwd, ".aeolus", "memory", "MEMORY.md"));
  pushFile("instructions", join(cwd, "CLAUDE.md"));
  pushFile("instructions", join(cwd, "AGENTS.md"));

  // Recent handoffs
  const handoffDir = join(cwd, ".agy", "handoffs");
  try {
    if (existsSync(handoffDir)) {
      const files = readdirSync(handoffDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
        .slice(-8);
      for (const f of files) {
        pushFile("handoff", join(handoffDir, f));
      }
    }
  } catch {
    // ignore
  }

  // Optional Aletheia semantic memory bridge
  const aletheiaPath =
    opts.aletheiaDbPath ??
    process.env.AEOLUS_ALETHEIA_DB ??
    join(homedir(), ".hermes", "aletheia.db");
  docs.push(...loadAletheiaDocs(aletheiaPath));

  return docs;
}

/**
 * Pure zero-dependency hybrid TF-IDF + char-trigram cosine semantic search across
 * global memory, project `.aeolus/memory/`, `CLAUDE.md`/`AGENTS.md`, handoffs, and optional Aletheia DB.
 */
export function searchSemanticMemory(
  query: string,
  opts: SemanticSearchOptions = {},
): SemanticMemoryHit[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const corpus = collectSemanticMemoryCorpus(opts);
  if (corpus.length === 0) return [];

  const docTfs = corpus.map((d) => toTermFreq(tokenizeTerms(d.text)));
  const df = new Map<string, number>();
  for (const tf of docTfs) {
    for (const term of tf.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  const N = corpus.length;
  const idf = (term: string): number => Math.log((N + 1) / ((df.get(term) ?? 0) + 1)) + 1;

  const qTf = toTermFreq(tokenizeTerms(cleanQuery));
  const qVec = new Map<string, number>();
  let qNormSq = 0;
  for (const [term, count] of qTf) {
    const w = count * idf(term);
    qVec.set(term, w);
    qNormSq += w * w;
  }
  const qNorm = Math.sqrt(qNormSq) || 1;
  const lowerQuery = cleanQuery.toLowerCase();

  const scored: SemanticMemoryHit[] = [];
  for (let i = 0; i < corpus.length; i++) {
    const tf = docTfs[i]!;
    let dot = 0;
    let dNormSq = 0;
    for (const [term, count] of tf) {
      const w = count * idf(term);
      dNormSq += w * w;
      const qw = qVec.get(term);
      if (qw !== undefined) dot += w * qw;
    }
    const cosine = dot / ((Math.sqrt(dNormSq) || 1) * qNorm);
    const exactBoost = corpus[i]!.text.toLowerCase().includes(lowerQuery) ? 0.35 : 0;
    const score = cosine + exactBoost;
    if (score > 0.05) {
      scored.push({
        source: corpus[i]!.source,
        path: corpus[i]!.path,
        snippet: corpus[i]!.text.replace(/\s+/g, " ").slice(0, 260),
        score: Number(score.toFixed(4)),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, opts.limit ?? 8));
}

/**
 * Automatically extracts durable high-signal facts/decisions from a session (on compaction or session end)
 * and stages a human-reviewable `MEMORY.md` patch in `~/.gemini/aeolus/pending/` without silently mutating memory.
 */
export function maybeStageAutoMemory(opts: {
  messages: AnchorMessageInput[];
  cwd: string;
  targetMemoryPath?: string;
  pendingDir?: string;
}): PendingWriteRecord | null {
  const candidates: string[] = [];
  const signalRe =
    /\b(decided|decision|constraint|gotcha|always|never|rule|invariant|root cause|fixed by|convention|architecture)\b/i;

  for (const m of opts.messages) {
    if (m.role !== "assistant" && m.role !== "user") continue;
    for (const rawLine of (m.content ?? "").split("\n")) {
      const line = rawLine.trim().replace(/^[-*•]\s*/, "");
      if (line.length < 24 || line.length > 220) continue;
      if (!signalRe.test(line)) continue;
      if (line.startsWith("[") || line.startsWith("```") || line.startsWith("http")) continue;
      const scrubbed = redactSecrets(line);
      if (!scanPromptSecurity(scrubbed).safe) continue;
      candidates.push(scrubbed);
    }
  }

  if (candidates.length === 0) return null;
  const targetPath = opts.targetMemoryPath ?? join(opts.cwd, ".aeolus", "memory", "MEMORY.md");
  const before = existsSync(targetPath) ? readFileSync(targetPath, "utf8") : "# Project Memory\n";
  const beforeLower = before.toLowerCase();

  const novel = Array.from(new Set(candidates))
    .filter((fact) => !beforeLower.includes(fact.slice(0, 40).toLowerCase()))
    .slice(0, 5);
  if (novel.length === 0) return null;

  const addition = `\n## Auto-Extracted (${new Date().toISOString().slice(0, 10)})\n${novel.map((f) => `- ${f}`).join("\n")}\n`;
  const after = `${before.trimEnd()}\n${addition}`;
  return stagePendingWrite(
    {
      kind: "memory",
      targetPath,
      summary: `Auto-memory: ${novel.length} durable session fact(s)`,
      beforeContent: before,
      afterContent: after,
    },
    opts.pendingDir,
  );
}
