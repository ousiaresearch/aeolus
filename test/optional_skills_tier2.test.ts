import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  evaluateSkillEligibility,
  findOptionalPack,
  findOptionalSkill,
  loadOptionalSkillCatalog,
  resolveOptionalSkillDir,
} from "../src/store/optionalSkills.js";
import {
  applySkillCommand,
  installAuditedSkill,
  installOptionalPack,
  removeOptionalPack,
} from "../src/store/skillInstaller.js";
import { auditSkill, lintSkill, parseSkillFrontmatter } from "../src/store/skillsHygiene.js";

const OPTIONAL_ROOT = join(import.meta.dir, "..", "optional-skills");

const EXPECTED_PACKS = [
  "apple",
  "gamedev",
  "linux-ops",
  "personal-studio",
  "research-pro",
] as const;

const EXPECTED_SKILLS = [
  "apple-imessage",
  "apple-notes",
  "apple-reminders",
  "arxiv-papers",
  "data-wrangler",
  "docker-compose-ops",
  "godot-craft",
  "music-curator",
  "release-captain",
  "static-publish",
  "systemd-service",
  "web-arcade",
] as const;

describe("Tier 2 Optional Skills Catalog & Hygiene", () => {
  test("catalog.json matches the exact 5 packs and 12 skill directories with zero orphans", () => {
    const catalog = loadOptionalSkillCatalog(OPTIONAL_ROOT);
    expect(catalog.version).toBe(1);
    expect(catalog.packs.map((p) => p.id).sort()).toEqual([...EXPECTED_PACKS].sort());
    expect(catalog.skills.map((s) => s.id).sort()).toEqual([...EXPECTED_SKILLS].sort());

    // Confirm on-disk directories match catalog entries 1:1
    const diskSkillDirs: string[] = [];
    for (const packDir of readdirSync(OPTIONAL_ROOT)) {
      const packPath = join(OPTIONAL_ROOT, packDir);
      if (!statSync(packPath).isDirectory()) continue;
      for (const skillDir of readdirSync(packPath)) {
        const skillPath = join(packPath, skillDir);
        if (statSync(skillPath).isDirectory()) {
          diskSkillDirs.push(`${packDir}/${skillDir}`);
        }
      }
    }
    expect(diskSkillDirs.sort()).toEqual(catalog.skills.map((s) => s.path).sort());
  });

  test("every Tier 2 optional skill passes lintSkill cleanly, auditSkill Grade A, and includes a deep companion playbook", () => {
    const catalog = loadOptionalSkillCatalog(OPTIONAL_ROOT);
    for (const entry of catalog.skills) {
      const dir = resolveOptionalSkillDir(entry, catalog);
      expect(existsSync(join(dir, "SKILL.md")), `Missing SKILL.md for ${entry.id}`).toBe(true);

      const lint = lintSkill(dir);
      expect(lint.ok, `lintSkill failed for ${entry.id}: ${JSON.stringify(lint.issues)}`).toBe(true);
      expect(lint.issues, `lintSkill issues for ${entry.id}`).toEqual([]);
      expect(lint.estimatedTokens).toBeLessThanOrEqual(3000);

      const audit = auditSkill(dir);
      expect(audit.findings, `auditSkill findings for ${entry.id}`).toEqual([]);
      expect(audit.grade, `auditSkill grade for ${entry.id}`).toBe("A");

      const skillMd = readFileSync(join(dir, "SKILL.md"), "utf8");
      const { frontmatter, body } = parseSkillFrontmatter(skillMd);
      expect(frontmatter.name).toBe(entry.id);
      expect(frontmatter.author).toBe("Ousia Research");
      expect(skillMd.length).toBeGreaterThanOrEqual(7000);
      expect(body).toContain("./references/playbook.md");

      const playbookPath = join(dir, "references", "playbook.md");
      expect(existsSync(playbookPath), `Missing playbook.md for ${entry.id}`).toBe(true);
      expect(readFileSync(playbookPath, "utf8").trim().length).toBeGreaterThanOrEqual(5000);
    }
  });
});

describe("Tier 2 OS/Binary Eligibility Gating & Pack Lifecycle", () => {
  test("gates macOS Apple skills on Linux and Linux systemd skills on macOS deterministically", () => {
    const catalog = loadOptionalSkillCatalog(OPTIONAL_ROOT);
    const appleNotes = findOptionalSkill("apple-notes", catalog)!.entry;
    const systemd = findOptionalSkill("systemd-service", catalog)!.entry;
    const docker = findOptionalSkill("docker-compose-ops", catalog)!.entry;

    const appleOnLinux = evaluateSkillEligibility(appleNotes, {
      platform: "linux",
      hasBin: () => false,
    });
    expect(appleOnLinux.eligible).toBe(false);
    expect(appleOnLinux.platformOk).toBe(false);

    const appleOnMacWithOsascript = evaluateSkillEligibility(appleNotes, {
      platform: "darwin",
      hasBin: (b) => b === "osascript",
    });
    expect(appleOnMacWithOsascript.eligible).toBe(true);

    const systemdOnMac = evaluateSkillEligibility(systemd, {
      platform: "darwin",
      hasBin: () => true,
    });
    expect(systemdOnMac.eligible).toBe(false);
    expect(systemdOnMac.platformOk).toBe(false);

    const dockerWithoutBin = evaluateSkillEligibility(docker, {
      platform: "linux",
      hasBin: () => false,
    });
    expect(dockerWithoutBin.eligible).toBe(false);
    expect(dockerWithoutBin.binsOk).toBe(false);
    expect(dockerWithoutBin.missingBins).toEqual(["docker"]);
  });

  test("installAuditedSkill respects OS gating, copies companion references, and honors --force", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-tier2-inst-"));
    try {
      const blocked = await installAuditedSkill("apple-notes", {
        dir,
        optionalDir: OPTIONAL_ROOT,
        platform: "linux",
        hasBin: () => false,
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("gated on this host");

      const forced = await installAuditedSkill("apple-notes", {
        dir,
        optionalDir: OPTIONAL_ROOT,
        platform: "linux",
        hasBin: () => false,
        force: true,
      });
      expect(forced.ok).toBe(true);
      expect(forced.source).toBe("optional");
      expect(forced.audit?.grade).toBe("A");
      expect(existsSync(join(forced.installedPath!, "SKILL.md"))).toBe(true);
      expect(existsSync(join(forced.installedPath!, "references", "playbook.md"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("installOptionalPack and removeOptionalPack handle eligible vs skipped skills cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-tier2-pack-"));
    try {
      const packRes = await installOptionalPack("linux-ops", {
        dir,
        optionalDir: OPTIONAL_ROOT,
        platform: "linux",
        hasBin: (bin) => bin === "systemctl", // docker absent
      });
      expect(packRes.ok).toBe(true);
      expect(packRes.installed.map((s) => s.id)).toEqual(["systemd-service"]);
      expect(packRes.skipped.map((s) => s.id)).toEqual(["docker-compose-ops"]);

      const rmRes = removeOptionalPack("linux-ops", {
        dir,
        optionalDir: OPTIONAL_ROOT,
      });
      expect(rmRes.ok).toBe(true);
      expect(rmRes.removed).toEqual(["systemd-service"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("applySkillCommand catalog hides ineligible skills by default and shows all with --all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-tier2-cmd-"));
    try {
      const envOpts = {
        dir,
        optionalDir: OPTIONAL_ROOT,
        platform: "linux" as NodeJS.Platform,
        hasBin: (b: string) => b === "systemctl",
      };

      const filtered = await applySkillCommand("catalog", envOpts);
      expect(filtered.ok).toBe(true);
      expect(filtered.message).toContain("systemd-service");
      expect(filtered.message).not.toContain("apple-notes");
      expect(filtered.message).toContain("--all");

      const all = await applySkillCommand("catalog --all", envOpts);
      expect(all.ok).toBe(true);
      expect(all.message).toContain("apple-notes");
      expect(all.message).toContain("docker-compose-ops");

      const packInstall = await applySkillCommand("install pack:gamedev", envOpts);
      expect(packInstall.ok).toBe(true);
      expect(packInstall.mutated).toBe(true);
      expect(packInstall.message).toContain("godot-craft");
      expect(packInstall.message).toContain("web-arcade");

      const listAfter = await applySkillCommand("list", envOpts);
      expect(listAfter.message).toContain("godot-craft");
      expect(listAfter.message).toContain("web-arcade");

      const packRm = await applySkillCommand("rm pack:gamedev", envOpts);
      expect(packRm.ok).toBe(true);
      expect(packRm.mutated).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("supports OpenClaw-style git:owner/repo[@ref] remote shorthand with fail-closed audit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-tier2-git-"));
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(
        `---\nname: sample-remote\ndescription: A clean remote skill fetched via git shorthand for testing.\n---\n\n# Sample Remote\n\nFollow the verified checklist carefully.\n`,
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const res = await installAuditedSkill("git:ousiaresearch/demo-skills/sample-remote@v1.2.0", {
        dir,
        optionalDir: OPTIONAL_ROOT,
        fetchFn: mockFetch,
      });
      expect(res.ok).toBe(true);
      expect(requestedUrls[0]).toBe(
        "https://raw.githubusercontent.com/ousiaresearch/demo-skills/v1.2.0/sample-remote/SKILL.md",
      );
      expect(res.audit?.grade).toBe("A");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("findOptionalPack resolves all 5 packs cleanly", () => {
    const catalog = loadOptionalSkillCatalog(OPTIONAL_ROOT);
    for (const packId of EXPECTED_PACKS) {
      const found = findOptionalPack(packId, catalog);
      expect(found, `Pack ${packId} missing`).not.toBeNull();
      expect(found!.skills.length).toBeGreaterThanOrEqual(2);
    }
  });
});
