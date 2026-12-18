import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { auditSkill, lintSkill, parseSkillFrontmatter } from "../src/store/skillsHygiene.js";

const SKILLS_ROOT = join(import.meta.dir, "..", "plugins", "aeolus-guard", "skills");

const EXPECTED_CORE_SKILLS = [
  "aeolus-agent",
  "aeolus-audit",
  "aeolus-bench",
  "aeolus-browse",
  "aeolus-comms",
  "aeolus-connect",
  "aeolus-debug",
  "aeolus-digest",
  "aeolus-fleet",
  "aeolus-forge",
  "aeolus-memory",
  "aeolus-review",
  "aeolus-rhythm",
  "aeolus-scout",
  "aeolus-skillcraft",
  "aeolus-studio",
  "aeolus-watch",
  "embody",
] as const;

const PLAYBOOK_SKILLS = EXPECTED_CORE_SKILLS.filter(
  (name) => name !== "aeolus-agent" && name !== "embody",
);

describe("aeolus-guard 18-skill Core Pack", () => {
  test("contains the complete expected 18-skill inventory with no stray directories", () => {
    const actual = readdirSync(SKILLS_ROOT)
      .filter((entry) => !entry.startsWith(".") && statSync(join(SKILLS_ROOT, entry)).isDirectory())
      .sort();
    expect(actual).toEqual([...EXPECTED_CORE_SKILLS].sort());
  });

  test("every bundled skill passes lintSkill cleanly and auditSkill with Grade A", () => {
    for (const skillName of EXPECTED_CORE_SKILLS) {
      const dir = join(SKILLS_ROOT, skillName);
      const lint = lintSkill(dir);
      expect(lint.ok, `lintSkill failed for ${skillName}: ${JSON.stringify(lint.issues)}`).toBe(true);
      expect(lint.issues, `lintSkill issues for ${skillName}`).toEqual([]);
      expect(lint.estimatedTokens).toBeLessThanOrEqual(3000);

      const audit = auditSkill(dir);
      expect(audit.findings, `auditSkill findings for ${skillName}`).toEqual([]);
      expect(audit.grade, `auditSkill grade for ${skillName}`).toBe("A");
    }
  });

  test("all 16 new core skills are richly elaborated with linked companion playbooks", () => {
    for (const skillName of PLAYBOOK_SKILLS) {
      const dir = join(SKILLS_ROOT, skillName);
      const skillMd = readFileSync(join(dir, "SKILL.md"), "utf8");
      const { frontmatter, body } = parseSkillFrontmatter(skillMd);

      expect(frontmatter.name).toBe(skillName);
      expect(frontmatter.author).toBe("Ousia Research");
      expect(skillMd.length).toBeGreaterThanOrEqual(7000);
      expect(body).toContain("./references/playbook.md");

      const playbookPath = join(dir, "references", "playbook.md");
      expect(existsSync(playbookPath)).toBe(true);
      const playbook = readFileSync(playbookPath, "utf8");
      expect(playbook.trim().length).toBeGreaterThanOrEqual(5000);
    }
  });

  test("progressive-disclosure catalog (names + descriptions) stays lean across all 18 skills", () => {
    let catalogChars = 0;
    for (const skillName of EXPECTED_CORE_SKILLS) {
      const skillMd = readFileSync(join(SKILLS_ROOT, skillName, "SKILL.md"), "utf8");
      const { frontmatter } = parseSkillFrontmatter(skillMd);
      catalogChars += (frontmatter.name ?? "").length + (frontmatter.description ?? "").length + 8;
    }
    const estimatedCatalogTokens = Math.ceil(catalogChars / 4);
    expect(estimatedCatalogTokens).toBeLessThan(1500);
  });
});
