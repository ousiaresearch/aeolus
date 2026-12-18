import { describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { DiscordGateway } from "../src/remote/discord.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { saveSchedules, loadSchedules } from "../src/store/orchestration.js";
import { loadOptionalSkillCatalog } from "../src/store/optionalSkills.js";
import * as quotaAutopilotMod from "../src/store/quotaAutopilot.js";
const { applyQuotaAutopilotCommand } = quotaAutopilotMod;
import {
  getActiveReservation,
  loadReservationPolicy,
  saveTimedReservation,
} from "../src/store/reservations.js";
import { RunLedger, getRunLedgerPath } from "../src/store/runLedger.js";
import {
  applySkillCommand,
  installAuditedSkill,
} from "../src/store/skillInstaller.js";
import { applyWorkCommand, buildOwnerWorkView } from "../src/store/workView.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-v023-trackb-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTmpDirAsync<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-v023-trackb-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("v0.2.3 Track B — Work Ledger, Skill Installer, Surfaces Parity", () => {
  test("PWA loadWorkSheet reads data.work matching /api/work payload shape", async () => {
    await withTmpDirAsync(async (dir) => {
      const html = buildMobileAppHtml();
      const fnMatch = html.match(/async function loadWorkSheet\(sc\) \{[\s\S]*?\n  \}/);
      expect(fnMatch).not.toBeNull();
      expect(fnMatch![0]).toContain("data.work");

      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 5000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "19:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );
      const ledgerPath = getRunLedgerPath(dir);
      const ledger = new RunLedger(ledgerPath);
      try {
        const c = ledger.claimOccurrence({
          routineId: "daily-brief",
          slotUtc: "2026-12-18T18:00Z",
          owner: "local",
          profile: "ops",
          nowMs,
        });
        if (c.claimed) {
          ledger.completeOccurrence(c.occurrence.occurrenceKey, c.generation, {
            state: "held_quota",
            holdReason: "hold:5h",
            nextCheckAt: nowMs + 10 * 60_000,
            nowMs: nowMs + 100,
          });
        }
      } finally {
        ledger.close();
      }
      const view = buildOwnerWorkView({
        actorOwner: "local",
        owner: "local",
        profile: "ops",
        surface: "mobile",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(view.ok).toBe(true);
      if (!view.ok) return;

      const makeEl = () => {
        const el: Record<string, unknown> = {
          innerHTML: "",
          textContent: "",
          className: "",
          style: {},
          children: [] as Array<Record<string, unknown>>,
          appendChild(child: Record<string, unknown>) {
            (el.children as Array<Record<string, unknown>>).push(child);
            return child;
          },
        };
        return el;
      };
      const sc = makeEl();
      const notes: string[] = [];
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({ ok: true, work: view.snapshot, text: "rendered" }),
      });
      const escHtml = (s: unknown) => String(s ?? "");
      const runner = new Function(
        "fetch",
        "document",
        "escHtml",
        "appendSheetNote",
        `${fnMatch![0]}; return loadWorkSheet;`,
      );
      const loadWorkSheet = runner(
        mockFetch,
        { createElement: makeEl },
        escHtml,
        (_el: unknown, msg: string) => notes.push(msg),
      ) as (container: Record<string, unknown>) => Promise<void>;

      await loadWorkSheet(sc);
      const renderedChildren = JSON.stringify(sc.children);
      expect(String(sc.innerHTML)).toContain("ops");
      expect(renderedChildren).toContain("daily-brief");
      expect(renderedChildren).toContain("Active Reserve");
      expect(renderedChildren).toContain("50%");
      expect(notes.some((n) => n.includes("read-only"))).toBe(true);
      expect(notes.some((n) => n.includes("All clear"))).toBe(false);
    });
  });

  test("strict pool validation rejects unknown non-empty pools on release/cancel", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "19:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );

      for (const badPool of ["typoo", "3p", "unknown"]) {
        const w = applyWorkCommand(`release ${badPool}`, {
          actorOwner: "local",
          owner: "local",
          surface: "terminal",
          dir,
          nowMs,
        });
        expect(w.ok).toBe(false);
        expect(w.message).toMatch(/Unknown pool/i);

        const qRel = applyQuotaAutopilotCommand(`release ${badPool}`, { dir, nowMs });
        expect(qRel.ok).toBe(false);
        expect(qRel.message).toMatch(/Unknown pool/i);

        const qCan = applyQuotaAutopilotCommand(`cancel ${badPool}`, { dir, nowMs });
        expect(qCan.ok).toBe(false);
        expect(qCan.message).toMatch(/Unknown pool/i);
      }

      // Gemini reserve must remain untouched after all rejected typos
      expect(getActiveReservation(loadReservationPolicy({ dir }), "gemini", nowMs)).not.toBeNull();

      // Existing explicit alias `claude` -> `third_party` stays supported in quotaAutopilot
      const qAlias = applyQuotaAutopilotCommand("release claude", { dir, nowMs });
      expect(qAlias.ok).toBe(true);
      expect(getActiveReservation(loadReservationPolicy({ dir }), "gemini", nowMs)).not.toBeNull();

      // Exact valid pool `gemini` releases it
      const okRel = applyWorkCommand("release gemini", {
        actorOwner: "local",
        owner: "local",
        surface: "terminal",
        dir,
        nowMs,
      });
      expect(okRel.ok).toBe(true);
      expect(okRel.mutated).toBe(true);
      expect(getActiveReservation(loadReservationPolicy({ dir }), "gemini", nowMs)).toBeNull();
    });
  });

  test("/work help returns concise usage text instead of full status", () => {
    withTmpDir((dir) => {
      const res = applyWorkCommand("help", {
        actorOwner: "local",
        owner: "local",
        surface: "terminal",
        dir,
      });
      expect(res.ok).toBe(true);
      expect(res.snapshot).toBeUndefined();
      expect(res.message).toContain("/work inspect");
      expect(res.message).toContain("/work pause");
      expect(res.message).toContain("/work cancel");
      expect(res.message).toContain("/work release");
      expect(res.message).toContain("/work dismiss");
    });
  });

  test("/work pause/cancel enforce owner & profile isolation on schedules, missions, and occurrences", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const schedulesPath = join(dir, "schedules.json");
      saveSchedules(
        [
          {
            id: "sched-alice",
            name: "Alice Daily",
            cron: "0 9 * * *",
            prompt: "digest",
            cwd: dir,
            model: "gemini-2.5-pro",
            effort: "low",
            enabled: true,
            paused: false,
            createdAt: new Date(nowMs).toISOString(),
            lastRunAt: null,
            lastStatus: "idle",
            lastOutputPreview: "",
            owner: "alice",
            profile: "work",
          } as never,
        ],
        schedulesPath,
      );

      // Wrong owner cannot pause Alice's schedule
      const denySched = applyWorkCommand("pause sched-alice", {
        actorOwner: "bob",
        owner: "bob",
        profile: "default",
        surface: "terminal",
        dir,
        schedulesPath,
        nowMs,
      });
      expect(denySched.ok).toBe(false);
      expect(denySched.forbidden).toBe(true);
      expect(loadSchedules(schedulesPath)[0]?.paused).toBe(false);

      // Same owner, wrong profile cannot pause Alice's work schedule
      const denySchedProfile = applyWorkCommand("pause sched-alice", {
        actorOwner: "alice",
        owner: "alice",
        profile: "personal",
        surface: "terminal",
        dir,
        schedulesPath,
        nowMs,
      });
      expect(denySchedProfile.ok).toBe(false);
      expect(denySchedProfile.forbidden).toBe(true);
      expect(loadSchedules(schedulesPath)[0]?.paused).toBe(false);

      // Matching owner + profile succeeds
      const okSched = applyWorkCommand("pause sched-alice", {
        actorOwner: "alice",
        owner: "alice",
        profile: "work",
        surface: "terminal",
        dir,
        schedulesPath,
        nowMs,
      });
      expect(okSched.ok).toBe(true);
      expect(okSched.mutated).toBe(true);
      expect(loadSchedules(schedulesPath)[0]?.paused).toBe(true);

      // Mission with owner/profile metadata
      writeFileSync(
        join(dir, "missions.json"),
        JSON.stringify({
          version: 1,
          updatedAt: new Date(nowMs).toISOString(),
          missions: [
            {
              id: "mis_alice",
              title: "Alice Mission",
              goal: "Ship report",
              status: "active",
              maxSteps: 5,
              currentStep: 1,
              intervalMinutes: 5,
              nextStepAt: new Date(nowMs).toISOString(),
              consecutiveFailures: 0,
              plan: [],
              checkpoints: [],
              createdAt: new Date(nowMs).toISOString(),
              updatedAt: new Date(nowMs).toISOString(),
              owner: "alice",
              profile: "work",
            },
          ],
        }),
      );

      const denyPauseMission = applyWorkCommand("pause mis_alice", {
        actorOwner: "bob",
        owner: "bob",
        profile: "default",
        surface: "terminal",
        dir,
        nowMs,
      });
      expect(denyPauseMission.ok).toBe(false);
      expect(denyPauseMission.forbidden).toBe(true);

      const denyCancelMission = applyWorkCommand("cancel mis_alice", {
        actorOwner: "alice",
        owner: "alice",
        profile: "personal",
        surface: "terminal",
        dir,
        nowMs,
      });
      expect(denyCancelMission.ok).toBe(false);
      expect(denyCancelMission.forbidden).toBe(true);

      const okCancelMission = applyWorkCommand("cancel mis_alice", {
        actorOwner: "alice",
        owner: "alice",
        profile: "work",
        surface: "terminal",
        dir,
        nowMs,
      });
      expect(okCancelMission.ok).toBe(true);
      expect(okCancelMission.mutated).toBe(true);

      // Occurrence cancel/dismiss also reject wrong profile for same owner
      const ledgerPath = getRunLedgerPath(dir);
      const ledger = new RunLedger(ledgerPath);
      let occKey = "";
      try {
        const c = ledger.claimOccurrence({
          routineId: "work-sync",
          slotUtc: "2026-12-18T18:00Z",
          owner: "alice",
          profile: "work",
          nowMs,
        });
        if (!c.claimed) throw new Error("expected claim");
        occKey = c.occurrence.occurrenceKey;
      } finally {
        ledger.close();
      }
      const denyOccCancel = applyWorkCommand(`cancel ${occKey}`, {
        actorOwner: "alice",
        owner: "alice",
        profile: "personal",
        surface: "terminal",
        dir,
        ledgerPath,
        nowMs,
      });
      expect(denyOccCancel.ok).toBe(false);
      expect(denyOccCancel.forbidden).toBe(true);
      const denyOccDismiss = applyWorkCommand(`dismiss ${occKey}`, {
        actorOwner: "alice",
        owner: "alice",
        profile: "personal",
        surface: "terminal",
        dir,
        ledgerPath,
        nowMs,
      });
      expect(denyOccDismiss.ok).toBe(false);
      expect(denyOccDismiss.forbidden).toBe(true);
    });
  });

  test("/skill rm --scope global removes only global copy and leaves workspace intact", async () => {
    await withTmpDirAsync(async (root) => {
      const dir = join(root, "profile");
      const cwd = join(root, "workspace");
      const homeDir = join(root, "home");
      const srcDir = join(root, "demo-src");
      mkdirSync(srcDir, { recursive: true });
      writeFileSync(
        join(srcDir, "SKILL.md"),
        "---\nname: demo-skill\ndescription: Clean test skill for scope removal.\n---\n\n# Demo\n\nFollow steps.\n",
      );

      const wsInstall = await installAuditedSkill(srcDir, { scope: "workspace", dir, cwd, homeDir });
      const glInstall = await installAuditedSkill(srcDir, { scope: "global", dir, cwd, homeDir });
      expect(wsInstall.ok).toBe(true);
      expect(glInstall.ok).toBe(true);
      expect(existsSync(wsInstall.installedPath!)).toBe(true);
      expect(existsSync(glInstall.installedPath!)).toBe(true);

      const rmRes = await applySkillCommand("rm demo-skill --scope global", {
        dir,
        cwd,
        homeDir,
      });
      expect(rmRes.ok).toBe(true);
      expect(rmRes.mutated).toBe(true);
      expect(existsSync(glInstall.installedPath!)).toBe(false);
      expect(existsSync(wsInstall.installedPath!)).toBe(true);
    });
  });

  test("remote skill fetch blocks redirect SSRF, caps redirects, enforces 128 KB stream cap, and replaces atomically", async () => {
    await withTmpDirAsync(async (dir) => {
      // 1. SSRF redirect to link-local metadata IP blocked
      let callCount = 0;
      let sawManualRedirect = false;
      const ssrfRes = await installAuditedSkill("https://example.com/skills/demo/SKILL.md", {
        dir,
        scope: "profile",
        fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
          callCount += 1;
          sawManualRedirect = init?.redirect === "manual";
          return new Response("", {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data/" },
          });
        }) as unknown as typeof fetch,
      });
      expect(ssrfRes.ok).toBe(false);
      expect(sawManualRedirect).toBe(true);
      expect(callCount).toBe(1);
      expect(ssrfRes.error).toMatch(/Blocked unsafe redirect/i);

      // 2. Excessive redirect hops blocked after max 3
      let hops = 0;
      const loopRes = await installAuditedSkill("https://example.com/skills/loop/SKILL.md", {
        dir,
        scope: "profile",
        fetchFn: (async () => {
          hops += 1;
          return new Response("", {
            status: 302,
            headers: { location: `https://example.com/skills/loop-${hops}/SKILL.md` },
          });
        }) as unknown as typeof fetch,
      });
      expect(loopRes.ok).toBe(false);
      expect(loopRes.error).toMatch(/Too many redirects/i);
      expect(hops).toBe(4);

      // 3. Streaming 128 KB byte cap cancels oversized stream without buffering all
      let cancelled = false;
      const chunk = new Uint8Array(64 * 1024).fill(65);
      let emitted = 0;
      const bigStream = new ReadableStream<Uint8Array>({
        pull(controller) {
          emitted += 1;
          controller.enqueue(chunk);
          if (emitted >= 5) controller.close();
        },
        cancel() {
          cancelled = true;
        },
      });
      const bigRes = await installAuditedSkill("https://example.com/skills/huge/SKILL.md", {
        dir,
        scope: "profile",
        fetchFn: (async () => new Response(bigStream, { status: 200 })) as unknown as typeof fetch,
      });
      expect(bigRes.ok).toBe(false);
      expect(bigRes.error).toMatch(/128 KB/i);
      expect(cancelled).toBe(true);

      // 4. Atomic overwrite keeps v1 on failure and swaps cleanly on success
      const v1Md = "---\nname: atomic-skill\ndescription: First version.\n---\n\n# V1\n";
      const v2Md = "---\nname: atomic-skill\ndescription: Second version.\n---\n\n# V2\n";
      const r1 = await installAuditedSkill("https://example.com/skills/atomic-skill/SKILL.md", {
        dir,
        scope: "profile",
        fetchFn: (async () => new Response(v1Md, { status: 200 })) as unknown as typeof fetch,
      });
      expect(r1.ok).toBe(true);
      const r2 = await installAuditedSkill("https://example.com/skills/atomic-skill/SKILL.md", {
        dir,
        scope: "profile",
        fetchFn: (async () => new Response(v2Md, { status: 200 })) as unknown as typeof fetch,
      });
      expect(r2.ok).toBe(true);
      expect(readFileSync(join(r2.installedPath!, "SKILL.md"), "utf8")).toContain("# V2");
      const siblings = readdirSync(join(dir, "skills"));
      expect(siblings.some((n) => n.includes(".tmp.") || n.includes(".bak."))).toBe(false);
    });
  });

  test("loadOptionalSkillCatalog logs malformed catalog.json instead of failing silently", () => {
    withTmpDir((dir) => {
      writeFileSync(join(dir, "catalog.json"), "{ not valid json");
      const warns: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warns.push(args.map(String).join(" "));
      };
      try {
        const cat = loadOptionalSkillCatalog(dir);
        expect(cat.packs).toEqual([]);
        expect(cat.skills).toEqual([]);
      } finally {
        console.warn = origWarn;
      }
      expect(warns.length).toBe(1);
      expect(warns[0]).toContain("catalog.json");
    });
  });

  test("Discord /quota passes live quota and /skill enforces DM guard for mutations", async () => {
    await withTmpDirAsync(async (dir) => {
      const sent: string[] = [];
      const geminiGroup = {
        name: "Gemini",
        pool: "gemini" as const,
        fiveHour: {
          id: "gemini-5h",
          name: "Gemini 5h",
          window: "5h",
          remainingFraction: 0.42,
          remainingPct: 42,
          valid: true,
        },
        weekly: {
          id: "gemini-weekly",
          name: "Gemini Weekly",
          window: "weekly",
          remainingFraction: 0.65,
          remainingPct: 65,
          valid: true,
        },
        buckets: [],
      };
      const liveQuota = {
        fetchedAt: Date.now(),
        groups: [geminiGroup],
        gemini: geminiGroup,
      };
      const fakeBridge = {
        getSnapshot: () => ({
          cwd: dir,
          quota: liveQuota,
        }),
        getOnboardingDir: () => dir,
        isBusy: () => false,
      } as unknown as RemoteAcpBridge;

      const gw = new DiscordGateway({
        token: "test-token",
        bridge: fakeBridge,
        allowedUsers: ["u1"],
        dir,
        api: (async (
          method: string,
          _path: string,
          opts?: { body?: Record<string, unknown> },
        ) => {
          if (method === "POST" && opts?.body && "content" in opts.body) {
            sent.push(String(opts.body.content));
          }
          return { ok: true, status: 200, data: {} };
        }) as unknown as ConstructorParameters<typeof DiscordGateway>[0]["api"],
      });

      const quotaSpy = spyOn(quotaAutopilotMod, "applyQuotaAutopilotCommand");
      try {
        const handledQuota = await gw.handleCommand("ch-1", "/quota preview", true);
        expect(handledQuota).toBe(true);
        expect(quotaSpy).toHaveBeenCalledTimes(1);
        expect(quotaSpy.mock.calls[0]?.[1]?.quota).toBe(liveQuota);
        expect(sent.length).toBeGreaterThan(0);
      } finally {
        quotaSpy.mockRestore();
      }

      const handledSkillMut = await gw.handleCommand("ch-1", "/skill install pr-reviewer", false);
      expect(handledSkillMut).toBe(true);
      expect(sent[sent.length - 1]).toMatch(/DM|private/i);

      const handledSkillRo = await gw.handleCommand("ch-1", "/skill recipes", false);
      expect(handledSkillRo).toBe(true);
      expect(sent[sent.length - 1]).toContain("pr-reviewer");
    });
  });
});
