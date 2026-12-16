import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLUGIN_DIR = join(REPO_ROOT, "plugins", "aeolus-guard");
const READ_GUARD = join(PLUGIN_DIR, "hooks", "read_guard.py");
const CONTEXT_GOV = join(PLUGIN_DIR, "hooks", "context_governor.py");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-guard-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function runHook(
  script: string,
  payload: Record<string, unknown>,
  envExtra?: Record<string, string>
): Record<string, unknown> {
  const isolatedHome = envExtra?.HOME ?? makeTempDir();
  const proc = Bun.spawnSync(["python3", script], {
    cwd: PLUGIN_DIR,
    stdin: new TextEncoder().encode(JSON.stringify(payload)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, HOME: isolatedHome, ...envExtra },
  });
  expect(proc.exitCode).toBe(0);
  const out = new TextDecoder().decode(proc.stdout).trim();
  return JSON.parse(out || "{}");
}

describe("aeolus-guard read_guard.py", () => {
  test("passes small files untouched", () => {
    const dir = makeTempDir();
    const small = join(dir, "small.ts");
    writeFileSync(small, Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n"));

    const res = runHook(READ_GUARD, {
      toolCall: { id: "t1", name: "read_file", args: { Path: small } },
    });
    expect(res).toEqual({});
  });

  test("caps unbounded read_file on large file to 220 lines", () => {
    const dir = makeTempDir();
    const big = join(dir, "big.ts");
    writeFileSync(big, Array.from({ length: 650 }, (_, i) => `export const x${i} = "${"a".repeat(40)}";`).join("\n"));

    const res = runHook(READ_GUARD, {
      toolCall: { id: "t2", name: "read_file", args: { Path: big } },
    });
    expect(res.decision).toBe("allow");
    expect(res.overwrite).toEqual({ StartLine: 1, EndLine: 220 });
    expect(String(res.reason)).toContain("capped unbounded read");
  });

  test("caps oversized explicit read span (>400 lines) while preserving StartLine", () => {
    const dir = makeTempDir();
    const big = join(dir, "huge.py");
    writeFileSync(big, Array.from({ length: 900 }, (_, i) => `val_${i} = ${i}`).join("\n"));

    const res = runHook(READ_GUARD, {
      toolCall: { id: "t3", name: "read_file", args: { Path: big, StartLine: 100, EndLine: 850 } },
    });
    expect(res.decision).toBe("allow");
    expect(res.overwrite).toEqual({ EndLine: 499 });
  });

  test("skips images, ByteOffset continuations, and missing files", () => {
    const dir = makeTempDir();
    const img = join(dir, "sprite.png");
    writeFileSync(img, Buffer.alloc(40000, 1));
    const big = join(dir, "big.txt");
    writeFileSync(big, Array.from({ length: 600 }, (_, i) => `row ${i}`).join("\n"));

    expect(
      runHook(READ_GUARD, { toolCall: { id: "t4", name: "read_file", args: { Path: img } } })
    ).toEqual({});
    expect(
      runHook(READ_GUARD, {
        toolCall: { id: "t5", name: "read_file", args: { Path: big, ByteOffset: 46080 } },
      })
    ).toEqual({});
    expect(
      runHook(READ_GUARD, {
        toolCall: { id: "t6", name: "read_file", args: { Path: join(dir, "nope.ts") } },
      })
    ).toEqual({});
  });
});

describe("aeolus-guard context_governor.py", () => {
  function writeTranscript(
    dir: string,
    opts: { stepIndex: number; inputTokens: number; cacheReadTokens: number; ageSeconds: number }
  ): string {
    const path = join(dir, "transcript.jsonl");
    const ts = new Date(Date.now() - opts.ageSeconds * 1000).toISOString();
    const entry = {
      step_index: opts.stepIndex,
      type: "PLANNER_RESPONSE",
      input_tokens: opts.inputTokens,
      cache_read_tokens: opts.cacheReadTokens,
      created_at: ts,
      model: "gemini-4-neon-high",
    };
    writeFileSync(path, JSON.stringify(entry) + "\n");
    return path;
  }

  test("ignores follow-up invocations (invocationNum > 0)", () => {
    const dir = makeTempDir();
    const transcript = writeTranscript(dir, {
      stepIndex: 50,
      inputTokens: 10000,
      cacheReadTokens: 250000,
      ageSeconds: 600,
    });
    const res = runHook(CONTEXT_GOV, {
      conversationId: "conv-1",
      invocationNum: 2,
      transcriptPath: transcript,
      artifactDirectoryPath: dir,
    });
    expect(res).toEqual({});
  });

  test("fires zero-token cold-cache banner once and dedupes repeat on same step", () => {
    const dir = makeTempDir();
    const transcript = writeTranscript(dir, {
      stepIndex: 42,
      inputTokens: 5000,
      cacheReadTokens: 130000,
      ageSeconds: 420,
    });
    const payload = {
      conversationId: "conv-cold",
      invocationNum: 0,
      transcriptPath: transcript,
      artifactDirectoryPath: dir,
    };

    const first = runHook(CONTEXT_GOV, payload) as any;
    expect(first.injectSteps).toHaveLength(1);
    expect(first.injectSteps[0].systemMessage.systemMessage).toBe("");
    expect(first.injectSteps[0].systemMessage.metadata.user_markdown).toContain("Prompt cache is **cold**");

    // Same step_index -> deduped
    const second = runHook(CONTEXT_GOV, payload);
    expect(second).toEqual({});
  });

  test("fires hard-pin banner (opt-in model nudge), then resets after /compact", () => {
    const dir = makeTempDir();
    const transcript = writeTranscript(dir, {
      stepIndex: 99,
      inputTokens: 6000,
      cacheReadTokens: 250000,
      ageSeconds: 30,
    });
    const payload = {
      conversationId: "conv-hard",
      invocationNum: 0,
      transcriptPath: transcript,
      artifactDirectoryPath: dir,
    };

    // Default config: user-facing hard-pin banner only (model-facing nudge is opt-in)
    const hardDefault = runHook(CONTEXT_GOV, payload) as any;
    expect(hardDefault.injectSteps).toHaveLength(1);
    expect(hardDefault.injectSteps[0].systemMessage.systemMessage).toBe("");
    expect(hardDefault.injectSteps[0].systemMessage.metadata.user_markdown).toContain("hard pin");

    // Opt-in injectModelNudgeOnHardPin: true emits terse model-facing nudge too
    const dir2 = makeTempDir();
    const cfgPath2 = join(dir2, "token-guard.json");
    writeFileSync(cfgPath2, JSON.stringify({ injectModelNudgeOnHardPin: true }), "utf8");
    const transcript2 = writeTranscript(dir2, {
      stepIndex: 99,
      inputTokens: 6000,
      cacheReadTokens: 250000,
      ageSeconds: 30,
    });
    const hardNudge = runHook(
      CONTEXT_GOV,
      {
        conversationId: "conv-hard-nudge",
        invocationNum: 0,
        transcriptPath: transcript2,
        artifactDirectoryPath: dir2,
      },
      { AEOLUS_GUARD_CONFIG: cfgPath2 },
    ) as any;
    expect(hardNudge.injectSteps).toHaveLength(1);
    expect(hardNudge.injectSteps[0].systemMessage.systemMessage).toContain("[aeolus-guard]");
    expect(hardNudge.injectSteps[0].systemMessage.metadata.user_markdown).toContain("hard pin");

    // Simulate /compact dropping context to 28k -> clears saved alert level
    writeTranscript(dir, {
      stepIndex: 105,
      inputTokens: 28000,
      cacheReadTokens: 0,
      ageSeconds: 10,
    });
    expect(runHook(CONTEXT_GOV, payload)).toEqual({});

    // Grow back over soft pin (170k) -> fires cleanly again!
    writeTranscript(dir, {
      stepIndex: 140,
      inputTokens: 5000,
      cacheReadTokens: 165000,
      ageSeconds: 20,
    });
    const soft = runHook(CONTEXT_GOV, payload) as any;
    expect(soft.injectSteps).toHaveLength(1);
    expect(soft.injectSteps[0].systemMessage.systemMessage).toBe("");
    expect(soft.injectSteps[0].systemMessage.metadata.user_markdown).toContain("soft pin");
  });
});

describe("aeolus-guard plugin validation", () => {
  test("passes plugin manifest/hook integrity checks (and agy plugin validate --strict when agy is installed)", () => {
    const manifest = JSON.parse(readFileSync(join(PLUGIN_DIR, "plugin.json"), "utf8")) as {
      name?: string;
      version?: string;
    };
    expect(manifest.name).toBe("aeolus-guard");
    expect(typeof manifest.version).toBe("string");

    const hooksRoot = JSON.parse(
      readFileSync(join(PLUGIN_DIR, "hooks.json"), "utf8"),
    ) as Record<string, Record<string, unknown>>;
    const hooksCfg = hooksRoot["aeolus-guard"] ?? {};
    expect(hooksCfg.PreToolUse).toBeDefined();
    expect(hooksCfg.PostToolUse).toBeDefined();
    expect(hooksCfg.PreInvocation).toBeDefined();
    expect(hooksCfg.Stop).toBeDefined();

    // Verify all bundled Python hooks compile cleanly with python3 (without dirtying __pycache__)
    const pyCompile = Bun.spawnSync(
      [
        "python3",
        "-B",
        "-m",
        "py_compile",
        join(PLUGIN_DIR, "hooks", "read_guard.py"),
        join(PLUGIN_DIR, "hooks", "security_guard.py"),
        join(PLUGIN_DIR, "hooks", "post_tool_guard.py"),
        join(PLUGIN_DIR, "hooks", "context_governor.py"),
        join(PLUGIN_DIR, "hooks", "verify_stop_guard.py"),
        join(PLUGIN_DIR, "hooks", "session_start_hook.py"),
        join(PLUGIN_DIR, "hooks", "post_invocation_hook.py"),
        join(PLUGIN_DIR, "hooks", "token_guard_config.py"),
      ],
      { stdout: "pipe", stderr: "pipe", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
    );
    expect(pyCompile.exitCode).toBe(0);

    // Run first-party `agy plugin validate --strict` whenever `agy` CLI is present
    if (Bun.which("agy")) {
      const proc = Bun.spawnSync(["agy", "plugin", "validate", "--strict", PLUGIN_DIR], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = new TextDecoder().decode(proc.stdout);
      const stderr = new TextDecoder().decode(proc.stderr);
      if (proc.exitCode !== 0) {
        throw new Error(`agy plugin validate failed:\n${stdout}\n${stderr}`);
      }
      expect(proc.exitCode).toBe(0);
    }
  });
});
