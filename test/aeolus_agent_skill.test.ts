import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { auditSkill, lintSkill, parseSkillFrontmatter } from "../src/store/skillsHygiene.js";

const root = join(import.meta.dir, "..", "plugins", "aeolus-guard", "skills", "aeolus-agent");

test("the bundled Aeolus operations skill passes the harness's own checks", () => {
  const lint = lintSkill(root);
  expect(lint.issues).toEqual([]);
  expect(lint.ok).toBe(true);
  const audit = auditSkill(root);
  expect(audit.findings).toEqual([]);
  expect(audit.grade).toBe("A");
});

test("the agent guide and its drill-downs travel together", () => {
  const guide = readFileSync(join(root, "SKILL.md"), "utf8");
  const { frontmatter, body } = parseSkillFrontmatter(guide);
  expect(frontmatter.name).toBe("aeolus-agent");
  for (const leaf of ["operations.md", "development.md"]) {
    const link = `references/${leaf}`;
    expect(body).toContain(link);
    expect(readFileSync(join(root, link), "utf8").trim().length).toBeGreaterThan(0);
  }
});
