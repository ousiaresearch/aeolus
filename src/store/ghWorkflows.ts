import { redactSecrets } from "./redact.js";

export interface GhPrSummary {
  number: number;
  title: string;
  state: string;
  headRefName: string;
  url: string;
  isDraft?: boolean;
}

export interface GhCiCheck {
  name: string;
  state: string;
  bucket?: string;
  link?: string;
}

export interface GhCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export type GhRunner = (args: string[], cwd: string) => Promise<GhCommandResult>;

async function defaultGhRunner(args: string[], cwd: string): Promise<GhCommandResult> {
  try {
    const proc = Bun.spawn(["gh", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: code === 0, stdout, stderr };
  } catch (err) {
    return {
      ok: false,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listOpenPullRequests(
  cwd: string,
  runner: GhRunner = defaultGhRunner,
): Promise<{ ok: boolean; prs: GhPrSummary[]; error?: string }> {
  const res = await runner(
    ["pr", "list", "--limit", "10", "--json", "number,title,state,headRefName,url,isDraft"],
    cwd,
  );
  if (!res.ok) return { ok: false, prs: [], error: res.stderr.trim() || "gh pr list failed" };
  try {
    const parsed = JSON.parse(res.stdout) as GhPrSummary[];
    return { ok: true, prs: Array.isArray(parsed) ? parsed : [] };
  } catch {
    return { ok: false, prs: [], error: "Invalid JSON from gh pr list" };
  }
}

export async function getPrChecksStatus(
  cwd: string,
  prRef?: string,
  runner: GhRunner = defaultGhRunner,
): Promise<{ ok: boolean; checks: GhCiCheck[]; failing: GhCiCheck[]; raw: string; error?: string }> {
  const args = ["pr", "checks"];
  if (prRef && prRef.trim()) args.push(prRef.trim());
  args.push("--json", "name,state,bucket,link");
  const res = await runner(args, cwd);
  const raw = res.stdout.trim() || res.stderr.trim();
  try {
    const parsed = JSON.parse(res.stdout) as GhCiCheck[];
    if (Array.isArray(parsed)) {
      const failing = parsed.filter((c) =>
        /fail|error|cancel|timed_out/i.test(`${c.bucket ?? ""} ${c.state ?? ""}`),
      );
      return { ok: true, checks: parsed, failing, raw };
    }
  } catch {
    // fall through to plain text report
  }
  return {
    ok: res.ok,
    checks: [],
    failing: [],
    raw: redactSecrets(raw).slice(0, 2000),
    ...(res.ok ? {} : { error: res.stderr.trim() || "gh pr checks failed" }),
  };
}

export function buildPrCreatePrompt(titleOrFocus?: string): string {
  return [
    "[GitHub PR Workflow — /pr create]",
    "Inspect `git status`, `git log main..HEAD --oneline`, and `git diff main...HEAD --stat`.",
    "Draft a crisp pull request title and concise summary with verification results, then create the PR via `gh pr create` (ask before pushing if branch has no upstream).",
    titleOrFocus?.trim() ? `Requested focus/title: ${titleOrFocus.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildPrReviewPrompt(prNumber: string, focus?: string): string {
  return [
    `[GitHub PR Review — /pr review #${prNumber}]`,
    `Inspect PR #${prNumber} using \`gh pr view ${prNumber}\` and \`gh pr diff ${prNumber}\`.`,
    "Identify concrete bugs, regressions, security issues, and missing tests with file/line citations. Do NOT post external PR comments without explicit approval.",
    focus?.trim() ? `Focus: ${focus.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildCiFixPrompt(checks: GhCiCheck[], rawSummary: string): string {
  const failLines =
    checks.length > 0
      ? checks.map((c) => `- ${c.name}: ${c.state}${c.link ? ` (${c.link})` : ""}`).join("\n")
      : rawSummary.slice(0, 1200);
  return [
    "[GitHub CI Auto-Fix Workflow — /ci fix]",
    "The following CI checks are failing on the current PR/branch:",
    failLines,
    "",
    "Fetch the failing run logs (`gh run view --log-failed`), diagnose the root cause, apply a minimal fix, and verify locally with the project's test/typecheck suite.",
  ].join("\n");
}

export function formatPrListSummary(prs: GhPrSummary[]): string {
  if (prs.length === 0) return "No open pull requests in this repository.";
  return [
    `**Open Pull Requests (${prs.length})**`,
    ...prs.map(
      (pr) =>
        `- #${pr.number}${pr.isDraft ? " [DRAFT]" : ""} **${pr.title}** (\`${pr.headRefName}\`) — ${pr.url}`,
    ),
  ].join("\n");
}

export function formatCiChecksSummary(checks: GhCiCheck[], rawFallback: string): string {
  if (checks.length === 0) {
    return rawFallback || "No CI checks reported for the current branch.";
  }
  const failing = checks.filter((c) => /fail|error|cancel/i.test(`${c.bucket ?? ""} ${c.state ?? ""}`));
  const pending = checks.filter((c) => /pending|queued|in_progress/i.test(`${c.bucket ?? ""} ${c.state ?? ""}`));
  const passed = checks.length - failing.length - pending.length;
  return [
    `**CI Checks** — ✅ ${passed} passed · ⏳ ${pending.length} pending · ✖ ${failing.length} failing`,
    ...checks.slice(0, 15).map((c) => {
      const icon = /fail|error|cancel/i.test(`${c.bucket ?? ""} ${c.state ?? ""}`)
        ? "✖"
        : /pending|queued|in_progress/i.test(`${c.bucket ?? ""} ${c.state ?? ""}`)
          ? "⏳"
          : "✅";
      return `- ${icon} \`${c.name}\` (${c.state})`;
    }),
  ].join("\n");
}
