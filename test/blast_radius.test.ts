import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpPermissionRequest } from "../src/acp/types.js";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import {
  buildApprovalDetailPreview,
  classifyBlastRadius,
} from "../src/store/blastRadius.js";
import {
  applyBlastRadiusPolicy,
  evaluatePermissionGuardian,
  staticScreenPermission,
} from "../src/store/guardian.js";

const tempDirs: string[] = [];

function makeWorkspace(withGit = true): string {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-blast-"));
  tempDirs.push(dir);
  if (withGit) {
    mkdirSync(join(dir, ".git"), { recursive: true });
  }
  return dir;
}

function makeReq(
  title: string,
  rawInput: unknown,
  kind = "tool",
  rpcId = 1,
): AcpPermissionRequest {
  return {
    rpcId,
    sessionId: "sess-1",
    toolCall: { toolCallId: `tc-${rpcId}`, title, kind, rawInput },
    options: [
      { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
      { optionId: "reject_once", name: "Deny", kind: "reject_once" },
    ],
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Blast-Radius Approval Classifier & Policy Gate", () => {
  test("classifies workspace reads, git-backed edits, outside-workspace writes, and credential touches accurately", () => {
    const ws = makeWorkspace(true);

    const readOk = classifyBlastRadius(
      makeReq("read_file", { Path: join(ws, "src/index.ts") }, "read"),
      ws,
    );
    expect(readOk.reversibility).toBe("reversible");
    expect(readOk.boundary).toBe("in_workspace");
    expect(readOk.touchesCredentials).toBe(false);
    expect(readOk.requiresManualAsk).toBe(false);
    expect(readOk.severity).toBe("low");
    expect(readOk.oneLine).toContain("Read src/index.ts · reversible · in workspace");

    const editOk = classifyBlastRadius(
      makeReq("edit_file", { Path: join(ws, "src/app.ts"), Target: "a", Replacement: "b" }, "write"),
      ws,
    );
    expect(editOk.reversibility).toBe("reversible");
    expect(editOk.boundary).toBe("in_workspace");
    expect(editOk.requiresManualAsk).toBe(false);
    expect(editOk.oneLine).toContain("Edit src/app.ts · reversible · in workspace");

    const outsideEdit = classifyBlastRadius(
      makeReq("edit_file", { Path: "/tmp/aeolus-outside-file.txt", Target: "a", Replacement: "b" }, "write"),
      ws,
    );
    expect(outsideEdit.boundary).toBe("outside_workspace");
    expect(outsideEdit.reversibility).toBe("unknown");
    expect(outsideEdit.requiresManualAsk).toBe(true);
    expect(outsideEdit.severity).toBe("high");
    expect(outsideEdit.oneLine).toContain("outside workspace");

    const envRead = classifyBlastRadius(
      makeReq("read_file", { Path: join(ws, ".env.local") }, "read"),
      ws,
    );
    expect(envRead.touchesCredentials).toBe(true);
    expect(envRead.requiresManualAsk).toBe(true);
    expect(envRead.severity).toBe("high");
    expect(envRead.oneLine).toContain("🔑 credentials");
  });

  test("classifies shell commands: safe read vs irreversible vs unknown reversibility vs cd outside workspace", () => {
    const ws = makeWorkspace(true);

    const safeCmd = classifyBlastRadius(
      makeReq("run_command", { CommandLine: "git status" }, "execute"),
      ws,
    );
    expect(safeCmd.reversibility).toBe("reversible");
    expect(safeCmd.boundary).toBe("in_workspace");
    expect(safeCmd.requiresManualAsk).toBe(false);

    // /dev/null should not trigger outside_workspace false positives
    const devNull = classifyBlastRadius(
      makeReq("run_command", { CommandLine: "git status 2>/dev/null" }, "execute"),
      ws,
    );
    expect(devNull.boundary).toBe("in_workspace");

    const pushForce = classifyBlastRadius(
      makeReq("run_command", { CommandLine: "git push --force origin main" }, "execute"),
      ws,
    );
    expect(pushForce.reversibility).toBe("irreversible");
    expect(pushForce.boundary).toBe("external");
    expect(pushForce.requiresManualAsk).toBe(true);
    expect(pushForce.severity).toBe("high");
    expect(pushForce.oneLine).toContain("irreversible · external");

    const unknownScript = classifyBlastRadius(
      makeReq("run_command", { CommandLine: "bun run scripts/migrate.ts" }, "execute"),
      ws,
    );
    expect(unknownScript.reversibility).toBe("unknown");
    expect(unknownScript.requiresManualAsk).toBe(true);
    expect(unknownScript.oneLine).toContain("reversibility unknown");

    const cdOutside = classifyBlastRadius(
      makeReq("run_command", { CommandLine: "cd /etc && cat hosts" }, "execute"),
      ws,
    );
    expect(cdOutside.boundary).toBe("outside_workspace");
    expect(cdOutside.requiresManualAsk).toBe(true);
  });

  test("smart guardian defaults to ask when reversibility is unknown, outside workspace, or touching credentials", async () => {
    const ws = makeWorkspace(true);

    // LLM says allow/low on an unknown-reversibility script -> downgraded to ask
    const unknownReq = makeReq("run_command", { CommandLine: "bun run scripts/deploy_helper.ts" }, "execute");
    const unknownBlast = classifyBlastRadius(unknownReq, ws);
    const downgraded = applyBlastRadiusPolicy(
      { decision: "allow", risk: "low", reason: "Looks fine", source: "llm" },
      unknownBlast,
      "smart",
    );
    expect(downgraded.decision).toBe("ask");
    expect(downgraded.reason).toContain("reversibility unknown");

    // Explicit declarative allowRules still honor user allowlist
    const explicitAllowed = staticScreenPermission(unknownReq, {
      cwd: ws,
      allowRules: ["Bash(bun run scripts/*)"],
    });
    expect(explicitAllowed?.decision).toBe("allow");
    expect(explicitAllowed?.matchedAllowRule).toBe(true);
    const afterPolicy = applyBlastRadiusPolicy(explicitAllowed!, unknownBlast, "smart");
    expect(afterPolicy.decision).toBe("allow");

    // staticScreenPermission refuses to auto-allow reading .env (without setting blocksYolo)
    const envReq = makeReq("read_file", { Path: join(ws, ".env") }, "read");
    const envStatic = staticScreenPermission(envReq, { cwd: ws });
    expect(envStatic?.decision).toBe("ask");
    expect(envStatic?.blocksYolo).toBeUndefined();

    // evaluatePermissionGuardian with skipLlm attaches blastRadius and asks
    const evalVerdict = await evaluatePermissionGuardian(unknownReq, "smart", ws, { skipLlm: true });
    expect(evalVerdict?.decision).toBe("ask");
    expect(evalVerdict?.blastRadius?.reversibility).toBe("unknown");
  });

  test("YOLO stays pure always (only blocked by hard-deny/ESTOP/promptvars), while normal approval cards carry blastRadius & unified patch preview", async () => {
    const ws = makeWorkspace(true);
    const targetFile = join(ws, "hello.ts");
    writeFileSync(targetFile, "export const x = 1;\n", "utf8");

    let onPermCb: ((req: AcpPermissionRequest) => void) | undefined;
    const responses: Array<{ rpcId: number | string; optionId: string | null }> = [];

    const clientFactory = (opts: {
      onPermissionRequest?: (req: AcpPermissionRequest) => void;
    }): AcpClientLike => {
      onPermCb = opts.onPermissionRequest;
      return {
        async start() {
          return { protocolVersion: 1, agentInfo: { name: "MockAGY", version: "1.0" } };
        },
        async newSession() {
          return { sessionId: "sess-1" };
        },
        async listSessions() {
          return [];
        },
        async resumeSession(sessionId: string) {
          return { sessionId };
        },
        async setMode() {},
        async setModel() {},
        async prompt() {
          return { stopReason: "end_turn" };
        },
        cancel() {},
        respondPermission(rpcId, optionId) {
          responses.push({ rpcId, optionId });
        },
        close() {},
      };
    };

    const bridge = new RemoteAcpBridge({
      cwd: ws,
      estopPath: join(ws, "estop"),
      onboardingDir: ws,
      guardianMode: "advisory",
      redactOutputs: true,
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      createClient: clientFactory as unknown as (opts: unknown) => AcpClientLike,
    });
    await bridge.start();

    // Non-YOLO: edit_file produces PendingApproval with blastRadius + unified diff patch preview
    onPermCb?.(
      makeReq(
        "edit_file",
        { Path: targetFile, Target: "export const x = 1;", Replacement: "export const x = 42;" },
        "write",
        10,
      ),
    );
    const pending = bridge.getSnapshot().pendingApproval;
    expect(pending?.blastRadius?.reversibility).toBe("reversible");
    expect(pending?.blastRadius?.boundary).toBe("in_workspace");
    expect(pending?.blastRadius?.oneLine).toContain("Edit hello.ts · reversible · in workspace");
    expect(pending?.detailPreview?.isPatch).toBe(true);
    expect(pending?.detailPreview?.filetype).toBe("diff");
    expect(pending?.detailPreview?.body).toContain("-export const x = 1;");
    expect(pending?.detailPreview?.body).toContain("+export const x = 42;");

    // Resolve it, then enable pure YOLO
    bridge.respondPermission(pending!.approvalId, "allow_once");
    bridge.setYolo(true);

    // Pure YOLO auto-approves .env read and unknown-reversibility outside-workspace command
    onPermCb?.(makeReq("read_file", { Path: join(ws, ".env") }, "read", 11));
    onPermCb?.(makeReq("run_command", { CommandLine: "bun run /tmp/custom_task.ts" }, "execute", 12));
    // Hard-deny and Bash promptvars STILL block even in YOLO
    onPermCb?.(makeReq("run_command", { CommandLine: 'echo "${x@P}"' }, "execute", 13));

    expect(responses.find((r) => r.rpcId === 11)?.optionId).toBe("allow_once");
    expect(responses.find((r) => r.rpcId === 12)?.optionId).toBe("allow_once");
    expect(responses.find((r) => r.rpcId === 13)).toBeUndefined(); // escalated to manual approval card
    expect(bridge.getSnapshot().pendingApproval?.rpcId).toBe(13);

    // Detail preview for write_file compares against existing file on disk
    const writeDiff = buildApprovalDetailPreview(
      { Path: targetFile, Content: "export const x = 99;\n" },
      ws,
    );
    expect(writeDiff.isPatch).toBe(true);
    expect(writeDiff.filetype).toBe("diff");
    expect(writeDiff.body).toContain("-export const x = 1;");
    expect(writeDiff.body).toContain("+export const x = 99;");

    // Web PWA HTML ships blast-radius line, collapsible patch details, and Always action
    const html = buildMobileAppHtml();
    expect(html).toContain("blast-line");
    expect(html).toContain("approval-details");
    expect(html).toContain("permission_always");
    expect(html).toContain("approval-guardian");

    bridge.close();
  });
});
