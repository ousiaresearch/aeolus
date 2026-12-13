import type { CliRenderer } from "@opentui/core";

export interface ClipboardCopyResult {
  ok: boolean;
  method: "native+osc52" | "native" | "osc52" | "none";
  bytes: number;
}

export interface ClipboardReadResult {
  ok: boolean;
  text: string;
  method: "pbpaste" | "wl-paste" | "xclip" | "xsel" | "none";
}

function trySpawnWrite(cmd: string[], text: string): boolean {
  try {
    const proc = Bun.spawnSync(cmd, {
      stdin: Buffer.from(text, "utf8"),
      stdout: "pipe",
      stderr: "pipe",
    });
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}

function trySpawnRead(cmd: string[]): string | null {
  try {
    const proc = Bun.spawnSync(cmd, {
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) return null;
    return new TextDecoder().decode(proc.stdout);
  } catch {
    return null;
  }
}

/**
 * Reliable cross-terminal clipboard copy:
 * 1. Writes natively to OS clipboard (`pbcopy` on macOS, `wl-copy`/`xclip`/`xsel` on Linux)
 *    so Terminal.app, Ghostty, iTerm2, tmux, and Warp all work reliably.
 * 2. Also emits OSC 52 via OpenTUI renderer so remote SSH / iPhone TUI sessions copy cleanly too!
 */
export function copyTextToClipboard(
  text: string,
  renderer?: Pick<CliRenderer, "copyToClipboardOSC52"> | null,
  platform: NodeJS.Platform = process.platform,
): ClipboardCopyResult {
  if (!text) return { ok: false, method: "none", bytes: 0 };
  const bytes = Buffer.byteLength(text, "utf8");

  let nativeOk = false;
  if (platform === "darwin") {
    nativeOk = trySpawnWrite(["pbcopy"], text);
  } else if (platform === "linux") {
    nativeOk =
      trySpawnWrite(["wl-copy"], text) ||
      trySpawnWrite(["xclip", "-selection", "clipboard"], text) ||
      trySpawnWrite(["xsel", "--clipboard", "--input"], text);
  }

  let osc52Ok = false;
  if (renderer) {
    try {
      osc52Ok = Boolean(renderer.copyToClipboardOSC52(text));
    } catch {
      osc52Ok = false;
    }
  }

  const method =
    nativeOk && osc52Ok
      ? "native+osc52"
      : nativeOk
        ? "native"
        : osc52Ok
          ? "osc52"
          : "none";

  return { ok: nativeOk || osc52Ok, method, bytes };
}

/**
 * Reliable native clipboard read (`pbpaste` on macOS, `wl-paste`/`xclip`/`xsel` on Linux).
 * Enables `Cmd+V`, `Ctrl+V`, and `Ctrl+Shift+V` even in terminals using Kitty keyboard protocol
 * where the terminal sends a key event instead of bracketed paste bytes.
 */
export function readTextFromClipboard(
  platform: NodeJS.Platform = process.platform,
): ClipboardReadResult {
  if (platform === "darwin") {
    const out = trySpawnRead(["pbpaste"]);
    if (out !== null) return { ok: true, text: out, method: "pbpaste" };
    return { ok: false, text: "", method: "none" };
  }

  if (platform === "linux") {
    const wl = trySpawnRead(["wl-paste", "--no-newline"]);
    if (wl !== null) return { ok: true, text: wl, method: "wl-paste" };
    const xc = trySpawnRead(["xclip", "-selection", "clipboard", "-o"]);
    if (xc !== null) return { ok: true, text: xc, method: "xclip" };
    const xs = trySpawnRead(["xsel", "--clipboard", "--output"]);
    if (xs !== null) return { ok: true, text: xs, method: "xsel" };
  }

  return { ok: false, text: "", method: "none" };
}

/**
 * Normalize pasted text for the single-line `<input>` composer while keeping readability:
 * - Strips ANSI escape sequences and non-printable control chars (except newlines/tabs)
 * - Replaces CRLF / LF runs with a clean single space so pasted paragraphs don't smash words together
 * - Caps to a generous 32,000 chars (vs OpenTUI `<input>`'s default 1,000-char silent cutoff)
 */
export function normalizePastedTextForInput(raw: string, maxChars = 32000): string {
  const withoutAnsi = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
  const normalized = withoutAnsi
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/\n+/g, " ")
    .replace(/ {2,}/g, " ");
  return normalized.length > maxChars ? normalized.slice(0, maxChars) : normalized;
}

/**
 * Extract the last fenced code block from markdown text (for `/copy code`).
 */
export function extractLastCodeBlock(markdown: string): string | null {
  const matches = [...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)];
  if (matches.length === 0) return null;
  return matches[matches.length - 1][1].trimEnd();
}
