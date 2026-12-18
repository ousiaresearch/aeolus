import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "../store/discovery.js";

export const TELEGRAM_ROUTES_DB_PATH = join(AEOLUS_DIR, "telegram-routes.db");

export interface RouteSessionRecord {
  routeKey: string;
  sessionId: string;
  updatedAt: number;
}

/**
 * Durable SQLite store for Telegram chat/topic (`chatId` or `chatId:threadId`) -> ACP session
 * bindings so daemon restarts preserve active per-topic conversations seamlessly.
 */
export class RouteSessionStore {
  private db: Database;

  constructor(dbPath: string = TELEGRAM_ROUTES_DB_PATH) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    if (dbPath !== ":memory:") {
      try {
        chmodSync(dbPath, 0o600);
      } catch {
        // non-fatal on filesystems without POSIX perms
      }
    }
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS telegram_route_sessions (
        route_key TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_route_sessions_updated ON telegram_route_sessions(updated_at DESC);
    `);
  }

  loadAll(): Map<string, string> {
    const rows = this.db
      .query("SELECT route_key, session_id FROM telegram_route_sessions ORDER BY updated_at ASC")
      .all() as Array<{ route_key: string; session_id: string }>;
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.route_key && row.session_id) {
        map.set(row.route_key, row.session_id);
      }
    }
    return map;
  }

  set(routeKey: string, sessionId: string, now = Date.now()): void {
    this.db
      .query(
        `INSERT INTO telegram_route_sessions (route_key, session_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(route_key) DO UPDATE SET
           session_id = excluded.session_id,
           updated_at = excluded.updated_at`,
      )
      .run(routeKey, sessionId, now);
  }

  delete(routeKey: string): void {
    this.db.query("DELETE FROM telegram_route_sessions WHERE route_key = ?").run(routeKey);
  }

  listRecords(): RouteSessionRecord[] {
    const rows = this.db
      .query("SELECT route_key, session_id, updated_at FROM telegram_route_sessions ORDER BY updated_at DESC")
      .all() as Array<{ route_key: string; session_id: string; updated_at: number }>;
    return rows.map((r) => ({
      routeKey: r.route_key,
      sessionId: r.session_id,
      updatedAt: r.updated_at,
    }));
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}
