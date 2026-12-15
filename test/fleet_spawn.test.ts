import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRemoteConfig, loadTelegramBotToken, saveRemoteConfig } from "../src/remote/remoteConfig.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { loadTuiConfig } from "../src/store/discovery.js";
import {
  allocateNextFleetPort,
  formatFleetSummary,
  listFleetProfiles,
  setFleetAgentPaused,
  spawnFleetAgent,
} from "../src/store/fleet.js";
import { isOnboardingActive, readOnboardingState } from "../src/store/onboarding.js";
import { resolveProfilePaths } from "../src/store/profile.js";

const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-fleet-home-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("aeolus spawn & multi-agent fleet", () => {
  test("spawns isolated specialists with collision-free ports, inherited allowlist, smart defaults & First-Breath", async () => {
    const homeDir = makeTempHome();
    const workspace = join(homeDir, "work");
    mkdirSync(workspace, { recursive: true });

    // Seed default profile with port 8787 and allowlisted owner
    const defPaths = resolveProfilePaths({ homeDir });
    mkdirSync(defPaths.aeolusDir, { recursive: true });
    writeFileSync(
      join(defPaths.aeolusDir, "IDENTITY.md"),
      "# IDENTITY.md\n- Name: Helios\n- Sigil: ☀\n",
      "utf-8",
    );
    saveRemoteConfig(
      {
        webPort: 8787,
        telegramAllowedUsers: ["99887766"],
      },
      defPaths.remoteConfigPath,
    );

    expect(allocateNextFleetPort({ homeDir })).toBe(8788);

    // 1. Spawn companion "samantha" -> auto-gets port 8788 & inherits owner Telegram user ID
    const s1 = await spawnFleetAgent({
      agentType: "companion",
      name: "samantha",
      cwd: workspace,
      telegramToken: "123456:TEST_SAMANTHA_TOKEN",
      homeDir,
    });
    expect(s1.ok).toBe(true);
    expect(s1.profile).toBe("samantha");
    expect(s1.webPort).toBe(8788);
    expect(s1.inheritedAllowUsers).toEqual(["99887766"]);
    expect(s1.telegramConfigured).toBe(true);

    const samPaths = resolveProfilePaths({ profile: "samantha", homeDir });
    expect(isOnboardingActive(samPaths.aeolusDir)).toBe(true);
    expect(readOnboardingState(samPaths.aeolusDir)?.agentType).toBe("companion");
    expect(loadTelegramBotToken(samPaths.telegramTokenPath)).toBe("123456:TEST_SAMANTHA_TOKEN");
    expect(loadRemoteConfig(samPaths.remoteConfigPath).webPort).toBe(8788);
    expect(loadRemoteConfig(samPaths.remoteConfigPath).telegramAllowedUsers).toEqual(["99887766"]);
    expect(loadTuiConfig(join(samPaths.aeolusDir, "config.json")).approvalGuardianMode).toBe("smart");

    // Refuses to clobber existing profile without --force
    const dup = await spawnFleetAgent({
      agentType: "companion",
      name: "samantha",
      cwd: workspace,
      homeDir,
    });
    expect(dup.ok).toBe(false);
    expect(dup.message).toContain("already exists");

    // 2. Spawn ops "sentinel" with --start (mocked daemon installer) -> auto-gets port 8789
    let installedProfile: string | undefined;
    let installedPort: number | undefined;
    const s2 = await spawnFleetAgent({
      agentType: "ops",
      name: "sentinel",
      cwd: workspace,
      installDaemon: true,
      homeDir,
      installDaemonFn: async (opts) => {
        installedProfile = opts.profile;
        installedPort = opts.port;
        return { ok: true, message: "installed", plistPath: "/tmp/mock.service" };
      },
    });
    expect(s2.ok).toBe(true);
    expect(s2.webPort).toBe(8789);
    expect(s2.daemonInstalled).toBe(true);
    expect(installedProfile).toBe("sentinel");
    expect(installedPort).toBe(8789);

    // Rejects unknown agent type cleanly
    const bad = await spawnFleetAgent({
      agentType: "nonexistent_wizard",
      cwd: workspace,
      homeDir,
    });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain("Unknown agent type");

    // 3. Fleet discovery & summary report
    const fleet = listFleetProfiles({ homeDir, cwd: workspace });
    expect(fleet.map((a) => a.profile)).toEqual(["default", "samantha", "sentinel"]);
    expect(fleet[0]!.identityName).toBe("Helios");
    expect(fleet[0]!.identitySigil).toBe("☀");
    expect(fleet[1]!.agentType).toBe("companion");
    expect(fleet[1]!.onboardingStatus).toBe("active");
    expect(fleet[2]!.agentType).toBe("ops");

    // 4. Profile-scoped ESTOP isolation
    const pauseRes = setFleetAgentPaused("samantha", true, { homeDir });
    expect(pauseRes.ok).toBe(true);
    const afterPause = listFleetProfiles({ homeDir, cwd: workspace });
    expect(afterPause.find((a) => a.profile === "samantha")?.estopActive).toBe(true);
    expect(afterPause.find((a) => a.profile === "sentinel")?.estopActive).toBe(false);
    expect(afterPause.find((a) => a.profile === "default")?.estopActive).toBe(false);

    const summary = formatFleetSummary(afterPause);
    expect(summary).toContain("Helios");
    expect(summary).toContain("samantha");
    expect(summary).toContain("sentinel");
    expect(summary).toContain("ESTOP");

    const unpauseRes = setFleetAgentPaused("samantha", false, { homeDir });
    expect(unpauseRes.ok).toBe(true);
    expect(existsSync(samPaths.estopPath)).toBe(false);
    // Keep unused readFileSync sanity check clean
    expect(readFileSync(join(defPaths.aeolusDir, "IDENTITY.md"), "utf-8")).toContain("Helios");
  });

  test("CLI arg parser routes `aeolus spawn` and `aeolus fleet` with flags cleanly", () => {
    const p1 = parseCliArgs(
      ["spawn", "companion", "samantha", "--port", "8799", "--start"],
      process.cwd(),
      { stdinIsTTY: true },
    );
    expect(p1.command).toBe("spawn");
    expect(p1.subArgs).toEqual(["companion", "samantha", "--port", "8799", "--start"]);

    const p2 = parseCliArgs(["fleet", "pause", "samantha"], process.cwd(), { stdinIsTTY: true });
    expect(p2.command).toBe("fleet");
    expect(p2.subArgs).toEqual(["pause", "samantha"]);
  });
});
