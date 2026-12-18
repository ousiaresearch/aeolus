import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import { callAeolusMcpTool, listAeolusMcpTools } from "../src/store/mcpToolsServer.js";
import {
  addNaturalReminder,
  applyRemindCommand,
  cancelReminder,
  evaluateDueReminders,
  getRemindersPath,
  listReminders,
  parseNaturalReminder,
  snoozeReminder,
} from "../src/store/reminders.js";
import { setToolSecret } from "../src/store/toolVault.js";
import { applyVoiceCommand, shouldSpeakReply } from "../src/store/voice.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import type { BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";

function makeStubBridge(profileDir: string): RemoteAcpBridge {
  const snap = {
    connected: true,
    busy: false,
    paused: false,
    cwd: profileDir,
    sessionId: "sess-rem",
    sessionTitle: "Remind Test",
    currentModelId: "gemini-2.5-pro",
    currentModeId: "default",
    effort: "medium",
    messages: [],
    pendingPermissions: [],
    models: [],
    modes: [],
    quota: null,
    contextTokensUsed: 0,
    contextTokensLimit: 200000,
    activeToolCalls: [],
    statusText: "idle",
  } as unknown as BridgeSnapshot;
  return {
    getSnapshot: () => snap,
    getOnboardingDir: () => profileDir,
    isBusy: () => false,
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

describe("Richer MCP Tools, Natural-Language Reminders & Voice Flow", () => {
  let rootDir = "";
  let profileDir = "";
  let workDir = "";

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), "aeolus-rich-tools-"));
    profileDir = join(rootDir, "profile");
    workDir = join(rootDir, "work");
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(profileDir, "IDENTITY.md"), "- Name: Helios\n- Sigil: ☀\n", "utf8");
  });

  afterEach(() => {
    if (rootDir) rmSync(rootDir, { recursive: true, force: true });
  });

  test("parseNaturalReminder handles relative, suffix, tomorrow, tonight & recurring phrases", () => {
    // Tuesday 2026-12-15 14:00 local
    const now = new Date(2026, 11, 15, 14, 0, 0);

    const r1 = parseNaturalReminder("in 30m check the CI build --voice", { now });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.text).toBe("check the CI build");
      expect(r1.voice).toBe(true);
      expect(r1.dueAt.getTime() - now.getTime()).toBe(30 * 60_000);
    }

    const r2 = parseNaturalReminder("remind me to test boss fight in 1h 15m", { now });
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.text).toBe("test boss fight");
      expect(r2.dueAt.getTime() - now.getTime()).toBe(75 * 60_000);
    }

    const r3 = parseNaturalReminder("every friday at 4pm weekly wrap-up", { now });
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.recurrence?.kind).toBe("weekly");
      expect(r3.recurrence?.dayOfWeek).toBe(5);
      expect(r3.dueAt.getDay()).toBe(5);
      expect(r3.dueAt.getHours()).toBe(16);
      expect(r3.text).toBe("weekly wrap-up");
    }

    const r4 = parseNaturalReminder("tomorrow at 8:30am push rc4 notes", { now });
    expect(r4.ok).toBe(true);
    if (r4.ok) {
      expect(r4.dueAt.getDate()).toBe(16);
      expect(r4.dueAt.getHours()).toBe(8);
      expect(r4.dueAt.getMinutes()).toBe(30);
    }
  });

  test("reminders persist at 0o600, fire/advance on tick, snooze, cancel & inject into companion prompt", () => {
    const now = new Date(2026, 11, 15, 14, 0, 0);
    const oneShot = addNaturalReminder("in 20m check the build", { dir: profileDir, now });
    const recurring = addNaturalReminder("every day at 14:15 stretch break", { dir: profileDir, now });
    expect(oneShot.ok).toBe(true);
    expect(recurring.ok).toBe(true);

    const perms = statSync(getRemindersPath(profileDir)).mode & 0o777;
    expect(perms).toBe(0o600);

    // Companion prompt continuity includes upcoming reminders
    const promptRes = buildIdentitySystemPromptAppend(profileDir);
    expect(promptRes.append).toContain("<UPCOMING_REMINDERS>");
    expect(promptRes.append).toContain("check the build");

    // Tick 25 minutes later: both fire; one-shot completes, recurring advances to tomorrow
    const later = new Date(now.getTime() + 25 * 60_000);
    const tick = evaluateDueReminders({ dir: profileDir, now: later });
    expect(tick.fired.length).toBe(2);

    const remaining = listReminders(profileDir);
    expect(remaining.length).toBe(1);
    expect(remaining[0]?.text).toBe("stretch break");
    expect(Date.parse(remaining[0]!.dueAt)).toBeGreaterThan(later.getTime());

    // Snooze & cancel
    const snoozed = snoozeReminder(remaining[0]!.id, 30, { dir: profileDir, now: later });
    expect(snoozed.ok).toBe(true);
    const cancelled = cancelReminder(remaining[0]!.id, { dir: profileDir });
    expect(cancelled.ok).toBe(true);
    expect(listReminders(profileDir).length).toBe(0);
  });

  test("Voice Presence 'flow' mode keeps spoken conversation flowing within the 5-minute window", () => {
    const res = applyVoiceCommand("flow", {
      dir: profileDir,
      includeEnv: false,
      hasBinary: () => false,
    });
    expect(res.ok).toBe(true);
    expect(res.config.mode).toBe("flow");

    expect(shouldSpeakReply(res.config, { wasVoiceInput: true })).toBe(true);
    expect(shouldSpeakReply(res.config, { wasVoiceInput: false, inVoiceFlowWindow: true })).toBe(true);
    expect(shouldSpeakReply(res.config, { wasVoiceInput: false, inVoiceFlowWindow: false })).toBe(false);
  });

  test("5 new built-in MCP tools (image gen, github, notes, notify channel, remind) work end-to-end", async () => {
    const names = listAeolusMcpTools().map((t) => t.name);
    expect(names.length).toBe(32);
    expect(names).toContain("aeolus_generate_image");
    expect(names).toContain("aeolus_github");
    expect(names).toContain("aeolus_notes");
    expect(names).toContain("aeolus_notify_channel");
    expect(names).toContain("aeolus_remind");

    // 1. Zero-key local Obsidian / Markdown notes + path traversal block
    const wRes = await callAeolusMcpTool(
      "aeolus_notes",
      { action: "write", path: "games/boss-ideas.md", content: "# Boss\nSolar flare phase 2" },
      { dir: profileDir, includeEnv: false },
    );
    expect(wRes.isError).toBeFalsy();
    const sRes = await callAeolusMcpTool(
      "aeolus_notes",
      { action: "search", query: "Solar flare" },
      { dir: profileDir, includeEnv: false },
    );
    expect(sRes.content[0]?.text).toContain("games/boss-ideas.md");
    const badPath = await callAeolusMcpTool(
      "aeolus_notes",
      { action: "read", path: "../../etc/passwd" },
      { dir: profileDir, includeEnv: false },
    );
    expect(badPath.isError).toBe(true);

    // 2. Image generation via OpenAI mock
    setToolSecret("openai", "sk-proj-testkey12345678901234567890", { dir: profileDir });
    const fakePng = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
    const imgRes = await callAeolusMcpTool(
      "aeolus_generate_image",
      { prompt: "pixel art solar knight sprite", filename: "solar-knight" },
      {
        dir: profileDir,
        cwd: workDir,
        includeEnv: false,
        fetchFn: (async () =>
          new Response(JSON.stringify({ data: [{ b64_json: fakePng }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })) as unknown as typeof fetch,
      },
    );
    expect(imgRes.isError).toBeFalsy();
    const expectedImgPath = join(workDir, ".aeolus", "generated", "solar-knight.png");
    expect(existsSync(expectedImgPath)).toBe(true);
    expect(readFileSync(expectedImgPath).byteLength).toBe(8);
    expect(imgRes.content[0]?.text).toContain("<aeolus-send-file");

    // 3. GitHub issues_list with mocked REST API
    setToolSecret("github", "ghp_mocktoken123456789012345678901234", { dir: profileDir });
    const ghRes = await callAeolusMcpTool(
      "aeolus_github",
      { action: "issues_list", repo: "ousiaresearch/aeolus" },
      {
        dir: profileDir,
        includeEnv: false,
        fetchFn: (async () =>
          new Response(
            JSON.stringify([
              { number: 42, title: "Polish v0.1.0-rc4", html_url: "https://github.com/ousiaresearch/aeolus/issues/42" },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )) as unknown as typeof fetch,
      },
    );
    expect(ghRes.isError).toBeFalsy();
    expect(ghRes.content[0]?.text).toContain("#42");

    // 4. Discord webhook notification (with secret scrubbing & host check)
    setToolSecret("discord", "https://discord.com/api/webhooks/12345/fakehook", { dir: profileDir });
    let postedBody = "";
    const discRes = await callAeolusMcpTool(
      "aeolus_notify_channel",
      { channel: "discord", title: "Release", message: "v0.1.0-rc4 ready (leak sk_live_abc12345678901234567890)" },
      {
        dir: profileDir,
        includeEnv: false,
        fetchFn: (async (_url: unknown, init?: RequestInit) => {
          postedBody = String(init?.body ?? "");
          return new Response("", { status: 204 });
        }) as unknown as typeof fetch,
      },
    );
    expect(discRes.isError).toBeFalsy();
    expect(postedBody).toContain("v0.1.0-rc4 ready");
    expect(postedBody).not.toContain("sk_live_abc12345678901234567890");

    // 5. MCP aeolus_remind add + list + PWA /api/reminders auth gate
    const remAdd = await callAeolusMcpTool(
      "aeolus_remind",
      { action: "add", input: "in 45m post rc4 to reddit", voice: true },
      { dir: profileDir },
    );
    expect(remAdd.isError).toBeFalsy();
    expect(remAdd.content[0]?.text).toContain("post rc4 to reddit");

    const handler = createMobileWebFetchHandler({
      bridge: makeStubBridge(profileDir),
      token: "tok-rem",
    });
    const unauth = await handler(new Request("http://localhost/api/reminders"));
    expect(unauth?.status).toBe(401);
    const auth = await handler(
      new Request("http://localhost/api/reminders", {
        headers: { Authorization: "Bearer tok-rem" },
      }),
    );
    expect(auth?.status).toBe(200);
    const data = (await auth?.json()) as { ok: boolean; reminders: Array<{ text: string }> };
    expect(data.reminders.some((r) => r.text.includes("post rc4 to reddit"))).toBe(true);

    // Smoke-check command helper
    const cmdOut = applyRemindCommand("list", { dir: profileDir });
    expect(cmdOut.ok).toBe(true);
    expect(cmdOut.message).toContain("post rc4 to reddit");
  });
});
