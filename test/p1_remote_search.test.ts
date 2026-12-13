import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import type { AcpNewSessionResult, AcpPromptResult } from "../src/acp/types.js";
import { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import {
  TelegramGateway,
  type TelegramApiCaller,
  type TelegramApiResponse,
} from "../src/remote/telegram.js";
import { AUTH_COOKIE_NAME, createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { SessionIndexDb } from "../src/store/sessionIndex.js";

function createFakeHermesStateDb(dbPath: string, opts: {
  sessionId: string;
  title: string;
  profileName?: string;
  messages: Array<{ role: string; content: string; toolName?: string }>;
  revision?: number;
  lastActivitySec?: number;
}) {
  mkdirSync(join(dbPath, ".."), { recursive: true });
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      title TEXT,
      display_name TEXT,
      model TEXT,
      cwd TEXT,
      started_at REAL NOT NULL,
      ended_at REAL,
      last_activity_at REAL,
      message_count INTEGER DEFAULT 0,
      tool_call_count INTEGER DEFAULT 0,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      cache_read_tokens INTEGER DEFAULT 0,
      tool_names TEXT,
      profile_name TEXT,
      transcript_revision INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      tool_name TEXT,
      timestamp REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      compacted INTEGER NOT NULL DEFAULT 0
    );
  `);
  const nowSec = opts.lastActivitySec ?? Math.floor(Date.now() / 1000);
  db.query(
    `INSERT OR REPLACE INTO sessions
      (id, source, title, display_name, model, cwd, started_at, last_activity_at, message_count, input_tokens, output_tokens, cache_read_tokens, tool_names, profile_name, transcript_revision, hidden)
     VALUES (?, 'cli', ?, ?, 'claude-opus-4-6', '/srv/project', ?, ?, ?, 1200, 450, 900, '["terminal"]', ?, ?, 0)`,
  ).run(
    opts.sessionId,
    opts.title,
    opts.title,
    nowSec - 60,
    nowSec,
    opts.messages.length,
    opts.profileName ?? null,
    opts.revision ?? 1,
  );
  const insMsg = db.query(
    "INSERT INTO messages (session_id, role, content, tool_name, timestamp, active, compacted) VALUES (?, ?, ?, ?, ?, 1, 0)",
  );
  for (const m of opts.messages) {
    insMsg.run(opts.sessionId, m.role, m.content, m.toolName ?? null, nowSec);
  }
  db.close();
}

function makeFakeBridge() {
  let seq = 0;
  let activeSid = "sess-1";
  let capturedHandlers: AcpClientOptions | null = null;
  const promptCalls: Array<{ sessionId: string; text: string }> = [];
  const resumedSids: string[] = [];
  const newSessionCalls: Array<{ cwd: string; append?: string }> = [];
  let promptGate: (() => void) | null = null;

  const clientFactory = (clientOpts: AcpClientOptions) => {
    capturedHandlers = clientOpts;
    return {
      start: async () => ({
        protocolVersion: 1,
        agentInfo: { name: "fake-agy", version: "1.0.0" },
      }),
      close: () => {},
      newSession: async (cwd: string, append?: string): Promise<AcpNewSessionResult> => {
        seq += 1;
        activeSid = `sess-${seq}`;
        newSessionCalls.push({ cwd, append });
        return {
          sessionId: activeSid,
          models: {
            availableModels: [{ modelId: "gemini-3-flash", name: "Gemini 3 Flash" }],
            currentModelId: "gemini-3-flash",
          },
          modes: {
            availableModes: [{ id: "default", name: "Default" }],
            currentModeId: "default",
          },
        };
      },
      resumeSession: async (sid: string): Promise<AcpNewSessionResult> => {
        activeSid = sid;
        resumedSids.push(sid);
        return {
          sessionId: sid,
          models: {
            availableModels: [{ modelId: "gemini-3-flash", name: "Gemini 3 Flash" }],
            currentModelId: "gemini-3-flash",
          },
          modes: {
            availableModes: [{ id: "default", name: "Default" }],
            currentModeId: "default",
          },
        };
      },
      listSessions: async () => [],
      setModel: async () => {},
      setMode: async () => {},
      cancel: () => {},
      respondPermission: () => {},
      prompt: async (sessionId: string, text: string): Promise<AcpPromptResult> => {
        promptCalls.push({ sessionId, text });
        if (promptGate) {
          const release = promptGate;
          promptGate = null;
          await new Promise<void>((r) => {
            const orig = release;
            promptGate = () => {
              orig();
              r();
            };
          });
        }
        capturedHandlers?.onSessionUpdate?.(sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `Reply(${sessionId}): ${text.slice(0, 40)}` },
        });
        return { stopReason: "end_turn" };
      },
    } as unknown as import("../src/acp/client.js").AgyAcpClient;
  };

  const bridge = new RemoteAcpBridge({
    cwd: "/tmp",
    createClient: clientFactory,
    fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
  });

  return {
    bridge,
    promptCalls,
    resumedSids,
    newSessionCalls,
    holdNextPrompt: () => {
      let unblock!: () => void;
      const p = new Promise<void>((r) => {
        unblock = r;
      });
      // Replace prompt via a simple deferred latch
      promptGate = () => unblock();
      return {
        release: () => {
          const fn = promptGate;
          promptGate = null;
          fn?.();
        },
        done: p,
      };
    },
  };
}

describe("P1 Remote, Telegram & Hermes SQLite Search Fixes", () => {
  test("indexes Hermes root & profile SQLite state.db transcripts with incremental skip & secret redaction", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-hermes-sql-"));
    try {
      const fakeHome = join(tmp, "home");
      const rootDb = join(fakeHome, ".hermes", "state.db");
      const profileDb = join(fakeHome, ".hermes", "profiles", "naimh", "state.db");

      createFakeHermesStateDb(rootDb, {
        sessionId: "h-root-1",
        title: "VPS Cloudflare Tunnel Plan",
        messages: [
          { role: "user", content: "Deploy aeolus with cloudflared named tunnel" },
          {
            role: "assistant",
            content: "Configured tunnel; never print sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890",
            toolName: "terminal",
          },
        ],
        revision: 1,
        lastActivitySec: 1734000000,
      });

      createFakeHermesStateDb(profileDb, {
        sessionId: "h-prof-1",
        title: "Naimh Research Note",
        profileName: "naimh",
        messages: [
          { role: "user", content: "Compare risomorphism braille dithering kernels" },
          { role: "assistant", content: "Bayer 4x4 threshold preserves edge contrast." },
        ],
        revision: 1,
        lastActivitySec: 1734000100,
      });

      const idx = new SessionIndexDb(join(tmp, "search.db"));
      try {
        const first = idx.syncAllSources({ homeDir: fakeHome });
        expect(first.bySource.hermes).toBe(2);
        expect(first.indexedFiles).toBe(2);

        // Second sync without changes skips both SQLite sessions cleanly
        const second = idx.syncAllSources({ homeDir: fakeHome });
        expect(second.indexedFiles).toBe(0);
        expect(second.skippedFiles).toBeGreaterThanOrEqual(2);

        // Search finds both root and profile Hermes sessions and redacts secrets
        const tunnelHits = idx.search("cloudflared");
        expect(tunnelHits.length).toBeGreaterThanOrEqual(1);
        expect(tunnelHits[0]!.source).toBe("hermes");

        const secretHits = idx.search("sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890");
        expect(secretHits.length).toBe(0);

        const profileHits = idx.search("risomorphism");
        expect(profileHits.length).toBeGreaterThanOrEqual(1);
        expect(profileHits[0]!.sessionId).toBe("hermes:naimh:h-prof-1");

        // Bump transcript_revision + add a new message -> re-indexes cleanly
        createFakeHermesStateDb(rootDb, {
          sessionId: "h-root-1",
          title: "VPS Cloudflare Tunnel Plan",
          messages: [
            { role: "user", content: "Deploy aeolus with cloudflared named tunnel" },
            { role: "assistant", content: "Verified zero-downtime systemd linger reload." },
          ],
          revision: 2,
          lastActivitySec: 1734000200,
        });
        const third = idx.syncAllSources({ homeDir: fakeHome });
        expect(third.indexedFiles).toBe(1);
        expect(idx.search("linger").length).toBeGreaterThanOrEqual(1);
      } finally {
        idx.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("Mobile Web PWA exchanges ?token= once for HttpOnly SameSite=Strict cookie & uses incremental DOM patching", async () => {
    const { bridge } = makeFakeBridge();
    await bridge.start();
    try {
      const secret = "test-secret-token-xyz";
      const handler = createMobileWebFetchHandler({ bridge, token: secret });

      // 1. Landing with valid `?token=` performs 302 redirect stripping token from URL & sets HttpOnly cookie
      const landing = await handler(
        new Request(`http://localhost:8787/?token=${secret}`, {
          headers: { "x-forwarded-proto": "https" },
        }),
      );
      expect(landing?.status).toBe(302);
      expect(landing?.headers.get("location")).toBe("/");
      expect(landing?.headers.get("referrer-policy")).toBe("no-referrer");
      const setCookie = landing?.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain(`${AUTH_COOKIE_NAME}=`);
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Strict");
      expect(setCookie).toContain("Secure");

      const cookiePair = setCookie.split(";")[0]!;

      // 2. Cookie alone authenticates /api/state, /api/action, and /ws
      const stateRes = await handler(
        new Request("http://localhost:8787/api/state", { headers: { cookie: cookiePair } }),
      );
      expect(stateRes?.status).toBe(200);

      let wsUpgraded = false;
      const wsRes = await handler(
        new Request("http://localhost:8787/ws", { headers: { cookie: cookiePair } }),
        {
          upgrade: () => {
            wsUpgraded = true;
            return true;
          },
        },
      );
      expect(wsRes).toBeUndefined();
      expect(wsUpgraded).toBe(true);

      // 3. POST /api/auth rejects wrong token and accepts right token
      const badAuth = await handler(
        new Request("http://localhost:8787/api/auth", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: "wrong" }),
        }),
      );
      expect(badAuth?.status).toBe(401);

      const goodAuth = await handler(
        new Request("http://localhost:8787/api/auth", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: secret }),
        }),
      );
      expect(goodAuth?.status).toBe(200);
      expect(goodAuth?.headers.get("set-cookie")).toContain(`${AUTH_COOKIE_NAME}=`);

      // 4. POST /api/logout clears cookie
      const logoutRes = await handler(new Request("http://localhost:8787/api/logout", { method: "POST" }));
      expect(logoutRes?.status).toBe(200);
      expect(logoutRes?.headers.get("set-cookie")).toContain("Max-Age=0");

      // 5. PWA HTML uses incremental DOM patching (no innerHTML wipe, no localStorage bearer, no /ws?token=)
      const html = buildMobileAppHtml();
      expect(html).toContain("patchMessageEntry");
      expect(html).toContain("data-msg-id");
      expect(html).not.toContain('messagesEl.innerHTML = ""');
      expect(html).not.toContain('localStorage.setItem("agy_remote_token"');
      expect(html).not.toContain("/ws?token=");
    } finally {
      bridge.close();
    }
  });

  test("Telegram isolates ACP sessions per chat/forum topic and preserves message_thread_id", async () => {
    const { bridge, promptCalls, resumedSids, newSessionCalls } = makeFakeBridge();
    await bridge.start();

    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgIdSeq = 100;
    const apiCall: TelegramApiCaller = async <T = unknown>(
      method: string,
      body?: Record<string, unknown>,
    ): Promise<TelegramApiResponse<T>> => {
      sent.push({ method, body: body ?? {} });
      if (method === "sendMessage") {
        msgIdSeq += 1;
        return { ok: true, result: { message_id: msgIdSeq } as unknown as T };
      }
      if (method === "getUpdates") {
        await new Promise((r) => setTimeout(r, 200));
        return { ok: true, result: [] as unknown as T };
      }
      return { ok: true, result: true as unknown as T };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      groupAllowedChats: ["-1001"],
      requireMention: false,
      bridge,
      streamDebounceMs: 10,
      albumDebounceMs: 25,
      apiCall,
    });
    gw.start();

    try {
      // Topic 11 in forum supergroup -1001 claims initial session sess-1
      await gw.handleUpdate({
        update_id: 1,
        message: {
          message_id: 1,
          message_thread_id: 11,
          from: { id: 42 },
          chat: { id: -1001, type: "supergroup" },
          text: "Hello topic 11",
        },
      });
      await gw.waitForIdle();

      // Topic 22 in same supergroup gets its own fresh session sess-2!
      await gw.handleUpdate({
        update_id: 2,
        message: {
          message_id: 2,
          message_thread_id: 22,
          from: { id: 42 },
          chat: { id: -1001, type: "supergroup" },
          text: "Hello topic 22",
        },
      });
      await gw.waitForIdle();

      // Returning to Topic 11 resumes sess-1!
      await gw.handleUpdate({
        update_id: 3,
        message: {
          message_id: 3,
          message_thread_id: 11,
          from: { id: 42 },
          chat: { id: -1001, type: "supergroup" },
          text: "Back in topic 11",
        },
      });
      await gw.waitForIdle();

      expect(gw.getRouteSessionMap()).toEqual({
        "-1001:11": "sess-1",
        "-1001:22": "sess-2",
      });
      expect(promptCalls.map((c) => c.sessionId)).toEqual(["sess-1", "sess-2", "sess-1"]);
      expect(resumedSids).toEqual(["sess-1"]);
      expect(newSessionCalls.length).toBe(2); // initial boot + topic 22

      const topic11Msgs = sent.filter(
        (s) => s.method === "sendMessage" && s.body.message_thread_id === 11,
      );
      const topic22Msgs = sent.filter(
        (s) => s.method === "sendMessage" && s.body.message_thread_id === 22,
      );
      expect(topic11Msgs.length).toBeGreaterThanOrEqual(2);
      expect(topic22Msgs.length).toBeGreaterThanOrEqual(1);
    } finally {
      gw.stop();
      bridge.close();
    }
  });

  test("Telegram batches media_group_id photo albums into a single prompt turn", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-tg-album-"));
    const { bridge, promptCalls } = makeFakeBridge();
    await bridge.start();

    let fileCounter = 0;
    const apiCall: TelegramApiCaller = async <T = unknown>(
      method: string,
    ): Promise<TelegramApiResponse<T>> => {
      if (method === "getFile") {
        fileCounter += 1;
        return { ok: true, result: { file_path: `photos/img-${fileCounter}.jpg` } as unknown as T };
      }
      if (method === "sendMessage") {
        return { ok: true, result: { message_id: 500 + fileCounter } as unknown as T };
      }
      if (method === "getUpdates") {
        await new Promise((r) => setTimeout(r, 200));
        return { ok: true, result: [] as unknown as T };
      }
      return { ok: true, result: true as unknown as T };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      streamDebounceMs: 10,
      albumDebounceMs: 40,
      inboundDir: tmp,
      downloadFile: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      apiCall,
    });
    gw.start();

    try {
      // Three photos in one album arrive in rapid succession
      await gw.handleUpdate({
        update_id: 10,
        message: {
          message_id: 10,
          media_group_id: "alb-99",
          from: { id: 42 },
          chat: { id: 777, type: "private" },
          caption: "Compare these 3 UI screenshots",
          photo: [{ file_id: "f1", width: 800, height: 600 }],
        },
      });
      await gw.handleUpdate({
        update_id: 11,
        message: {
          message_id: 11,
          media_group_id: "alb-99",
          from: { id: 42 },
          chat: { id: 777, type: "private" },
          photo: [{ file_id: "f2", width: 800, height: 600 }],
        },
      });
      await gw.handleUpdate({
        update_id: 12,
        message: {
          message_id: 12,
          media_group_id: "alb-99",
          from: { id: 42 },
          chat: { id: 777, type: "private" },
          photo: [{ file_id: "f3", width: 800, height: 600 }],
        },
      });

      await gw.waitForIdle();

      // Must fire ONLY ONE prompt turn containing all 3 attachments + caption
      expect(promptCalls.length).toBe(1);
      expect(promptCalls[0]!.text).toContain("[Attached album (3 items)]");
      expect(promptCalls[0]!.text).toContain("Compare these 3 UI screenshots");
      const matches = promptCalls[0]!.text.match(/\[Attached image saved at /g) ?? [];
      expect(matches.length).toBe(3);
    } finally {
      gw.stop();
      bridge.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
