import { describe, expect, test } from "bun:test";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildLaunchdPlistXml,
  buildSystemdUnitFile,
  readDaemonLogs,
  rotateLogFile,
} from "../src/remote/daemon.js";
import {
  applyProfileEnv,
  extractProfileFromArgv,
  parseProfileName,
  resolveProfilePaths,
} from "../src/store/profile.js";

describe("Bucket 3 — --profile <name> isolation & daemon log rotation", () => {
  test("validates profile names and rejects path traversal", () => {
    expect(parseProfileName(undefined)).toBeUndefined();
    expect(parseProfileName("")).toBeUndefined();
    expect(parseProfileName("default")).toBeUndefined();
    expect(parseProfileName("DEFAULT")).toBeUndefined();
    expect(parseProfileName("work")).toBe("work");
    expect(parseProfileName("vps-prod_01.a")).toBe("vps-prod_01.a");

    expect(() => parseProfileName("../escape")).toThrow();
    expect(() => parseProfileName("foo/bar")).toThrow();
    expect(() => parseProfileName("bad space")).toThrow();
    expect(() => parseProfileName("-starts-with-dash")).toThrow();
  });

  test("extracts --profile before -- and resolves scoped paths & daemon identifiers", () => {
    expect(extractProfileFromArgv(["--profile", "ops", "daemon", "status"])).toBe("ops");
    expect(extractProfileFromArgv(["daemon", "status", "--profile=research"])).toBe("research");
    expect(extractProfileFromArgv(["-p", "--", "--profile", "ignored"])).toBeUndefined();

    const def = resolveProfilePaths({ homeDir: "/fake/home" });
    expect(def.profile).toBeUndefined();
    expect(def.aeolusDir).toBe("/fake/home/.gemini/aeolus");
    expect(def.launchdLabel).toBe("com.aeolus.remote");
    expect(def.systemdServiceName).toBe("aeolus-remote.service");

    const scoped = resolveProfilePaths({ profile: "vps.ops", homeDir: "/fake/home" });
    expect(scoped.profile).toBe("vps.ops");
    expect(scoped.aeolusDir).toBe("/fake/home/.gemini/aeolus/profiles/vps.ops");
    expect(scoped.launchdLabel).toBe("com.aeolus.remote.vps-ops");
    expect(scoped.systemdServiceName).toBe("aeolus-remote-vps-ops.service");
    expect(scoped.stdoutLog).toBe("/fake/home/.gemini/aeolus/profiles/vps.ops/logs/remote.log");
  });

  test("applyProfileEnv populates child hook env vars for named profiles", () => {
    const env: Record<string, string | undefined> = {};
    const resolved = applyProfileEnv("staging", env);
    expect(env.AEOLUS_PROFILE).toBe("staging");
    expect(env.AEOLUS_HOME).toBe(resolved.aeolusDir);
    expect(env.AEOLUS_GUARD_CONFIG).toBe(resolved.guardConfigPath);
    expect(env.AEOLUS_VERIFY_LEDGER_PATH).toBe(resolved.verifyLedgerPath);
  });

  test("Python aeolus-guard token_guard_config.py respects AEOLUS_HOME", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-py-prof-"));
    try {
      const hookDir = join(import.meta.dir, "..", "plugins", "aeolus-guard", "hooks");
      const proc = Bun.spawnSync(
        [
          "python3",
          "-c",
          `import sys; sys.path.insert(0, ${JSON.stringify(hookDir)}); import token_guard_config as t; print(t.config_path()); print(t.guardrail_state_path({}))`,
        ],
        {
          env: { ...process.env, AEOLUS_HOME: tmp, AEOLUS_GUARD_CONFIG: "" },
        },
      );
      expect(proc.exitCode).toBe(0);
      const lines = proc.stdout.toString("utf8").trim().split("\n");
      expect(lines[0]).toBe(join(tmp, "token-guard.json"));
      expect(lines[1]).toBe(join(tmp, ".guardrail_state.json"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("generates profile-scoped launchd plist & systemd unit files", () => {
    const plist = buildLaunchdPlistXml({
      profile: "work",
      homeDir: "/fake/home",
      execPrefix: ["/usr/local/bin/aeolus"],
      bunBin: "/usr/bin/bun",
      entryScript: "/app/src/index.tsx",
      cwd: "/srv/work",
      port: 8788,
      host: "127.0.0.1",
      tunnelMode: "cloudflared-named",
      withWeb: true,
      withTelegram: true,
    });
    expect(plist).toContain("<string>com.aeolus.remote.work</string>");
    expect(plist).toContain("<string>--profile</string>");
    expect(plist).toContain("<string>work</string>");
    expect(plist).toContain("<key>AEOLUS_PROFILE</key>");
    expect(plist).toContain("/fake/home/.gemini/aeolus/profiles/work/logs/remote.log");

    const unit = buildSystemdUnitFile({
      profile: "work",
      homeDir: "/fake/home",
      execPrefix: ["/usr/local/bin/aeolus"],
      bunBin: "/usr/bin/bun",
      entryScript: "/app/src/index.tsx",
      cwd: "/srv/work",
      port: 8788,
      host: "127.0.0.1",
      tunnelMode: "cloudflared-named",
      withWeb: true,
      withTelegram: true,
    });
    expect(unit).toContain("Description=Aeolus Remote Hub [profile: work]");
    expect(unit).toContain('Environment="AEOLUS_PROFILE=work"');
    expect(unit).toContain('Environment="AEOLUS_HOME=/fake/home/.gemini/aeolus/profiles/work"');
    expect(unit).toContain("ExecStart=/usr/local/bin/aeolus --profile work remote --daemon-child");
    expect(unit).toContain("StandardOutput=append:/fake/home/.gemini/aeolus/profiles/work/logs/remote.log");
  });

  test("rotateLogFile rotates rename-mode & copyTruncate-mode preserving open O_APPEND fd", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-logrot-"));
    try {
      const logPath = join(tmp, "remote.log");
      // Below threshold: no rotation
      writeFileSync(logPath, "small\n", "utf8");
      expect(rotateLogFile(logPath, { maxBytes: 1024, maxFiles: 2 }).rotated).toBe(false);

      // Rename mode across 3 rotations with maxFiles=2 caps at .1 and .2
      writeFileSync(logPath, "A".repeat(1200), "utf8");
      expect(rotateLogFile(logPath, { maxBytes: 1024, maxFiles: 2, copyTruncate: false }).rotated).toBe(true);
      expect(existsSync(logPath)).toBe(false);
      expect(readFileSync(`${logPath}.1`, "utf8").startsWith("AAA")).toBe(true);

      writeFileSync(logPath, "B".repeat(1200), "utf8");
      expect(rotateLogFile(logPath, { maxBytes: 1024, maxFiles: 2, copyTruncate: false }).rotated).toBe(true);
      expect(readFileSync(`${logPath}.1`, "utf8").startsWith("BBB")).toBe(true);
      expect(readFileSync(`${logPath}.2`, "utf8").startsWith("AAA")).toBe(true);

      writeFileSync(logPath, "C".repeat(1200), "utf8");
      expect(rotateLogFile(logPath, { maxBytes: 1024, maxFiles: 2, copyTruncate: false }).rotated).toBe(true);
      expect(existsSync(`${logPath}.3`)).toBe(false);
      expect(readFileSync(`${logPath}.1`, "utf8").startsWith("CCC")).toBe(true);
      expect(readFileSync(`${logPath}.2`, "utf8").startsWith("BBB")).toBe(true);

      // Copy-truncate mode with an open O_APPEND file descriptor (simulates launchd / systemd)
      const fd = openSync(logPath, "a");
      try {
        writeSync(fd, "D".repeat(1200));
        const res = rotateLogFile(logPath, { maxBytes: 1024, maxFiles: 2, copyTruncate: true });
        expect(res.rotated).toBe(true);
        expect(statSync(logPath).size).toBe(0);
        expect(readFileSync(`${logPath}.1`, "utf8").startsWith("DDD")).toBe(true);

        // Supervisor continues writing to same fd -> lands at offset 0 of active logPath!
        writeSync(fd, "after-rotate-line\n");
        expect(readFileSync(logPath, "utf8")).toBe("after-rotate-line\n");
      } finally {
        closeSync(fd);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("readDaemonLogs reads only bounded tail window on large log files", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-logtail-"));
    try {
      const logPath = join(tmp, "remote.log");
      const errPath = join(tmp, "remote.err.log");
      // Write ~350 KiB of lines
      const chunk = "0123456789abcdef".repeat(6) + "\n"; // ~97 bytes
      writeFileSync(logPath, chunk.repeat(3600) + "FINAL_SENTINEL_LINE_1\nFINAL_SENTINEL_LINE_2\n", "utf8");
      const out = readDaemonLogs(5, logPath, errPath);
      expect(out).toContain("FINAL_SENTINEL_LINE_1");
      expect(out).toContain("FINAL_SENTINEL_LINE_2");
      expect(out.split("\n").length).toBeLessThanOrEqual(7);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
