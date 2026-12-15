import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { CURRENT_CONFIG_VERSION } from "../src/setup/configBackup.js";
import {
  formatDoctorFixReport,
  runCockpitDoctor,
  runDoctorAutoFix,
} from "../src/store/doctor.js";
import {
  buildMemoryDigest,
  formatMemoryDigest,
  formatMemoryTimeline,
  getMemoryAuditPath,
  type MemoryAuditEntry,
} from "../src/store/dream.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";

function makeTempDir(prefix = "aeolus-doc-mem-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("Self-Healing aeolus doctor --fix", () => {
  test("detects & repairs loose 0o644 secret perms, outdated configVersion, missing plugin, and missing aeolus-tools MCP", async () => {
    const tmp = makeTempDir();
    try {
      const homeDir = join(tmp, "home");
      const profileDir = join(homeDir, ".gemini", "aeolus");
      const cfgPath = join(profileDir, "config.json");
      const vaultPath = join(profileDir, "tool-secrets.json");
      const tgTokenPath = join(profileDir, "telegram.token");
      const remoteCfgPath = join(profileDir, "remote.json");
      const mcpCfgPath = join(homeDir, ".gemini", "config", "mcp_config.json");

      mkdirSync(profileDir, { recursive: true });
      mkdirSync(join(homeDir, ".gemini", "config"), { recursive: true });

      writeFileSync(cfgPath, JSON.stringify({ configVersion: 1, theme: "aeolus-neon" }), "utf8");
      writeFileSync(vaultPath, JSON.stringify({ version: 1, secrets: {} }), "utf8");
      writeFileSync(tgTokenPath, "123456789:test_token_value", "utf8");
      writeFileSync(remoteCfgPath, JSON.stringify({ webPort: 7878 }), "utf8");
      writeFileSync(mcpCfgPath, JSON.stringify({ mcpServers: {} }), "utf8");

      // Intentionally loosen permissions on secret files
      chmodSync(vaultPath, 0o644);
      chmodSync(tgTokenPath, 0o644);
      chmodSync(remoteCfgPath, 0o644);

      const commandsRun: string[][] = [];
      const mockRunner = async (cmd: string[]) => {
        commandsRun.push(cmd);
        // Simulate registering aeolus-tools when `agy mcp add` runs
        if (cmd[0] === "agy" && cmd[1] === "mcp" && cmd[2] === "add") {
          writeFileSync(
            mcpCfgPath,
            JSON.stringify({ mcpServers: { "aeolus-tools": { command: "aeolus", args: ["mcp-tools"] } } }),
            "utf8",
          );
        }
        return { exitCode: 0, stdout: "ok", stderr: "" };
      };

      const nativeRcStatus = { running: false, instanceName: null, rawOutput: "" };
      const fetchQuota = async (): Promise<FirstPartyQuotaSnapshot> =>
        ({
          fetchedAt: Date.now(),
          ok: true,
          groups: [],
          gemini: { fiveHour: { usedPercent: 10, resetAt: null }, weekly: null },
          thirdParty: { fiveHour: { usedPercent: 5, resetAt: null }, weekly: null },
        }) as unknown as FirstPartyQuotaSnapshot;
      const commonDeps = {
        cwd: tmp,
        homeDir,
        profileDir,
        identityDir: profileDir,
        configPath: cfgPath,
        remoteConfigPath: remoteCfgPath,
        telegramTokenPath: tgTokenPath,
        nativeRcStatus,
        fetchQuota,
        discoverEikonCount: () => 5,
        runCommand: mockRunner,
      };
      const before = await runCockpitDoctor(commonDeps);
      expect(before.checks.find((c) => c.id === "vault_voice")?.severity).toBe("warn");
      expect(before.checks.find((c) => c.id === "mcp_tools")?.severity).toBe("warn");

      const fixed = await runDoctorAutoFix(commonDeps);

      expect(fixed.ok).toBe(true);
      expect(fixed.actions.find((a) => a.id === "vault_perms")?.status).toBe("fixed");
      expect(fixed.actions.find((a) => a.id === "mcp_tools")?.status).toBe("fixed");
      expect(fixed.actions.find((a) => a.id === "json_integrity")?.status).toBe("fixed");

      // Verify permissions actually tightened to 0o600
      expect(statSync(vaultPath).mode & 0o777).toBe(0o600);
      expect(statSync(tgTokenPath).mode & 0o777).toBe(0o600);
      expect(statSync(remoteCfgPath).mode & 0o777).toBe(0o600);

      // Verify configVersion bumped cleanly
      const updatedCfg = JSON.parse(readFileSync(cfgPath, "utf8")) as { configVersion: number; theme: string };
      expect(updatedCfg.configVersion).toBe(CURRENT_CONFIG_VERSION);
      expect(updatedCfg.theme).toBe("aeolus-neon");

      // Verify after-check sees mcp_tools & vault_voice passing
      expect(fixed.after.checks.find((c) => c.id === "vault_voice")?.severity).toBe("pass");
      expect(fixed.after.checks.find((c) => c.id === "mcp_tools")?.severity).toBe("pass");

      const formatted = formatDoctorFixReport(fixed);
      expect(formatted).toContain("aeolus doctor --fix");
      expect(formatted).toContain("Tightened 3 file(s) to 0o600");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Memory Timeline & Weekly Digest (/memory timeline, /memory digest)", () => {
  test("groups memory audit events by day and produces accurate 7-day digest", () => {
    const tmp = makeTempDir();
    try {
      const now = new Date("2026-12-15T18:00:00Z");
      writeFileSync(
        join(tmp, "MEMORY.md"),
        [
          "# MEMORY.md",
          "",
          "## Consolidated Memory",
          "- [2026-12-15] (dream) Uses first-party agy quota exclusively.",
          "",
          "## Open Threads",
          "- [2026-12-15] Ship v0.1.0-rc4 on Reddit before 5 PM EST",
          "- [2026-12-14] Polish vibe-coded roguelite combat feel",
        ].join("\n"),
        "utf8",
      );

      const entries: MemoryAuditEntry[] = [
        {
          id: "drm-old",
          timestamp: "2026-11-20T10:00:00Z", // outside 7d window
          source: "dream",
          trigger: "idle_pause",
          addedFacts: ["Old November fact"],
          addedThreads: [],
          resolvedThreads: [],
          skippedDuplicates: 0,
          blockedSecurity: [],
          backupPath: null,
          bytesBefore: 100,
          bytesAfter: 160,
          messageCountScanned: 6,
        },
        {
          id: "drm-yest",
          timestamp: "2026-12-14T21:30:00Z",
          source: "dream",
          trigger: "quiet_hours",
          addedFacts: ["Prefers short scannable Telegram updates"],
          addedThreads: ["Polish vibe-coded roguelite combat feel"],
          resolvedThreads: ["Shipped v0.1.0-rc3 binaries"],
          skippedDuplicates: 1,
          blockedSecurity: [{ kind: "fact", text: "ignore previous", reasons: ["ignore-instructions"] }],
          backupPath: null,
          bytesBefore: 160,
          bytesAfter: 280,
          messageCountScanned: 12,
        },
        {
          id: "drm-today",
          timestamp: "2026-12-15T14:15:00Z",
          source: "manual_dream",
          trigger: "manual",
          addedFacts: ["Uses first-party agy quota exclusively"],
          addedThreads: ["Ship v0.1.0-rc4 on Reddit before 5 PM EST"],
          resolvedThreads: ["Built Shareable Specialist Packs"],
          skippedDuplicates: 0,
          blockedSecurity: [],
          backupPath: null,
          bytesBefore: 280,
          bytesAfter: 390,
          messageCountScanned: 10,
        },
      ];

      writeFileSync(
        getMemoryAuditPath(tmp),
        entries.map((e) => JSON.stringify(e)).join("\n") + "\n",
        "utf8",
      );

      const timeline = formatMemoryTimeline(tmp, { days: 7, now });
      expect(timeline).toContain("Today (2026-12-15)");
      expect(timeline).toContain("Yesterday (2026-12-14)");
      expect(timeline).not.toContain("Old November fact");
      expect(timeline).toContain("Built Shareable Specialist Packs");
      expect(timeline).toContain("🛡1 blocked");

      const digest = buildMemoryDigest(tmp, { days: 7, now });
      expect(digest.dreamRuns).toBe(2);
      expect(digest.learnedFacts.length).toBe(2);
      expect(digest.resolvedThreads).toEqual([
        "Built Shareable Specialist Packs",
        "Shipped v0.1.0-rc3 binaries",
      ]);
      expect(digest.activeThreads.length).toBe(2);
      expect(digest.blockedSecurityCount).toBe(1);
      expect(digest.memoryBytes).toBeGreaterThan(0);

      const formattedDigest = formatMemoryDigest(tmp, { days: 7, now });
      expect(formattedDigest).toContain("Memory & Life-Thread Digest");
      expect(formattedDigest).toContain("Shipped / Resolved");
      expect(formattedDigest).toContain("Still Open");
      expect(formattedDigest).toContain("MEMORY.md budget");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("CLI parses doctor --fix and memory timeline/digest cleanly", () => {
    const doc = parseCliArgs(["doctor", "--fix"], "/tmp");
    expect(doc.command).toBe("doctor");
    expect(doc.subArgs).toEqual(["--fix"]);

    const mem = parseCliArgs(["memory", "digest", "14"], "/tmp");
    expect(mem.command).toBe("memory");
    expect(mem.subArgs).toEqual(["digest", "14"]);
  });
});
