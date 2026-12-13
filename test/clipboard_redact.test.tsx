import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { App } from "../src/App.js";
import { redactSecrets, redactSecretsWithCount } from "../src/store/redact.js";
import { buildSlashCommandCatalog } from "../src/store/slashCommands.js";
import {
  copyTextToClipboard,
  extractLastCodeBlock,
  normalizePastedTextForInput,
} from "../src/utils/clipboard.js";

describe("Clipboard copy/paste & secret redaction", () => {
  test("redactSecrets scrubs API keys, bearer tokens, Telegram tokens, URL credentials, and PEM blocks", () => {
    const sample = [
      "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "bot https://api.telegram.org/bot123456789:ABCdefGHI_jklMNOpqrSTUvwxYZ0123456/getMe",
      "postgres://admin:supersecret99@db.internal:5432/prod",
      "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
      "Safe line: hello world 123",
    ].join("\n");

    const { text, redactedCount } = redactSecretsWithCount(sample);
    expect(redactedCount).toBeGreaterThanOrEqual(6);
    expect(text).not.toContain("sk-proj-");
    expect(text).not.toContain("eyJhbGciOiJIUzI1Ni");
    expect(text).not.toContain("ABCdefGHI_jklMNOpqrSTUvwxYZ0123456");
    expect(text).not.toContain("supersecret99");
    expect(text).not.toContain("ghp_abcdef");
    expect(text).not.toContain("MIIEowIBAAKCAQEA");
    expect(text).toContain("Safe line: hello world 123");
    expect(redactSecrets("plain text")).toBe("plain text");
  });

  test("normalizePastedTextForInput strips ANSI, preserves spaces across newlines, and allows long pastes", () => {
    const raw = "\x1b[32mhello\x1b[0m\r\nworld\n\nline three\tindented";
    expect(normalizePastedTextForInput(raw)).toBe("hello world line three indented");

    const longPaste = "a".repeat(2500);
    expect(normalizePastedTextForInput(longPaste).length).toBe(2500);
    expect(normalizePastedTextForInput("x".repeat(40000), 32000).length).toBe(32000);
  });

  test("extractLastCodeBlock extracts the final fenced code snippet cleanly", () => {
    const md = "First:\n```ts\nconst a = 1;\n```\nSecond:\n```bash\necho ok\nls -la\n```\nDone.";
    expect(extractLastCodeBlock(md)).toBe("echo ok\nls -la");
    expect(extractLastCodeBlock("no code blocks here")).toBeNull();
  });

  test("copyTextToClipboard falls back cleanly to OSC 52 when native binary unavailable", () => {
    let captured = "";
    const res = copyTextToClipboard(
      "copied payload",
      {
        copyToClipboardOSC52: (t: string) => {
          captured = t;
          return true;
        },
      },
      "win32",
    );
    expect(res.ok).toBe(true);
    expect(res.method).toBe("osc52");
    expect(captured).toBe("copied payload");
  });

  test("bracketed paste inserts multiline text cleanly into Chat composer without double-pasting", async () => {
    const slash = buildSlashCommandCatalog([], []);
    expect(slash.some((c) => c.cmd === "/copy")).toBe(true);
    expect(slash.some((c) => c.cmd === "/mouse")).toBe(true);

    const { renderOnce, captureCharFrame, renderer } = await testRender(
      <App
        cwd="/tmp/paste-test"
        offlineTestState={{
          pinnedEikonId: null,
          showSidebar: false,
          activity: "idle",
          statusNote: "Ready",
          messages: [],
        }}
      />,
      { width: 110, height: 30 },
    );

    try {
      await renderOnce();
      const payload = "first line\nsecond line";
      renderer.keyInput.processPaste(new TextEncoder().encode(payload));
      await renderOnce();
      const frame = captureCharFrame();
      expect(frame).toContain("first line");
      expect(frame).toContain("second line");
      // Must NOT double-paste
      expect(frame).not.toContain("first linefirst line");
      expect(frame).not.toContain("second linesecond line");
      expect(frame).toContain("Pasted 22 chars (2 lines)");
    } finally {
      renderer.destroy();
    }
  });
});
