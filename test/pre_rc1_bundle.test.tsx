import { useMemo } from "react";
import type { SyntaxStyle } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArtifactReviewModal } from "../src/components/ArtifactReviewModal.js";
import { DiffDrawer } from "../src/components/DiffDrawer.js";
import { HistorySearchModal } from "../src/components/HistorySearchModal.js";
import { PendingWritesModal } from "../src/components/PendingWritesModal.js";
import { PermissionModal } from "../src/components/PermissionModal.js";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { TELEGRAM_BOT_COMMANDS, TelegramGateway } from "../src/remote/telegram.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import {
  addArtifactComment,
  clearArtifactComments,
  formatArtifactApprovalPrompt,
  formatArtifactCommentsPrompt,
  formatDiffCommentsPrompt,
  listSessionArtifacts,
  markArtifactReviewStatus,
  readSessionArtifact,
  removeArtifactComment,
} from "../src/store/artifacts.js";
import { resolveTheme } from "../src/themes/builtins.js";
import { buildSyntaxStyle, type AgyTheme } from "../src/themes/types.js";
import { createMarkdownFileLinkHook } from "../src/utils/markdownLinks.js";

function WithSyntax({
  theme,
  children,
}: {
  theme: AgyTheme;
  children: (syntaxStyle: SyntaxStyle | null) => React.ReactNode;
}) {
  const renderer = useRenderer();
  const syntaxStyle = useMemo(() => {
    const owner = (renderer as unknown as { nativeScene?: Parameters<typeof buildSyntaxStyle>[1] })
      .nativeScene;
    return owner ? buildSyntaxStyle(theme, owner) : null;
  }, [renderer, theme]);
  return <>{children(syntaxStyle)}</>;
}

describe("Pre-RC1 Bundle — Artifact Store, OpenTUI Review Studio, Diff/Approval Upgrades & Composer Ergonomics", () => {
  test("Artifact store discovers .md + .metadata.json, guards traversal, persists line comments & formats review prompts", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-art-"));
    try {
      const brainDir = join(tmp, "brain");
      const reviewsDir = join(tmp, "reviews");
      const sid = "sess-art-1";
      const sessDir = join(brainDir, sid);
      mkdirSync(sessDir, { recursive: true });

      const planPath = join(sessDir, "implementation_plan.md");
      writeFileSync(
        planPath,
        [
          "# Rollout Plan",
          "",
          "1. Migrate route table",
          "2. Add artifact review modal",
          "3. Verify full test suite",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        `${planPath}.metadata.json`,
        JSON.stringify({
          summary: "Step-by-step rollout plan for RC1",
          updatedAt: "2026-12-13T18:50:00Z",
          userFacing: true,
          requestFeedback: true,
        }),
        "utf8",
      );

      const opts = { brainDir, reviewsDir };
      const list = listSessionArtifacts(sid, opts);
      expect(list.length).toBe(1);
      expect(list[0]?.name).toBe("implementation_plan.md");
      expect(list[0]?.title).toBe("Rollout Plan");
      expect(list[0]?.requestFeedback).toBe(true);
      expect(list[0]?.lineCount).toBe(5);

      // Traversal rejected
      expect(addArtifactComment(sid, "../escape.md", { startLine: 1, text: "bad" }, opts)).toBeNull();

      // Add line-range and general comments
      const c1 = addArtifactComment(
        sid,
        "implementation_plan.md",
        { startLine: 3, endLine: 4, text: "Ensure zero-downtime migration" },
        opts,
      );
      const c2 = addArtifactComment(
        sid,
        "implementation_plan.md",
        { startLine: 0, endLine: 0, text: "Overall looks sharp" },
        opts,
      );
      expect(c1?.startLine).toBe(3);
      expect(c1?.endLine).toBe(4);
      expect(c2?.startLine).toBe(0);

      const doc = readSessionArtifact(sid, "implementation_plan", opts);
      expect(doc).not.toBeNull();
      expect(doc?.comments.length).toBe(2);

      const reviewPrompt = formatArtifactCommentsPrompt(doc!, doc!.comments);
      expect(reviewPrompt).toContain("[Artifact Review — CHANGES REQUESTED]");
      expect(reviewPrompt).toContain("L3-L4");
      expect(reviewPrompt).toContain("Ensure zero-downtime migration");
      expect(reviewPrompt).toContain("General");

      markArtifactReviewStatus(sid, "implementation_plan.md", "approved", opts);
      const afterApprove = readSessionArtifact(sid, "implementation_plan.md", opts);
      expect(afterApprove?.status).toBe("approved");

      const approvePrompt = formatArtifactApprovalPrompt(afterApprove!, "Ship it");
      expect(approvePrompt).toContain("[Artifact Review — APPROVED]");
      expect(approvePrompt).toContain("Ship it");

      expect(removeArtifactComment(sid, "implementation_plan.md", c1!.id, opts)).toBe(true);
      expect(clearArtifactComments(sid, "implementation_plan.md", opts)).toBe(1);

      const diffPrompt = formatDiffCommentsPrompt("git HEAD", [
        { id: "d1", filePath: "src/App.tsx", text: "Guard null session", createdAt: Date.now() },
      ]);
      expect(diffPrompt).toContain("[Diff Review — CHANGES REQUESTED]");
      expect(diffPrompt).toContain("src/App.tsx");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("ArtifactReviewModal renders with <line-number> + <code>, toggles view, and approves via keyboard", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-art-ui-"));
    const brainDir = join(tmp, "brain");
    const reviewsDir = join(tmp, "reviews");
    const sid = "sess-ui-1";
    mkdirSync(join(brainDir, sid), { recursive: true });
    writeFileSync(
      join(brainDir, sid, "plan.md"),
      "# RC1 Plan\n\n- Step A\n- Step B\n",
      "utf8",
    );

    const theme = resolveTheme("neon-10");
    let approvedPrompt = "";
    let closed = false;

    const app = await testRender(
      <WithSyntax theme={theme}>
        {(syntaxStyle) => (
          <ArtifactReviewModal
            sessionId={sid}
            theme={theme}
            syntaxStyle={syntaxStyle}
            terminalWidth={110}
            terminalHeight={34}
            storeOptions={{ brainDir, reviewsDir }}
            onApprove={(_doc, prompt) => {
              approvedPrompt = prompt;
            }}
            onSubmitComments={() => {}}
            onClose={() => {
              closed = true;
            }}
          />
        )}
      </WithSyntax>,
      { width: 110, height: 34 },
    );

    try {
      await app.renderOnce();
      const frame = app.captureCharFrame();
      expect(frame).toContain("ARTIFACT REVIEW");
      expect(frame).toContain("RC1 Plan");
      expect(frame).toContain("Step A");

      // Approve via 'a'
      app.mockInput.pressKey("a");
      await app.renderOnce();
      expect(approvedPrompt).toContain("[Artifact Review — APPROVED]");
      expect(closed).toBe(true);
    } finally {
      app.renderer.destroy();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("DiffDrawer (Tree-sitter + scope toggle), PermissionModal (<code>), PendingWritesModal & HistorySearchModal render cleanly", async () => {
    const theme = resolveTheme("neon-10");

    // 1. DiffDrawer
    const diffApp = await testRender(
      <WithSyntax theme={theme}>
        {(syntaxStyle) => (
          <DiffDrawer
            cwd={process.cwd()}
            theme={theme}
            syntaxStyle={syntaxStyle}
            terminalWidth={120}
            terminalHeight={34}
            initialSnapshot={{
              baseLabel: "git HEAD",
              unifiedDiff: "--- a/src/demo.ts\n+++ b/src/demo.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n",
              totalAdded: 1,
              totalRemoved: 1,
              files: [
                {
                  path: "src/demo.ts",
                  added: 1,
                  removed: 1,
                  diff: "--- a/src/demo.ts\n+++ b/src/demo.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n",
                },
              ],
            }}
            onSubmitComments={() => {}}
            onClose={() => {}}
          />
        )}
      </WithSyntax>,
      { width: 120, height: 34 },
    );
    try {
      await diffApp.renderOnce();
      const frame = diffApp.captureCharFrame();
      expect(frame).toContain("SESSION DIFF DRAWER");
      expect(frame).toContain("src/demo.ts");
      expect(frame).toContain("scope:");
    } finally {
      diffApp.renderer.destroy();
    }

    // 2. PermissionModal with <code> syntaxStyle enabled
    const permApp = await testRender(
      <WithSyntax theme={theme}>
        {(syntaxStyle) => (
          <PermissionModal
            request={{
              rpcId: 1,
              sessionId: "s1",
              toolCall: {
                toolCallId: "tc1",
                title: "Run command",
                kind: "execute",
                rawInput: { CommandLine: "bun test && git status" },
              },
              options: [
                { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
                { optionId: "reject_once", name: "Deny", kind: "reject_once" },
              ],
            }}
            theme={theme}
            syntaxStyle={syntaxStyle}
            terminalWidth={96}
            onRespond={() => {}}
          />
        )}
      </WithSyntax>,
      { width: 96, height: 30 },
    );
    try {
      await permApp.renderOnce();
      const frame = permApp.captureCharFrame();
      expect(frame).toContain("TOOL PERMISSION REQUIRED");
      expect(frame).toContain("bun test");
    } finally {
      permApp.renderer.destroy();
    }

    // 3. PendingWritesModal with <code> syntaxStyle enabled
    const pendingApp = await testRender(
      <WithSyntax theme={theme}>
        {(syntaxStyle) => (
          <PendingWritesModal
            theme={theme}
            syntaxStyle={syntaxStyle}
            terminalWidth={96}
            initialRecords={[
              {
                id: "pw1",
                kind: "memory",
                targetPath: "/tmp/MEMORY.md",
                summary: "Add RC1 note",
                beforeContent: "# Memory\n",
                afterContent: "# Memory\n- RC1 shipped\n",
                createdAt: new Date().toISOString(),
                status: "pending",
              },
            ]}
            onClose={() => {}}
          />
        )}
      </WithSyntax>,
      { width: 96, height: 30 },
    );
    try {
      await pendingApp.renderOnce();
      expect(pendingApp.captureCharFrame()).toContain("Add RC1 note");
    } finally {
      pendingApp.renderer.destroy();
    }

    // 4. HistorySearchModal (Ctrl+R)
    let picked = "";
    const histApp = await testRender(
      <HistorySearchModal
        history={["first prompt", "fix telegram scope sync", "deploy v0.1.0-rc1"]}
        theme={theme}
        terminalWidth={96}
        terminalHeight={28}
        onSelect={(p) => {
          picked = p;
        }}
        onClose={() => {}}
      />,
      { width: 96, height: 28 },
    );
    try {
      await histApp.renderOnce();
      const frame = histApp.captureCharFrame();
      expect(frame).toContain("PROMPT HISTORY SEARCH");
      expect(frame).toContain("deploy v0.1.0-rc1");
      histApp.mockInput.pressEnter();
      await histApp.renderOnce();
      expect(picked).toBe("deploy v0.1.0-rc1");
    } finally {
      histApp.renderer.destroy();
    }
  });

  test("createMarkdownFileLinkHook turns workspace & @file:line refs into OSC-8 file:// links without corrupting URLs", () => {
    const hook = createMarkdownFileLinkHook("/repo", "#8be9fd");
    const out = hook(
      [
        {
          text: "Check @src/App.tsx:42-50 and src/remote/telegram.ts:217 plus https://example.com/index.html",
          code: false,
        },
      ],
      { source: "", conceal: true, syntaxStyle: null as unknown as SyntaxStyle, tableCell: false },
    );

    const linked = out.filter((s) => Boolean(s.link?.url));
    expect(linked.length).toBe(2);
    expect(linked[0]?.link?.url).toBe("file:///repo/src/App.tsx#L42-L50");
    expect(linked[1]?.link?.url).toBe("file:///repo/src/remote/telegram.ts#L217");
    expect(out.some((s) => s.text.includes("https://example.com/index.html") && !s.link)).toBe(true);
  });

  test("PWA REST/HTML & Telegram /artifact command support end-to-end review, commenting & approval", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-remote-art-"));
    const prevBrain = process.env.AEOLUS_BRAIN_DIR;
    const prevReviews = process.env.AEOLUS_ARTIFACT_REVIEWS_DIR;
    process.env.AEOLUS_BRAIN_DIR = join(tmp, "brain");
    process.env.AEOLUS_ARTIFACT_REVIEWS_DIR = join(tmp, "reviews");

    try {
      const sid = "sess-remote-1";
      mkdirSync(join(tmp, "brain", sid), { recursive: true });
      writeFileSync(
        join(tmp, "brain", sid, "design.md"),
        "# Design Spec\n\nLine two detail\nLine three detail\n",
        "utf8",
      );

      const sentPrompts: string[] = [];
      const fakeBridge = {
        getSnapshot: () => ({
          connected: true,
          sessionId: sid,
          sessionTitle: "Remote Art Test",
          cwd: tmp,
          currentModelId: "gemini-4-neon-high",
          models: [],
          currentModeId: "default",
          modes: [],
          currentEffort: "high",
          activity: "idle",
          statusNote: "Ready",
          paused: false,
          yolo: false,
          pendingApproval: null,
          messages: [],
          contextUsage: { used: 1000, size: 1000000 },
          cacheWarmth: { label: "hot", hitRatePct: 95, idleSec: 5 },
          quota: null,
        }),
        subscribe: () => () => {},
        listArtifacts: () => listSessionArtifacts(sid),
        readArtifact: (name: string) => readSessionArtifact(sid, name),
        addArtifactComment: (name: string, input: { startLine?: number; endLine?: number; text: string }) => {
          const added = addArtifactComment(sid, name, input);
          return added ? { ok: true, message: "Comment pinned" } : { ok: false, message: "Failed" };
        },
        approveArtifact: async (name: string) => {
          const doc = readSessionArtifact(sid, name)!;
          markArtifactReviewStatus(sid, doc.name, "approved");
          sentPrompts.push(formatArtifactApprovalPrompt(doc));
          return { ok: true, message: `Approved ${doc.name}` };
        },
        submitArtifactComments: async (name: string) => {
          const doc = readSessionArtifact(sid, name)!;
          sentPrompts.push(formatArtifactCommentsPrompt(doc, doc.comments));
          return { ok: true, message: `Sent ${doc.comments.length} comment(s)` };
        },
        sendPrompt: async (text: string) => {
          sentPrompts.push(text);
          return { ok: true, assistantText: "ok" };
        },
      } as unknown as RemoteAcpBridge;

      // 1. Mobile PWA HTML + REST routes
      const pwaHtml = buildMobileAppHtml();
      expect(pwaHtml).toContain('data-sheet="artifacts"');
      expect(pwaHtml).toContain("/api/artifacts");

      const token = "test-art-token-0123456789abcdef";
      const fetchHandler = createMobileWebFetchHandler({ bridge: fakeBridge, token });

      const listRes = await fetchHandler(
        new Request("http://127.0.0.1:8787/api/artifacts", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(listRes?.status).toBe(200);
      const listJson = (await listRes!.json()) as { ok: boolean; artifacts: Array<{ name: string }> };
      expect(listJson.artifacts.map((a) => a.name)).toEqual(["design.md"]);

      const detailRes = await fetchHandler(
        new Request("http://127.0.0.1:8787/api/artifact?name=design.md", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(detailRes?.status).toBe(200);
      const detailJson = (await detailRes!.json()) as { ok: boolean; artifact: { title: string } };
      expect(detailJson.artifact.title).toBe("Design Spec");

      const commentRes = await fetchHandler(
        new Request("http://127.0.0.1:8787/api/action", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:8787",
          },
          body: JSON.stringify({
            type: "artifact_comment",
            name: "design.md",
            startLine: 3,
            endLine: 3,
            text: "Clarify timeout",
          }),
        }),
      );
      expect(commentRes?.status).toBe(200);
      expect(readSessionArtifact(sid, "design.md")?.comments.length).toBe(1);

      // 2. Telegram /artifact command + inline Approve button
      expect(TELEGRAM_BOT_COMMANDS.some((c) => c.command === "artifact")).toBe(true);
      const tgCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
      const tg = new TelegramGateway({
        token: "000:TEST",
        allowedUsers: ["42"],
        bridge: fakeBridge,
        apiCall: async (method: string, params: Record<string, unknown> = {}) => {
          tgCalls.push({ method, params });
          if (method === "sendMessage") return { ok: true, result: { message_id: 77 } };
          return { ok: true, result: true };
        },
      } as any);

      await tg.handleUpdate({
        update_id: 1,
        message: {
          message_id: 10,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 42, type: "private" },
          from: { id: 42, is_bot: false, first_name: "Dev" },
          text: "/artifact",
        },
      } as any);

      const artMsg = tgCalls.filter((c) => c.method === "sendMessage").at(-1)!;
      expect(String(artMsg.params.text)).toContain("design.md");
      const kb = (artMsg.params.reply_markup as any)?.inline_keyboard;
      expect(Array.isArray(kb) && kb[0].length >= 2).toBe(true);

      // Tap Approve button
      (tg as any).running = true;
      const approveCb = kb[0][0].callback_data as string;
      await tg.handleUpdate({
        update_id: 2,
        callback_query: {
          id: "cb-art-approve",
          from: { id: 42, is_bot: false, first_name: "Dev" },
          message: { message_id: 77, chat: { id: 42, type: "private" } },
          data: approveCb,
        },
      } as any);

      await (tg as any).activeTurnPromise;
      expect(readSessionArtifact(sid, "design.md")?.status).toBe("approved");
      expect(sentPrompts.some((p) => p.includes("[Artifact Review — APPROVED]"))).toBe(true);

      // Re-open /artifact and tap 💬 Comment, then reply with line-targeted feedback
      await tg.handleUpdate({
        update_id: 3,
        message: {
          message_id: 11,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 42, type: "private" },
          from: { id: 42, is_bot: false, first_name: "Dev" },
          text: "/artifact design.md",
        },
      } as any);
      const artMsg2 = tgCalls.filter((c) => c.method === "sendMessage").at(-1)!;
      const commentCb = (artMsg2.params.reply_markup as any).inline_keyboard[0][1].callback_data as string;
      await tg.handleUpdate({
        update_id: 4,
        callback_query: {
          id: "cb-art-comment",
          from: { id: 42, is_bot: false, first_name: "Dev" },
          message: { message_id: 78, chat: { id: 42, type: "private" } },
          data: commentCb,
        },
      } as any);
      await tg.handleUpdate({
        update_id: 5,
        message: {
          message_id: 12,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 42, type: "private" },
          from: { id: 42, is_bot: false, first_name: "Dev" },
          text: "L3: tighten timeout wording",
        },
      } as any);
      await (tg as any).activeTurnPromise;
      (tg as any).running = false;
      expect(readSessionArtifact(sid, "design.md")?.status).toBe("changes_requested");
      expect(sentPrompts.some((p) => p.includes("[Artifact Review — CHANGES REQUESTED]") && p.includes("L3"))).toBe(true);
    } finally {
      if (prevBrain === undefined) delete process.env.AEOLUS_BRAIN_DIR;
      else process.env.AEOLUS_BRAIN_DIR = prevBrain;
      if (prevReviews === undefined) delete process.env.AEOLUS_ARTIFACT_REVIEWS_DIR;
      else process.env.AEOLUS_ARTIFACT_REVIEWS_DIR = prevReviews;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("Telegram native zero-dep voice notes, autonomous remote /goal gate loop & proactive notifyOwners work end-to-end", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-p0-remote-"));
    try {
      const markerPath = join(tmp, "goal-done.flag");
      const goalsPath = join(tmp, "goals.json");
      const inboundDir = join(tmp, "inbound");
      const receivedCalls: Array<{
        text: string;
        audio?: Array<{ mimeType: string; data: string }>;
      }> = [];
      let turnCount = 0;

      const fakeBridge = {
        getSnapshot: () => ({
          connected: true,
          sessionId: "sess-p0-1",
          sessionTitle: "P0 Remote Test",
          cwd: tmp,
          currentModelId: "gemini-4-neon-high",
          models: [],
          currentModeId: "default",
          modes: [],
          currentEffort: "high",
          activity: "idle",
          statusNote: "Ready",
          paused: false,
          yolo: false,
          pendingApproval: null,
          messages: [],
          contextUsage: { used: 1000, size: 1000000 },
          cacheWarmth: { label: "hot", hitRatePct: 90, idleSec: 5 },
          quota: null,
        }),
        subscribe: () => () => {},
        sendPrompt: async (
          text: string,
          media?: { audio?: Array<{ mimeType: string; data: string }> },
        ) => {
          turnCount++;
          receivedCalls.push({ text, audio: media?.audio });
          if (text.includes("[STANDING GOAL CONTRACT:") && turnCount >= 3) {
            // Second goal iteration satisfies the verify gate
            writeFileSync(markerPath, "ok", "utf8");
          }
          return { ok: true, assistantText: `done #${turnCount}` };
        },
      } as unknown as RemoteAcpBridge;

      const fakeOggBytes = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
      const tgCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
      const tg = new TelegramGateway({
        token: "000:VOICE_TEST",
        allowedUsers: ["99"],
        inboundDir,
        goalsPath,
        bridge: fakeBridge,
        downloadFile: async () => fakeOggBytes,
        apiCall: async (method: string, params: Record<string, unknown> = {}) => {
          tgCalls.push({ method, params });
          if (method === "getFile") return { ok: true, result: { file_path: "voice/note.ogg" } };
          if (method === "sendMessage") return { ok: true, result: { message_id: 500 + tgCalls.length } };
          return { ok: true, result: true };
        },
      } as any);

      (tg as any).running = true;

      // 1. Inbound Telegram voice note -> native ACP audio block (zero Whisper/ffmpeg)
      await tg.handleUpdate({
        update_id: 101,
        message: {
          message_id: 1,
          chat: { id: 99, type: "private" },
          from: { id: 99, is_bot: false, first_name: "Op" },
          voice: { file_id: "voice-1", duration: 4, mime_type: "audio/ogg", file_size: 6 },
        },
      } as any);
      await (tg as any).activeTurnPromise;
      expect(receivedCalls.length).toBe(1);
      expect(receivedCalls[0]?.audio?.[0]?.mimeType).toBe("audio/ogg");
      expect(receivedCalls[0]?.audio?.[0]?.data).toBe(Buffer.from(fakeOggBytes).toString("base64"));

      // 2. Autonomous remote /goal gate loop (iter 1 fails verify -> auto-iterates -> iter 2 passes)
      await tg.handleUpdate({
        update_id: 102,
        message: {
          message_id: 2,
          chat: { id: 99, type: "private" },
          from: { id: 99, is_bot: false, first_name: "Op" },
          text: `/goal create marker --verify "test -f ${markerPath}" --max 3`,
        },
      } as any);
      await (tg as any).activeTurnPromise;
      expect(receivedCalls.length).toBe(3); // 1 voice + 2 goal iterations
      expect(
        tgCalls.some(
          (c) => c.method === "sendMessage" && String(c.params.text ?? "").includes("Goal achieved"),
        ),
      ).toBe(true);

      // 3. Proactive /schedule push via notifyOwners
      const pushed = await tg.notifyOwners("⏰ **Scheduled job** `daily-check` (✅ `ok`)");
      expect(pushed).toBe(1);
      expect(
        tgCalls.some(
          (c) => c.method === "sendMessage" && String(c.params.text ?? "").includes("daily-check"),
        ),
      ).toBe(true);

      (tg as any).running = false;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
