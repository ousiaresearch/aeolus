import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export type PendingWriteKind = "memory" | "skill" | "identity" | "other";
export type PendingWriteStatus = "pending" | "approved" | "rejected";

export interface PendingWriteRecord {
  id: string;
  targetPath: string;
  kind: PendingWriteKind;
  summary: string;
  beforeContent: string;
  afterContent: string;
  createdAt: string;
  status: PendingWriteStatus;
  resolvedAt?: string;
}

export const PENDING_WRITES_DIR = join(AEOLUS_DIR, "pending");

export function classifyStagedWriteKind(targetPath: string): PendingWriteKind {
  const base = basename(targetPath).toUpperCase();
  if (base === "MEMORY.MD") return "memory";
  if (base === "SKILL.MD") return "skill";
  if (base === "IDENTITY.MD" || base === "SOUL.MD" || base === "USER.MD" || base === "BOOTSTRAP.MD") {
    return "identity";
  }
  return "other";
}

export function isStagedWriteTarget(targetPath: string): boolean {
  return classifyStagedWriteKind(targetPath) !== "other";
}

export function stagePendingWrite(
  opts: {
    targetPath: string;
    afterContent: string;
    summary: string;
    beforeContent?: string;
    kind?: PendingWriteKind;
  },
  pendingDir = PENDING_WRITES_DIR,
): PendingWriteRecord {
  mkdirSync(pendingDir, { recursive: true });
  const id = `pw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const beforeContent =
    opts.beforeContent !== undefined
      ? opts.beforeContent
      : existsSync(opts.targetPath)
        ? readFileSync(opts.targetPath, "utf8")
        : "";
  const record: PendingWriteRecord = {
    id,
    targetPath: opts.targetPath,
    kind: opts.kind ?? classifyStagedWriteKind(opts.targetPath),
    summary: opts.summary.trim() || `Update ${basename(opts.targetPath)}`,
    beforeContent,
    afterContent: opts.afterContent,
    createdAt: new Date().toISOString(),
    status: "pending",
  };
  const filePath = join(pendingDir, `${id}.json`);
  const tmp = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(record, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
  return record;
}

export function listPendingWrites(
  opts?: { includeResolved?: boolean; pendingDir?: string },
): PendingWriteRecord[] {
  const dir = opts?.pendingDir ?? PENDING_WRITES_DIR;
  if (!existsSync(dir)) return [];
  const entries: PendingWriteRecord[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith("pw_") || !name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as PendingWriteRecord;
      if (!parsed || typeof parsed.id !== "string" || typeof parsed.targetPath !== "string") continue;
      if (!opts?.includeResolved && parsed.status !== "pending") continue;
      entries.push(parsed);
    } catch {
      // skip corrupt record
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getPendingWrite(
  id: string,
  pendingDir = PENDING_WRITES_DIR,
): PendingWriteRecord | null {
  const filePath = join(pendingDir, `${id}.json`);
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as PendingWriteRecord;
  } catch {
    return null;
  }
}

function persistPendingRecord(record: PendingWriteRecord, pendingDir: string): void {
  mkdirSync(pendingDir, { recursive: true });
  const filePath = join(pendingDir, `${record.id}.json`);
  const tmp = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(record, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
}

export function approvePendingWrite(
  id: string,
  pendingDir = PENDING_WRITES_DIR,
): { ok: boolean; record?: PendingWriteRecord; error?: string } {
  const rec = getPendingWrite(id, pendingDir);
  if (!rec) return { ok: false, error: `Pending write not found: ${id}` };
  if (rec.status !== "pending") {
    return { ok: false, error: `Pending write ${id} already ${rec.status}` };
  }
  try {
    mkdirSync(dirname(rec.targetPath), { recursive: true });
    const tmp = `${rec.targetPath}.tmp.${process.pid}`;
    writeFileSync(tmp, rec.afterContent, "utf8");
    renameSync(tmp, rec.targetPath);
    const updated: PendingWriteRecord = {
      ...rec,
      status: "approved",
      resolvedAt: new Date().toISOString(),
    };
    persistPendingRecord(updated, pendingDir);
    return { ok: true, record: updated };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function rejectPendingWrite(
  id: string,
  pendingDir = PENDING_WRITES_DIR,
): { ok: boolean; record?: PendingWriteRecord; error?: string } {
  const rec = getPendingWrite(id, pendingDir);
  if (!rec) return { ok: false, error: `Pending write not found: ${id}` };
  const updated: PendingWriteRecord = {
    ...rec,
    status: "rejected",
    resolvedAt: new Date().toISOString(),
  };
  persistPendingRecord(updated, pendingDir);
  return { ok: true, record: updated };
}

export function clearResolvedPendingWrites(pendingDir = PENDING_WRITES_DIR): number {
  if (!existsSync(pendingDir)) return 0;
  let removed = 0;
  for (const name of readdirSync(pendingDir)) {
    if (!name.startsWith("pw_") || !name.endsWith(".json")) continue;
    const p = join(pendingDir, name);
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as PendingWriteRecord;
      if (parsed.status !== "pending") {
        unlinkSync(p);
        removed += 1;
      }
    } catch {
      // ignore
    }
  }
  return removed;
}

export function computeSimpleDiffPreview(before: string, after: string, maxLines = 24): string {
  const bLines = before ? before.split("\n") : [];
  const aLines = after ? after.split("\n") : [];
  const bSet = new Set(bLines);
  const aSet = new Set(aLines);
  const out: string[] = [];
  for (const line of bLines) {
    if (!aSet.has(line)) out.push(`- ${line}`);
  }
  for (const line of aLines) {
    if (!bSet.has(line)) out.push(`+ ${line}`);
  }
  if (out.length === 0) return "(no line diff)";
  if (out.length > maxLines) {
    return `${out.slice(0, maxLines).join("\n")}\n… (+${out.length - maxLines} more lines)`;
  }
  return out.join("\n");
}
