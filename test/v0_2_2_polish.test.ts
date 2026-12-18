import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { TELEGRAM_BOT_COMMANDS } from "../src/remote/telegram.js";
import { applyQuotaAutopilotCommand } from "../src/store/quotaAutopilot.js";
import { applySkillCommand } from "../src/store/skillInstaller.js";
import { auditSkill, lintSkill } from "../src/store/skillsHygiene.js";

const REPO_ROOT = join(import.meta.dir, "..");
const OPTIONAL_ROOT = join(REPO_ROOT, "optional-skills");

describe("v0.2.2 Polish & Ergonomics Regressions", () => {
  test("applySkillCommand defaults to agy-discoverable workspace scope when cwd is provided and supports --scope global", async () => {
    const root = mkdtempSync(join(tmpdir(), "aeolus-v022-skill-"));
    const profileDir = join(root, "profile");
    const cwd = join(root, "workspace");
    const homeDir = join(root, "home");

    try {
      const wsRes = await applySkillCommand("install music-curator", {
        dir: profileDir,
        cwd,
        homeDir,
        optionalDir: OPTIONAL_ROOT,
      });
      expect(wsRes.ok).toBe(true);
      expect(existsSync(join(cwd, ".agents", "skills", "music-curator", "SKILL.md"))).toBe(true);
      expect(
        existsSync(join(cwd, ".agents", "skills", "music-curator", "references", "playbook.md")),
      ).toBe(true);

      const globalRes = await applySkillCommand("install static-publish --scope global", {
        dir: profileDir,
        cwd,
        homeDir,
        optionalDir: OPTIONAL_ROOT,
      });
      expect(globalRes.ok).toBe(true);
      expect(existsSync(join(homeDir, ".gemini", "config", "skills", "static-publish", "SKILL.md"))).toBe(true);

      const listRes = await applySkillCommand("list", { dir: profileDir, cwd, homeDir, optionalDir: OPTIONAL_ROOT });
      expect(listRes.message).toContain("music-curator");
      expect(listRes.message).toContain("static-publish");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("aeolus-agent skill reflects shipped v0.2.2 capabilities and remains lint-clean Grade A", () => {
    const agentSkillDir = join(REPO_ROOT, "plugins", "aeolus-guard", "skills", "aeolus-agent");
    const skillMd = readFileSync(join(agentSkillDir, "SKILL.md"), "utf8");
    expect(skillMd).not.toContain("are proposals at the source baseline");
    expect(skillMd).toContain("/work");
    expect(skillMd).toContain("aeolus skill catalog");

    const lint = lintSkill(agentSkillDir);
    expect(lint.ok).toBe(true);
    expect(lint.issues).toEqual([]);
    const audit = auditSkill(agentSkillDir);
    expect(audit.grade).toBe("A");
    expect(audit.findings).toEqual([]);
  });

  test("TELEGRAM_BOT_COMMANDS registers /work and /skill within Telegram 100-command ceiling", () => {
    const names = TELEGRAM_BOT_COMMANDS.map((c) => c.command);
    expect(names).toContain("work");
    expect(names).toContain("skill");
    expect(names.length).toBeLessThanOrEqual(100);
    expect(new Set(names).size).toBe(names.length);
  });

  test("/quota reserve supports tonight/tomorrow mobile shorthand with profile timezone while preserving explicit date guard", () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-v022-quota-"));
    try {
      writeFileSync(join(dir, "presence.json"), JSON.stringify({ timezone: "America/New_York" }), "utf8");
      const nowMs = Date.parse("2026-12-18T18:00:00Z"); // 2026-12-18 13:00 EST

      // Ambiguous omission still blocked
      const ambiguous = applyQuotaAutopilotCommand("reserve gemini 60 20:00-23:00 America/New_York", {
        dir,
        nowMs,
      });
      expect(ambiguous.ok).toBe(false);

      // Mobile shorthand `tonight` resolves profile timezone + explicit date
      const tonight = applyQuotaAutopilotCommand("reserve gemini 60 20:00-23:00 tonight", {
        dir,
        nowMs,
      });
      expect(tonight.ok).toBe(true);
      expect(tonight.mutated).toBe(true);
      expect(tonight.message).toContain("2026-12-18");
      expect(tonight.message).toContain("America/New_York");

      // `tomorrow` advances local date by 1 day
      const tomorrow = applyQuotaAutopilotCommand("reserve gemini 55 09:00-12:00 tomorrow", {
        dir,
        nowMs,
      });
      expect(tomorrow.ok).toBe(true);
      expect(tomorrow.message).toContain("2026-12-19");
      expect(tomorrow.message).toContain("America/New_York");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Mobile PWA renders Work ledger chip/tile/sheet with valid inline JavaScript syntax", () => {
    const html = buildMobileAppHtml();
    expect(html).toContain('data-sheet="work"');
    expect(html).toContain("loadWorkSheet");
    expect(html).toContain('fetch("/api/work"');

    const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThan(0);
    for (const match of scriptMatches) {
      const js = match[1]?.trim() ?? "";
      if (!js) continue;
      // Verify syntactically valid JavaScript (catches regex/template escape regressions immediately)
      expect(() => new Function(js)).not.toThrow();
    }
  });
});
