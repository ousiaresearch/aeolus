import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export const ROUTINE_INPUTS_DB_FILENAME = "routine-inputs.db";

export interface RoutineSourceItem {
  /** Stable item identifier (e.g. GUID, commit SHA, issue ID, URL). */
  id: string;
  title?: string;
  content: string;
  url?: string;
  updatedAt?: string;
}

export interface SourceFetchResult {
  sourceId: string;
  /** Whether item ordering carries meaning (true = reorder is a change; false = ignore reorders). */
  ordered?: boolean;
  /** True when fetch succeeded; false when network/auth/parse error occurred. */
  ok: boolean;
  /** True when HTTP 304 Not Modified or validator confirmed freshness without new payload. */
  notModified?: boolean;
  etag?: string;
  lastModified?: string;
  /** Cache expiry timestamp in epoch ms; past expiry triggers `refresh:inputs` (V20). */
  cacheExpiresAtMs?: number | null;
  items?: RoutineSourceItem[];
  error?: string;
  fetchedAtMs?: number;
}

export interface SourceDiffSummary {
  sourceId: string;
  status: "unchanged" | "changed" | "recovered" | "failed" | "cache_expired" | "unapproved";
  addedIds: string[];
  editedIds: string[];
  removedIds: string[];
  reordered: boolean;
  /** Honest failure/gap label when status is `failed` or `unapproved` — never treated as "no changes". */
  label?: string;
  pendingCursorCommit: boolean;
}

export interface RoutineInputEvaluation {
  shouldInfer: boolean;
  needsRefresh: boolean;
  hasPartialFailure: boolean;
  changedSources: string[];
  failedSources: Array<{ sourceId: string; label: string }>;
  unapprovedSources: string[];
  diffs: SourceDiffSummary[];
  /** Combined fingerprint over all healthy sources (for owner/scope summary caching). */
  combinedFingerprint: string;
  /** Call `commitDelivery()` ONLY after work & delivery succeed so failed fetch or lost delivery never advances cursors. */
  commitCursors: () => void;
}

export interface CachedRoutineSummary {
  owner: string;
  scope: string;
  routineId: string;
  fingerprint: string;
  summaryText: string;
  createdAtMs: number;
  expiresAtMs: number | null;
}

export function getRoutineInputsDbPath(dir = AEOLUS_DIR): string {
  return join(dir, ROUTINE_INPUTS_DB_FILENAME);
}

export function fingerprintItem(item: RoutineSourceItem): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        id: item.id,
        title: item.title ?? "",
        content: item.content,
        url: item.url ?? "",
      }),
    )
    .digest("hex")
    .slice(0, 24);
}

export function fingerprintSourceSnapshot(
  items: RoutineSourceItem[],
  ordered = false,
): { snapshotHash: string; itemHashes: Record<string, string>; orderIds: string[] } {
  const itemHashes: Record<string, string> = {};
  const orderIds: string[] = [];
  for (const item of items) {
    itemHashes[item.id] = fingerprintItem(item);
    orderIds.push(item.id);
  }
  const canonical = ordered
    ? orderIds.map((id) => [id, itemHashes[id]])
    : [...orderIds].sort().map((id) => [id, itemHashes[id]]);
  const snapshotHash = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 24);
  return { snapshotHash, itemHashes, orderIds };
}

function openInputsDb(dbPath: string): Database {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath, { create: true });
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS source_cursors (
      owner TEXT NOT NULL,
      scope TEXT NOT NULL,
      routine_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      ordered INTEGER NOT NULL DEFAULT 0,
      snapshot_hash TEXT NOT NULL,
      item_hashes_json TEXT NOT NULL,
      order_ids_json TEXT NOT NULL,
      etag TEXT,
      last_modified TEXT,
      last_status TEXT NOT NULL DEFAULT 'healthy',
      last_error TEXT,
      cache_expires_at INTEGER,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner, scope, routine_id, source_id)
    );
    CREATE TABLE IF NOT EXISTS summary_cache (
      owner TEXT NOT NULL,
      scope TEXT NOT NULL,
      routine_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (owner, scope, routine_id, fingerprint)
    );
  `);
  try {
    chmodSync(dbPath, 0o600);
  } catch {
    // ignore
  }
  return db;
}

interface RawCursorRow {
  owner: string;
  scope: string;
  routine_id: string;
  source_id: string;
  ordered: number;
  snapshot_hash: string;
  item_hashes_json: string;
  order_ids_json: string;
  etag: string | null;
  last_modified: string | null;
  last_status: string;
  last_error: string | null;
  cache_expires_at: number | null;
  updated_at: number;
}

export class RoutineInputStore {
  readonly dbPath: string;
  private db: Database;

  constructor(dbPath = getRoutineInputsDbPath()) {
    this.dbPath = dbPath;
    this.db = openInputsDb(dbPath);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  getCursor(opts: {
    owner: string;
    scope: string;
    routineId: string;
    sourceId: string;
  }): RawCursorRow | null {
    return (
      this.db
        .query<RawCursorRow, [string, string, string, string]>(
          `SELECT * FROM source_cursors
            WHERE owner = ? AND scope = ? AND routine_id = ? AND source_id = ?`,
        )
        .get(opts.owner, opts.scope, opts.routineId, opts.sourceId) ?? null
    );
  }

  /**
   * Evaluates a batch of fetched source snapshots against persisted per-source cursors.
   *
   * Guarantees:
   * - Unapproved sources are rejected before touching cursors.
   * - Unchanged feeds yield `shouldInfer: false` (zero inference, V18/V24).
   * - Edit, removal, and failure->recovery each surface ONCE.
   * - Unordered feeds ignore item reordering; ordered feeds treat reordering as a change.
   * - Failed fetches NEVER advance cursors and are ALWAYS labelled as partial failures (never "empty"/"no changes").
   * - Expired caches return `needsRefresh: true` (`refresh:inputs`, V20).
   * - Cursor advancement is deferred until `commitCursors()` is called AFTER successful delivery.
   */
  evaluateSources(opts: {
    owner: string;
    scope: string;
    routineId: string;
    approvedSources: ReadonlyArray<string>;
    fetches: ReadonlyArray<SourceFetchResult>;
    nowMs?: number;
  }): RoutineInputEvaluation {
    const nowMs = opts.nowMs ?? Date.now();
    const approved = new Set(opts.approvedSources);
    const diffs: SourceDiffSummary[] = [];
    const changedSources: string[] = [];
    const failedSources: Array<{ sourceId: string; label: string }> = [];
    const unapprovedSources: string[] = [];
    const pendingCommits: Array<() => void> = [];
    const fpParts: string[] = [];
    let needsRefresh = false;

    for (const fetch of opts.fetches) {
      if (!approved.has(fetch.sourceId)) {
        unapprovedSources.push(fetch.sourceId);
        diffs.push({
          sourceId: fetch.sourceId,
          status: "unapproved",
          addedIds: [],
          editedIds: [],
          removedIds: [],
          reordered: false,
          label: `Rejected unapproved source "${fetch.sourceId}".`,
          pendingCursorCommit: false,
        });
        continue;
      }

      const prev = this.getCursor({
        owner: opts.owner,
        scope: opts.scope,
        routineId: opts.routineId,
        sourceId: fetch.sourceId,
      });

      // Cache expiry check (V20)
      if (
        typeof fetch.cacheExpiresAtMs === "number" &&
        fetch.cacheExpiresAtMs > 0 &&
        nowMs > fetch.cacheExpiresAtMs
      ) {
        needsRefresh = true;
        diffs.push({
          sourceId: fetch.sourceId,
          status: "cache_expired",
          addedIds: [],
          editedIds: [],
          removedIds: [],
          reordered: false,
          label: `Cache expired for "${fetch.sourceId}"; refresh required.`,
          pendingCursorCommit: false,
        });
        continue;
      }

      // Fetch failure -> NEVER advance item cursor, NEVER report as unchanged/empty!
      if (!fetch.ok) {
        const label = `Unavailable (${fetch.sourceId}): ${fetch.error ?? "fetch failed"}`;
        failedSources.push({ sourceId: fetch.sourceId, label });
        const wasAlreadyFailed = prev?.last_status === "failed" && prev?.last_error === (fetch.error ?? "fetch failed");
        diffs.push({
          sourceId: fetch.sourceId,
          status: "failed",
          addedIds: [],
          editedIds: [],
          removedIds: [],
          reordered: false,
          label,
          pendingCursorCommit: false,
        });
        // Mark failure state on existing row (or create failed-state marker with empty hash) WITHOUT overwriting item hashes
        if (!wasAlreadyFailed) {
          this.recordSourceFailure({
            owner: opts.owner,
            scope: opts.scope,
            routineId: opts.routineId,
            sourceId: fetch.sourceId,
            ordered: Boolean(fetch.ordered),
            error: fetch.error ?? "fetch failed",
            nowMs,
          });
        }
        continue;
      }

      // HTTP 304 Not Modified with existing healthy cursor -> unchanged (zero inference!)
      if (fetch.notModified && prev && prev.last_status === "healthy") {
        fpParts.push(`${fetch.sourceId}:${prev.snapshot_hash}`);
        diffs.push({
          sourceId: fetch.sourceId,
          status: "unchanged",
          addedIds: [],
          editedIds: [],
          removedIds: [],
          reordered: false,
          pendingCursorCommit: false,
        });
        continue;
      }

      const ordered = Boolean(fetch.ordered);
      const items = fetch.items ?? [];
      const snap = fingerprintSourceSnapshot(items, ordered);
      fpParts.push(`${fetch.sourceId}:${snap.snapshotHash}`);

      const prevHashes: Record<string, string> = prev
        ? (JSON.parse(prev.item_hashes_json) as Record<string, string>)
        : {};
      const prevOrder: string[] = prev
        ? (JSON.parse(prev.order_ids_json) as string[])
        : [];

      const addedIds: string[] = [];
      const editedIds: string[] = [];
      const removedIds: string[] = [];

      for (const id of snap.orderIds) {
        if (!(id in prevHashes)) {
          addedIds.push(id);
        } else if (prevHashes[id] !== snap.itemHashes[id]) {
          editedIds.push(id);
        }
      }
      for (const oldId of Object.keys(prevHashes)) {
        if (!(oldId in snap.itemHashes)) {
          removedIds.push(oldId);
        }
      }

      const reordered =
        ordered &&
        addedIds.length === 0 &&
        editedIds.length === 0 &&
        removedIds.length === 0 &&
        prevOrder.length === snap.orderIds.length &&
        prevOrder.some((id, idx) => id !== snap.orderIds[idx]);

      const recovered = prev?.last_status === "failed";
      const hasContentChange =
        !prev ||
        addedIds.length > 0 ||
        editedIds.length > 0 ||
        removedIds.length > 0 ||
        reordered;

      if (recovered || hasContentChange) {
        const status: SourceDiffSummary["status"] =
          recovered && !hasContentChange ? "recovered" : "changed";
        changedSources.push(fetch.sourceId);
        diffs.push({
          sourceId: fetch.sourceId,
          status,
          addedIds,
          editedIds,
          removedIds,
          reordered,
          label: recovered ? `Recovered: ${fetch.sourceId}` : undefined,
          pendingCursorCommit: true,
        });
        pendingCommits.push(() => {
          this.saveHealthyCursor({
            owner: opts.owner,
            scope: opts.scope,
            routineId: opts.routineId,
            sourceId: fetch.sourceId,
            ordered,
            snapshotHash: snap.snapshotHash,
            itemHashes: snap.itemHashes,
            orderIds: snap.orderIds,
            etag: fetch.etag ?? null,
            lastModified: fetch.lastModified ?? null,
            cacheExpiresAtMs: fetch.cacheExpiresAtMs ?? null,
            nowMs: fetch.fetchedAtMs ?? nowMs,
          });
        });
      } else {
        diffs.push({
          sourceId: fetch.sourceId,
          status: "unchanged",
          addedIds: [],
          editedIds: [],
          removedIds: [],
          reordered: false,
          pendingCursorCommit: false,
        });
      }
    }

    const combinedFingerprint = createHash("sha256")
      .update(fpParts.sort().join("|"))
      .digest("hex")
      .slice(0, 24);

    return {
      shouldInfer: !needsRefresh && changedSources.length > 0,
      needsRefresh,
      hasPartialFailure: failedSources.length > 0,
      changedSources,
      failedSources,
      unapprovedSources,
      diffs,
      combinedFingerprint,
      commitCursors: () => {
        for (const fn of pendingCommits) fn();
      },
    };
  }

  private saveHealthyCursor(opts: {
    owner: string;
    scope: string;
    routineId: string;
    sourceId: string;
    ordered: boolean;
    snapshotHash: string;
    itemHashes: Record<string, string>;
    orderIds: string[];
    etag: string | null;
    lastModified: string | null;
    cacheExpiresAtMs: number | null;
    nowMs: number;
  }): void {
    this.db
      .query(
        `INSERT INTO source_cursors (
          owner, scope, routine_id, source_id, ordered, snapshot_hash,
          item_hashes_json, order_ids_json, etag, last_modified,
          last_status, last_error, cache_expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'healthy', NULL, ?, ?)
        ON CONFLICT(owner, scope, routine_id, source_id) DO UPDATE SET
          ordered = excluded.ordered,
          snapshot_hash = excluded.snapshot_hash,
          item_hashes_json = excluded.item_hashes_json,
          order_ids_json = excluded.order_ids_json,
          etag = excluded.etag,
          last_modified = excluded.last_modified,
          last_status = 'healthy',
          last_error = NULL,
          cache_expires_at = excluded.cache_expires_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        opts.owner,
        opts.scope,
        opts.routineId,
        opts.sourceId,
        opts.ordered ? 1 : 0,
        opts.snapshotHash,
        JSON.stringify(opts.itemHashes),
        JSON.stringify(opts.orderIds),
        opts.etag,
        opts.lastModified,
        opts.cacheExpiresAtMs,
        opts.nowMs,
      );
  }

  private recordSourceFailure(opts: {
    owner: string;
    scope: string;
    routineId: string;
    sourceId: string;
    ordered: boolean;
    error: string;
    nowMs: number;
  }): void {
    const existing = this.getCursor(opts);
    if (existing) {
      this.db
        .query(
          `UPDATE source_cursors
              SET last_status = 'failed',
                  last_error = ?,
                  updated_at = ?
            WHERE owner = ? AND scope = ? AND routine_id = ? AND source_id = ?`,
        )
        .run(opts.error, opts.nowMs, opts.owner, opts.scope, opts.routineId, opts.sourceId);
      return;
    }
    this.db
      .query(
        `INSERT INTO source_cursors (
          owner, scope, routine_id, source_id, ordered, snapshot_hash,
          item_hashes_json, order_ids_json, last_status, last_error, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', '{}', '[]', 'failed', ?, ?)`,
      )
      .run(
        opts.owner,
        opts.scope,
        opts.routineId,
        opts.sourceId,
        opts.ordered ? 1 : 0,
        opts.error,
        opts.nowMs,
      );
  }

  /**
   * Stores a summary strictly scoped by `(owner, scope, routineId, fingerprint)`.
   * Never reusable across different owners or scopes.
   */
  putCachedSummary(entry: CachedRoutineSummary): void {
    this.db
      .query(
        `INSERT INTO summary_cache (
          owner, scope, routine_id, fingerprint, summary_text, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, scope, routine_id, fingerprint) DO UPDATE SET
          summary_text = excluded.summary_text,
          created_at = excluded.created_at,
          expires_at = excluded.expires_at`,
      )
      .run(
        entry.owner,
        entry.scope,
        entry.routineId,
        entry.fingerprint,
        entry.summaryText,
        entry.createdAtMs,
        entry.expiresAtMs,
      );
  }

  /**
   * Retrieves a cached summary ONLY when `(owner, scope, routineId, fingerprint)` match
   * and the entry has not expired.
   */
  getCachedSummary(opts: {
    owner: string;
    scope: string;
    routineId: string;
    fingerprint: string;
    nowMs?: number;
  }): CachedRoutineSummary | null {
    const nowMs = opts.nowMs ?? Date.now();
    const row = this.db
      .query<
        {
          owner: string;
          scope: string;
          routine_id: string;
          fingerprint: string;
          summary_text: string;
          created_at: number;
          expires_at: number | null;
        },
        [string, string, string, string]
      >(
        `SELECT * FROM summary_cache
          WHERE owner = ? AND scope = ? AND routine_id = ? AND fingerprint = ?`,
      )
      .get(opts.owner, opts.scope, opts.routineId, opts.fingerprint);
    if (!row) return null;
    if (row.expires_at !== null && nowMs > row.expires_at) return null;
    return {
      owner: row.owner,
      scope: row.scope,
      routineId: row.routine_id,
      fingerprint: row.fingerprint,
      summaryText: row.summary_text,
      createdAtMs: row.created_at,
      expiresAtMs: row.expires_at,
    };
  }
}
