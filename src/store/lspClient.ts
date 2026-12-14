import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export interface LspDiagnostic {
  file: string;
  line: number;
  col: number;
  severity: "error" | "warning" | "info";
  code?: string;
  message: string;
  source: string;
}

export interface LspDiagnosticsReport {
  tool: string;
  ok: boolean;
  diagnostics: LspDiagnostic[];
  durationMs: number;
  summary: string;
}

export function parseTscDiagnostics(output: string, cwd: string): LspDiagnostic[] {
  const out: LspDiagnostic[] = [];
  const re = /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/;
  for (const line of output.split("\n")) {
    const m = line.trim().match(re);
    if (!m) continue;
    out.push({
      file: relative(cwd, resolve(cwd, m[1]!)) || m[1]!,
      line: Number.parseInt(m[2]!, 10),
      col: Number.parseInt(m[3]!, 10),
      severity: m[4] === "warning" ? "warning" : "error",
      code: m[5],
      message: m[6]!.trim(),
      source: "tsc",
    });
  }
  return out;
}

export function parsePyrightJson(output: string, cwd: string): LspDiagnostic[] {
  try {
    const parsed = JSON.parse(output) as {
      generalDiagnostics?: Array<{
        file?: string;
        severity?: string;
        message?: string;
        rule?: string;
        range?: { start?: { line?: number; character?: number } };
      }>;
    };
    return (parsed.generalDiagnostics ?? []).map((d) => ({
      file: d.file ? relative(cwd, d.file) || d.file : "unknown",
      line: (d.range?.start?.line ?? 0) + 1,
      col: (d.range?.start?.character ?? 0) + 1,
      severity: d.severity === "warning" ? "warning" : d.severity === "information" ? "info" : "error",
      code: d.rule,
      message: String(d.message ?? "").trim(),
      source: "pyright",
    }));
  } catch {
    return [];
  }
}

export function parseGoVetDiagnostics(output: string, cwd: string): LspDiagnostic[] {
  const out: LspDiagnostic[] = [];
  const re = /^(.+?\.go):(\d+):(\d+):\s+(.+)$/;
  for (const line of output.split("\n")) {
    const m = line.trim().match(re);
    if (!m) continue;
    out.push({
      file: relative(cwd, resolve(cwd, m[1]!)) || m[1]!,
      line: Number.parseInt(m[2]!, 10),
      col: Number.parseInt(m[3]!, 10),
      severity: "error",
      message: m[4]!.trim(),
      source: "go vet",
    });
  }
  return out;
}

/**
 * Runs real project-wide or file-filtered compiler/LSP diagnostics (`tsc`, `pyright`, `go vet`, `cargo check`)
 * with zero third-party API calls and returns structured diagnostics.
 */
export async function runLspDiagnostics(
  cwd: string,
  targetFile?: string,
  opts?: { timeoutMs?: number },
): Promise<LspDiagnosticsReport> {
  const started = Date.now();
  const timeoutMs = opts?.timeoutMs ?? 20_000;
  let tool = "none";
  let cmd: string[] | null = null;

  if (existsSync(join(cwd, "tsconfig.json"))) {
    tool = "tsc";
    cmd = ["bunx", "tsc", "--noEmit", "--pretty", "false"];
  } else if (
    existsSync(join(cwd, "pyrightconfig.json")) ||
    existsSync(join(cwd, "pyproject.toml"))
  ) {
    tool = "pyright";
    cmd = ["pyright", "--outputjson"];
  } else if (existsSync(join(cwd, "go.mod"))) {
    tool = "go vet";
    cmd = ["go", "vet", "./..."];
  } else if (existsSync(join(cwd, "Cargo.toml"))) {
    tool = "cargo check";
    cmd = ["cargo", "check", "--message-format=short"];
  }

  if (!cmd) {
    return {
      tool: "none",
      ok: true,
      diagnostics: [],
      durationMs: Date.now() - started,
      summary: "No TypeScript/Python/Go/Rust diagnostic toolchain detected in workspace.",
    };
  }

  try {
    const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, timeoutMs);
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);
    const combined = `${stdout}\n${stderr}`;

    let diagnostics: LspDiagnostic[] = [];
    if (tool === "tsc") diagnostics = parseTscDiagnostics(combined, cwd);
    else if (tool === "pyright") diagnostics = parsePyrightJson(stdout, cwd);
    else if (tool === "go vet") diagnostics = parseGoVetDiagnostics(combined, cwd);
    else {
      for (const line of combined.split("\n")) {
        const m = line.match(/^(.+?):(\d+):(\d+):\s+(error|warning):\s+(.+)$/);
        if (m) {
          diagnostics.push({
            file: relative(cwd, resolve(cwd, m[1]!)) || m[1]!,
            line: Number.parseInt(m[2]!, 10),
            col: Number.parseInt(m[3]!, 10),
            severity: m[4] === "warning" ? "warning" : "error",
            message: m[5]!.trim(),
            source: tool,
          });
        }
      }
    }

    if (targetFile && targetFile.trim()) {
      const needle = targetFile.trim().toLowerCase();
      diagnostics = diagnostics.filter((d) => d.file.toLowerCase().includes(needle));
    }

    const errors = diagnostics.filter((d) => d.severity === "error").length;
    const warnings = diagnostics.filter((d) => d.severity === "warning").length;
    const ok = exitCode === 0 && errors === 0;
    return {
      tool,
      ok,
      diagnostics,
      durationMs: Date.now() - started,
      summary: ok
        ? `${tool}: 0 errors${warnings > 0 ? `, ${warnings} warning(s)` : ""} (${Date.now() - started}ms)`
        : `${tool}: ${errors} error(s), ${warnings} warning(s) (${Date.now() - started}ms)`,
    };
  } catch (err) {
    return {
      tool,
      ok: false,
      diagnostics: [],
      durationMs: Date.now() - started,
      summary: `${tool} unavailable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function formatLspReport(report: LspDiagnosticsReport): string {
  const lines = [`**LSP / Type Diagnostics (${report.tool})** — ${report.summary}`];
  for (const d of report.diagnostics.slice(0, 20)) {
    const icon = d.severity === "error" ? "✖" : d.severity === "warning" ? "⚠" : "ℹ";
    lines.push(
      `- ${icon} \`${d.file}:${d.line}:${d.col}\`${d.code ? ` [${d.code}]` : ""}: ${d.message}`,
    );
  }
  if (report.diagnostics.length > 20) {
    lines.push(`… (+${report.diagnostics.length - 20} more diagnostic(s))`);
  }
  return lines.join("\n");
}
