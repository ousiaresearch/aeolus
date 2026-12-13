import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export interface VerifyStepResult {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  outputTail: string;
}

export interface VerifyRunReport {
  cwd: string;
  ok: boolean;
  totalDurationMs: number;
  steps: VerifyStepResult[];
  ranAt: string;
}

export interface VerifyLedgerEntry {
  editedFiles: string[];
  lastEditAt: number;
  lastVerifyPassAt: number;
  lastVerifyCommand?: string;
}

export const VERIFY_LEDGER_PATH = join(AEOLUS_DIR, "verify-ledger.json");

export function resolveVerifyLedgerPath(): string {
  const override = process.env.AEOLUS_VERIFY_LEDGER_PATH?.trim();
  return override || VERIFY_LEDGER_PATH;
}

export function detectVerifyCommands(cwd: string): Array<{ name: string; command: string }> {
  const abs = resolve(cwd);
  const steps: Array<{ name: string; command: string }> = [];

  const pkgPath = join(abs, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        scripts?: Record<string, string>;
      };
      const hasBunLock = existsSync(join(abs, "bun.lock")) || existsSync(join(abs, "bun.lockb"));
      const runner = hasBunLock ? "bun" : "npm";
      if (pkg.scripts?.typecheck) {
        steps.push({ name: "typecheck", command: `${runner} run typecheck` });
      } else if (existsSync(join(abs, "tsconfig.json"))) {
        steps.push({
          name: "typecheck",
          command: hasBunLock ? "bunx tsc --noEmit" : "npx tsc --noEmit",
        });
      }
      if (pkg.scripts?.test) {
        steps.push({ name: "test", command: hasBunLock ? "bun test" : "npm test" });
      }
      if (pkg.scripts?.["validate:plugin"]) {
        steps.push({ name: "validate:plugin", command: `${runner} run validate:plugin` });
      }
      if (steps.length > 0) return steps;
    } catch {
      // fall through
    }
  }

  if (existsSync(join(abs, "pyproject.toml")) || existsSync(join(abs, "pytest.ini"))) {
    steps.push({ name: "pytest", command: "pytest -q" });
    return steps;
  }

  if (existsSync(join(abs, "Cargo.toml"))) {
    steps.push({ name: "cargo test", command: "cargo test --quiet" });
    return steps;
  }

  if (existsSync(join(abs, "go.mod"))) {
    steps.push({ name: "go test", command: "go test ./..." });
    return steps;
  }

  return steps;
}

export function recordVerifyLedgerPass(
  cwd: string,
  commandSummary: string,
  ledgerPath = resolveVerifyLedgerPath(),
): void {
  try {
    const absKey = resolve(cwd);
    let ledger: Record<string, VerifyLedgerEntry> = {};
    if (existsSync(ledgerPath)) {
      const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        ledger = parsed as Record<string, VerifyLedgerEntry>;
      }
    }
    const prev = ledger[absKey] ?? { editedFiles: [], lastEditAt: 0, lastVerifyPassAt: 0 };
    ledger[absKey] = {
      ...prev,
      editedFiles: [],
      lastVerifyPassAt: Date.now() / 1000,
      lastVerifyCommand: commandSummary.slice(0, 140),
    };
    mkdirSync(dirname(ledgerPath), { recursive: true });
    const tmp = `${ledgerPath}.tmp.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(ledger, null, 2) + "\n", "utf8");
    renameSync(tmp, ledgerPath);
  } catch {
    // non-fatal
  }
}

export function loadVerifyLedgerStatus(
  cwd: string,
  ledgerPath = resolveVerifyLedgerPath(),
): VerifyLedgerEntry | null {
  try {
    if (!existsSync(ledgerPath)) return null;
    const ledger = JSON.parse(readFileSync(ledgerPath, "utf8")) as Record<string, VerifyLedgerEntry>;
    return ledger[resolve(cwd)] ?? null;
  } catch {
    return null;
  }
}

/**
 * Runs zero-token local verification commands and updates the shared verify-on-stop ledger on pass.
 */
export async function runVerifySuite(
  cwd: string,
  customCommand?: string,
  ledgerPath = resolveVerifyLedgerPath(),
): Promise<VerifyRunReport> {
  const abs = resolve(cwd);
  const targets = customCommand?.trim()
    ? [{ name: "custom", command: customCommand.trim() }]
    : detectVerifyCommands(abs);

  const startedAll = Date.now();
  const steps: VerifyStepResult[] = [];

  if (targets.length === 0) {
    return {
      cwd: abs,
      ok: false,
      totalDurationMs: 0,
      steps: [
        {
          name: "detect",
          command: "",
          ok: false,
          exitCode: 1,
          durationMs: 0,
          outputTail:
            "No project verification script detected (package.json, pyproject.toml, Cargo.toml, go.mod). Pass a command: /verify <cmd>",
        },
      ],
      ranAt: new Date().toISOString(),
    };
  }

  let allOk = true;
  for (const t of targets) {
    const t0 = Date.now();
    const proc = Bun.spawn(["/bin/sh", "-c", t.command], {
      cwd: abs,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const combined = `${stdout}\n${stderr}`.trim();
    const lines = combined.split("\n").filter((l) => l.trim().length > 0);
    const tail = lines.slice(-16).join("\n");
    const ok = code === 0;
    if (!ok) allOk = false;
    steps.push({
      name: t.name,
      command: t.command,
      ok,
      exitCode: code,
      durationMs: Date.now() - t0,
      outputTail: tail || (ok ? "(passed)" : `(exit ${code})`),
    });
    if (!ok) break;
  }

  if (allOk) {
    recordVerifyLedgerPass(
      abs,
      steps.map((s) => s.command).join(" && "),
      ledgerPath,
    );
  }

  return {
    cwd: abs,
    ok: allOk,
    totalDurationMs: Date.now() - startedAll,
    steps,
    ranAt: new Date().toISOString(),
  };
}
