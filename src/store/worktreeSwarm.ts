import { randomBytes } from "node:crypto";
import { isEstopActive, readEstopReason } from "../remote/remoteConfig.js";
import { redactSecrets } from "./redact.js";
import { createWorktree } from "./worktree.js";

export type WorktreeWorkerStatus = "queued" | "running" | "done" | "failed" | "stopped";

export interface WorktreeWorkerRecord {
  id: string;
  parentId?: string;
  task: string;
  branch: string;
  worktreePath: string;
  status: WorktreeWorkerStatus;
  startedAt: number;
  finishedAt?: number;
  outputLines: string[];
  diffSummary?: string;
  exitCode?: number;
}

export interface BatchParseResult {
  fromKanban: boolean;
  maxConcurrency: number;
  tasks: string[];
}

export function parseBatchArgs(raw: string): BatchParseResult {
  const trimmed = raw.trim();
  let fromKanban = false;
  let maxConcurrency = 3;

  const cleaned = trimmed
    .replace(/--from-kanban\b/gi, () => {
      fromKanban = true;
      return "";
    })
    .replace(/--max(?:-concurrency)?[=\s]+(\d+)/gi, (_m, n) => {
      maxConcurrency = Math.max(1, Math.min(8, Number.parseInt(n, 10) || 3));
      return "";
    })
    .trim();

  const tasks = cleaned
    ? cleaned
        .split(/\s*\|\s*|\n+/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  return { fromKanban, maxConcurrency, tasks };
}

export interface RunWorktreeBatchOptions {
  cwd: string;
  tasks: string[];
  maxConcurrency?: number;
  parentId?: string;
  estopPath?: string;
  onUpdate?: (worker: WorktreeWorkerRecord) => void;
  createWorktreeFn?: (cwd: string, name: string) => { ok: boolean; path?: string; branch?: string; error?: string };
  workerRunner?: (
    worker: WorktreeWorkerRecord,
    onLine: (line: string) => void,
    signal: AbortSignal,
  ) => Promise<{ ok: boolean; exitCode: number; diffSummary?: string }>;
}

/**
 * Coordinates parallel isolated `git worktree` `agy -p` worker execution (`/batch` map-reduce),
 * maintaining bounded live transcript buffers and ESTOP/cancellation safety.
 */
export class WorktreeSwarmCoordinator {
  private workers = new Map<string, WorktreeWorkerRecord>();
  private controllers = new Map<string, AbortController>();

  listWorkers(): WorktreeWorkerRecord[] {
    return Array.from(this.workers.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  getWorker(id: string): WorktreeWorkerRecord | undefined {
    return this.workers.get(id);
  }

  stopAll(): number {
    let count = 0;
    for (const [id, ctrl] of this.controllers) {
      ctrl.abort();
      const rec = this.workers.get(id);
      if (rec && (rec.status === "running" || rec.status === "queued")) {
        rec.status = "stopped";
        rec.finishedAt = Date.now();
        count++;
      }
    }
    this.controllers.clear();
    return count;
  }

  async runBatch(opts: RunWorktreeBatchOptions): Promise<WorktreeWorkerRecord[]> {
    const concurrency = Math.max(1, Math.min(8, opts.maxConcurrency ?? 3));
    const mkWt = opts.createWorktreeFn ?? createWorktree;
    const batchRecords: WorktreeWorkerRecord[] = [];

    for (let i = 0; i < opts.tasks.length; i++) {
      const id = `wt-${Date.now().toString(36)}-${i + 1}-${randomBytes(2).toString("hex")}`;
      const rec: WorktreeWorkerRecord = {
        id,
        parentId: opts.parentId,
        task: opts.tasks[i]!,
        branch: `agy/${id}`,
        worktreePath: opts.cwd,
        status: "queued",
        startedAt: Date.now(),
        outputLines: [],
      };
      this.workers.set(id, rec);
      batchRecords.push(rec);
      opts.onUpdate?.({ ...rec, outputLines: [...rec.outputLines] });
    }

    let cursor = 0;
    const runNext = async (): Promise<void> => {
      while (cursor < batchRecords.length) {
        const rec = batchRecords[cursor++]!;
        if (isEstopActive(opts.estopPath)) {
          rec.status = "stopped";
          rec.finishedAt = Date.now();
          rec.outputLines.push(`Blocked by ESTOP (${readEstopReason(opts.estopPath)})`);
          opts.onUpdate?.({ ...rec, outputLines: [...rec.outputLines] });
          continue;
        }

        const wt = mkWt(opts.cwd, rec.id);
        if (wt.ok && wt.path) {
          rec.worktreePath = wt.path;
          rec.branch = wt.branch ?? rec.branch;
        } else if (wt.error) {
          rec.outputLines.push(`[worktree fallback: ${wt.error}]`);
        }

        rec.status = "running";
        rec.startedAt = Date.now();
        const ctrl = new AbortController();
        this.controllers.set(rec.id, ctrl);
        opts.onUpdate?.({ ...rec, outputLines: [...rec.outputLines] });

        const appendLine = (line: string) => {
          const clean = redactSecrets(line).trimEnd();
          if (!clean) return;
          rec.outputLines.push(clean);
          if (rec.outputLines.length > 120) rec.outputLines.splice(0, rec.outputLines.length - 120);
          opts.onUpdate?.({ ...rec, outputLines: [...rec.outputLines] });
        };

        try {
          if (opts.workerRunner) {
            const res = await opts.workerRunner(rec, appendLine, ctrl.signal);
            rec.status = ctrl.signal.aborted ? "stopped" : res.ok ? "done" : "failed";
            rec.exitCode = res.exitCode;
            rec.diffSummary = res.diffSummary;
          } else {
            const proc = Bun.spawn(
              [
                "agy",
                "-p",
                "--disable-slash-commands",
                "--print-timeout",
                "600s",
                rec.task,
              ],
              {
                cwd: rec.worktreePath,
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
                env: { ...process.env, AEOLUS_CHANNEL: "cron" },
              },
            );
            ctrl.signal.addEventListener("abort", () => {
              try {
                proc.kill();
              } catch {
                // ignore
              }
            });
            const [stdout, stderr, exitCode] = await Promise.all([
              new Response(proc.stdout).text(),
              new Response(proc.stderr).text(),
              proc.exited,
            ]);
            for (const ln of `${stdout}\n${stderr}`.split("\n").slice(-60)) {
              appendLine(ln);
            }
            const diffProc = Bun.spawnSync(["git", "diff", "--stat"], { cwd: rec.worktreePath });
            rec.diffSummary = diffProc.stdout.toString("utf8").trim().slice(0, 300) || undefined;
            rec.exitCode = exitCode;
            rec.status = ctrl.signal.aborted ? "stopped" : exitCode === 0 ? "done" : "failed";
          }
        } catch (err) {
          appendLine(err instanceof Error ? err.message : String(err));
          rec.status = ctrl.signal.aborted ? "stopped" : "failed";
          rec.exitCode = 1;
        } finally {
          rec.finishedAt = Date.now();
          this.controllers.delete(rec.id);
          opts.onUpdate?.({ ...rec, outputLines: [...rec.outputLines] });
        }
      }
    };

    const runners = Array.from({ length: Math.min(concurrency, batchRecords.length) }, () =>
      runNext(),
    );
    await Promise.all(runners);
    return batchRecords;
  }
}

export const sharedWorktreeSwarm = new WorktreeSwarmCoordinator();
