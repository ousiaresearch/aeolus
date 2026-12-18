import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AcpModelInfo } from "../acp/types.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { loadTuiConfig } from "./discovery.js";
import { classifyModelPool, resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import { redactSecrets } from "./redact.js";

/**
 * Build structured `/plan <task>` prompt pairing with ACP `plan` mode & `.agy/plans/`.
 */
export function buildPlanWorkflowPrompt(task: string, cwd: string): { prompt: string; planPath: string } {
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "implementation-plan";
  const planDir = join(cwd, ".agy", "plans");
  mkdirSync(planDir, { recursive: true });
  const planPath = join(planDir, `${slug}.md`);

  const prompt = [
    `Create a concise, concrete implementation plan for: ${task}`,
    "",
    "Requirements:",
    `1. Inspect only the minimal relevant files first (search before reading, slice reads <=220 lines).`,
    `2. Write the plan cleanly to \`${planPath}\` with:`,
    "   - Goal & non-goals",
    "   - Ordered file-by-file change list",
    "   - Edge cases & risks",
    "   - Exact verification commands",
    "3. Do NOT implement code changes yet — wait for operator approval after presenting the plan.",
  ].join("\n");

  return { prompt, planPath };
}

/**
 * Build concise `/init` prompt to generate or refresh a cache-frugal `AGENTS.md`.
 */
export function buildInitWorkflowPrompt(cwd: string): string {
  const hasExisting = existsSync(join(cwd, "AGENTS.md"));
  return [
    hasExisting
      ? "Audit and tighten the existing `AGENTS.md` in this workspace."
      : "Create a concise, verified `AGENTS.md` in the root of this workspace.",
    "",
    "Rules:",
    "- Inspect `package.json` / `pyproject.toml` / `Cargo.toml` / top-level layout to verify every command.",
    "- Include ONLY concrete facts: architecture map, build/typecheck/test commands, code invariants, and key footguns.",
    "- Keep strictly under 80 lines so prompt-cache overhead stays minimal.",
  ].join("\n");
}

/**
 * Choose a cross-pool reviewer model (`Gemini ↔ Claude/GPT`) for `/review cross`.
 */
export function selectCrossPoolReviewer(
  currentModelId: string,
  models: AcpModelInfo[],
  preferCrossPool: boolean,
): string {
  if (!preferCrossPool) {
    return (
      currentModelId ||
      resolveAuxiliaryModel({ configuredModel: loadTuiConfig().auxiliaryModel })
    );
  }
  const curPool = classifyModelPool(currentModelId);
  const opposite = models.find((m) => classifyModelPool(m.modelId) !== curPool);
  if (opposite) return opposite.name || opposite.modelId;
  return curPool === "gemini" ? "Claude Sonnet 5.5" : "Gemini Neon";
}

async function runHeadlessAgyCommand(cmd: string[]) {
  try {
    const proc = Bun.spawn(cmd, {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      exitCode,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    return {
      exitCode: 127,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Run headless first-party `/review` over the workspace git diff using `agy -p`.
 * Supports `cross` (opposite quota pool), `staged`, or custom focus instructions.
 */
export async function runHeadlessReview(opts: {
  cwd: string;
  arg: string;
  currentModelId: string;
  models: AcpModelInfo[];
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; reviewerModel: string; output: string }> {
  const run = opts.runCommand ?? defaultCommandRunner;
  const tokens = opts.arg.trim().split(/\s+/).filter(Boolean);
  const crossPool = tokens.some((t) => t.toLowerCase() === "cross");
  const staged = tokens.some((t) => t.toLowerCase() === "staged");
  const focus = tokens
    .filter((t) => !["cross", "staged", "diff"].includes(t.toLowerCase()))
    .join(" ");

  const diffArgs = staged
    ? ["git", "-C", opts.cwd, "diff", "--cached"]
    : ["git", "-C", opts.cwd, "diff"];
  const diffRes = await run(diffArgs);
  const diffText = redactSecrets(diffRes.stdout || "").slice(0, 24_000);

  if (!diffText.trim()) {
    return {
      ok: false,
      reviewerModel: opts.currentModelId,
      output: staged
        ? "No staged git changes found (`git diff --cached` is empty)."
        : "No unstaged git changes found (`git diff` is empty). Try `/review staged`.",
    };
  }

  const reviewerModel = selectCrossPoolReviewer(opts.currentModelId, opts.models, crossPool);
  const prompt = [
    "Perform a crisp, high-signal code review of this git diff.",
    focus ? `Extra focus: ${focus}` : "",
    "List only concrete bugs, security issues, edge cases, or missing tests (with file & line refs). Be concise.",
    "",
    "```diff",
    diffText,
    "```",
  ]
    .filter(Boolean)
    .join("\n");

  const agyRun = opts.runCommand ?? runHeadlessAgyCommand;
  const res = await agyRun([
    "agy",
    "-p",
    "--disable-slash-commands",
    "--print-timeout",
    "120s",
    "--model",
    reviewerModel,
    "--effort",
    "medium",
    prompt,
  ]);

  if (res.exitCode !== 0) {
    return {
      ok: false,
      reviewerModel,
      output: `Headless review failed (${(res.stderr || `exit ${res.exitCode}`).split("\n")[0]})`,
    };
  }

  return {
    ok: true,
    reviewerModel,
    output: redactSecrets(res.stdout.trim() || "(empty review response)"),
  };
}

/**
 * Ephemeral `/btw <question>` side-question runner:
 * Uses headless zero-tool `agy -p --model "Gemini Hydrogen" --effort low` fallback when
 * ACP `session/fork` is unavailable, keeping the active conversation history & prompt cache untouched.
 */
export async function runColdBtwQuestion(
  question: string,
  contextSummary: string,
  run?: CommandRunner,
  opts?: { auxiliaryModel?: string; quota?: FirstPartyQuotaSnapshot | null },
): Promise<{ ok: boolean; answer: string }> {
  const auxModel = resolveAuxiliaryModel({
    explicit: opts?.auxiliaryModel,
    configuredModel: loadTuiConfig().auxiliaryModel,
    quota: opts?.quota,
  });
  const prompt = [
    "Answer this ephemeral side-question concisely in 2-6 lines without invoking any tools.",
    contextSummary ? `Brief context:\n${redactSecrets(contextSummary).slice(0, 1200)}\n` : "",
    `Question: ${question}`,
  ]
    .filter(Boolean)
    .join("\n");

  const agyRun = run ?? runHeadlessAgyCommand;
  const res = await agyRun([
    "agy",
    "-p",
    "--disable-slash-commands",
    "--print-timeout",
    "60s",
    "--model",
    auxModel,
    "--effort",
    "low",
    prompt,
  ]);

  if (res.exitCode !== 0) {
    return {
      ok: false,
      answer: `Side-question failed: ${(res.stderr || `exit ${res.exitCode}`).split("\n")[0]}`,
    };
  }
  return { ok: true, answer: redactSecrets(res.stdout.trim() || "(no answer)") };
}

// ── Lightweight Background Job Registry (`/bg`) ──

export interface BackgroundJob {
  id: string;
  command: string;
  cwd: string;
  pid: number;
  startedAt: number;
  finishedAt?: number;
  exitCode?: number | null;
  status: "running" | "done" | "failed" | "stopped";
  tailLines: string[];
  kill: () => void;
}

export class BackgroundJobRegistry {
  private seq = 0;
  private jobs = new Map<string, BackgroundJob>();

  start(command: string, cwd: string, onUpdate?: (job: BackgroundJob) => void): BackgroundJob {
    const id = `bg-${++this.seq}`;
    const shell = Bun.which("bash") ?? Bun.which("zsh") ?? "/bin/sh";
    const proc = Bun.spawn([shell, "-c", command], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });

    const job: BackgroundJob = {
      id,
      command,
      cwd,
      pid: proc.pid,
      startedAt: Date.now(),
      status: "running",
      tailLines: [],
      kill: () => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        job.status = "stopped";
        job.finishedAt = Date.now();
        onUpdate?.(job);
      },
    };
    this.jobs.set(id, job);

    const drain = async (stream: ReadableStream<Uint8Array> | null) => {
      if (!stream) return;
      const reader = stream.getReader();
      const dec = new TextDecoder();
      let buf = "";
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n");
          buf = parts.pop() ?? "";
          for (const line of parts) {
            if (line.trim()) {
              job.tailLines.push(redactSecrets(line));
              if (job.tailLines.length > 25) job.tailLines.shift();
            }
          }
        }
        if (buf.trim()) {
          job.tailLines.push(redactSecrets(buf.trim()));
          if (job.tailLines.length > 25) job.tailLines.shift();
        }
      } catch {
        // stream closed
      }
    };

    void drain(proc.stdout as ReadableStream<Uint8Array>);
    void drain(proc.stderr as ReadableStream<Uint8Array>);

    proc.exited.then((code) => {
      if (job.status === "running") {
        job.exitCode = code;
        job.finishedAt = Date.now();
        job.status = code === 0 ? "done" : "failed";
        onUpdate?.(job);
      }
    });

    return job;
  }

  list(): BackgroundJob[] {
    return [...this.jobs.values()];
  }

  stop(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status !== "running") return false;
    job.kill();
    return true;
  }

  stopAll(): void {
    for (const job of this.jobs.values()) {
      if (job.status === "running") job.kill();
    }
  }
}
