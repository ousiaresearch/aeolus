import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

// ── Prompt Stash (Ctrl+S) ─────────────────────────────────────────────────────

export interface StashedPrompt {
  id: string;
  text: string;
  createdAt: string;
}

export const PROMPT_STASH_PATH = join(AEOLUS_DIR, "prompt-stash.json");

export function loadPromptStash(stashPath = PROMPT_STASH_PATH): StashedPrompt[] {
  try {
    if (!existsSync(stashPath)) return [];
    const parsed = JSON.parse(readFileSync(stashPath, "utf8"));
    return Array.isArray(parsed) ? (parsed as StashedPrompt[]) : [];
  } catch {
    return [];
  }
}

export function savePromptStash(items: StashedPrompt[], stashPath = PROMPT_STASH_PATH): void {
  try {
    mkdirSync(dirname(stashPath), { recursive: true });
    const tmp = `${stashPath}.tmp.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(items.slice(0, 30), null, 2) + "\n", "utf8");
    renameSync(tmp, stashPath);
  } catch {
    // non-fatal
  }
}

export function pushPromptStash(text: string, stashPath = PROMPT_STASH_PATH): StashedPrompt[] {
  const trimmed = text.trim();
  if (!trimmed) return loadPromptStash(stashPath);
  const current = loadPromptStash(stashPath);
  const next: StashedPrompt[] = [
    { id: `st_${Date.now().toString(36)}`, text, createdAt: new Date().toISOString() },
    ...current.filter((item) => item.text !== text),
  ].slice(0, 30);
  savePromptStash(next, stashPath);
  return next;
}

export function popPromptStash(
  stashPath = PROMPT_STASH_PATH,
): { popped: StashedPrompt | null; remaining: StashedPrompt[] } {
  const current = loadPromptStash(stashPath);
  if (current.length === 0) return { popped: null, remaining: [] };
  const [popped, ...remaining] = current;
  savePromptStash(remaining, stashPath);
  return { popped, remaining };
}

// ── Collapsible Paste Chips (Ctrl+P) ──────────────────────────────────────────

export interface PasteChip {
  id: number;
  token: string;
  content: string;
  lineCount: number;
  charCount: number;
  preview: string;
}

export const PASTE_CHIP_MIN_CHARS = 360;
export const PASTE_CHIP_MIN_LINES = 6;

export function shouldCollapseToPasteChip(rawText: string): boolean {
  const lines = rawText.split(/\r\n|\r|\n/).length;
  return rawText.length >= PASTE_CHIP_MIN_CHARS || lines >= PASTE_CHIP_MIN_LINES;
}

export function createPasteChip(id: number, rawText: string): PasteChip {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const lineCount = lines.length;
  const charCount = normalized.length;
  const sizeLabel = charCount >= 1000 ? `${(charCount / 1000).toFixed(1)}k` : `${charCount}c`;
  const token = `⟦paste #${id} · ${lineCount}L · ${sizeLabel}⟧`;
  const firstNonEmpty = lines.find((l) => l.trim().length > 0)?.trim() ?? "";
  const preview = firstNonEmpty.slice(0, 56) + (firstNonEmpty.length > 56 ? "…" : "");
  return { id, token, content: normalized, lineCount, charCount, preview };
}

export function expandPasteChips(draft: string, chips: PasteChip[]): string {
  if (chips.length === 0) return draft;
  let result = draft;
  for (const chip of chips) {
    if (result.includes(chip.token)) {
      result = result.split(chip.token).join(chip.content);
    }
  }
  return result;
}

// ── Inline Shell Commands (`!cmd` & `{!cmd}`) ─────────────────────────────────

export function parseDirectShellCommand(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("!") || trimmed.startsWith("!!")) return null;
  const cmd = trimmed.slice(1).trim();
  return cmd.length > 0 ? cmd : null;
}

export async function runLocalShellCommand(
  command: string,
  cwd: string,
  timeoutMs = 15000,
): Promise<{ ok: boolean; exitCode: number; output: string; durationMs: number }> {
  const t0 = Date.now();
  const proc = Bun.spawn(["/bin/sh", "-c", command], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }, timeoutMs);

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);

  const combined = `${stdout}${stderr ? (stdout ? "\n" : "") + stderr : ""}`.trim();
  const capped =
    combined.length > 8000 ? `${combined.slice(0, 8000)}\n… [truncated ${combined.length - 8000} chars]` : combined;

  return {
    ok: !timedOut && code === 0,
    exitCode: timedOut ? 124 : code,
    output: timedOut ? `${capped}\n[timed out after ${timeoutMs}ms]`.trim() : capped,
    durationMs: Date.now() - t0,
  };
}

/**
 * Interpolates `{!cmd}` inline shell expressions inside a prompt before submitting to AGY.
 */
export async function interpolateInlineCommands(
  prompt: string,
  cwd: string,
): Promise<{ text: string; interpolatedCount: number }> {
  const re = /\{!([^}]+)\}/g;
  const matches = [...prompt.matchAll(re)];
  if (matches.length === 0) return { text: prompt, interpolatedCount: 0 };

  let out = prompt;
  let count = 0;
  for (const m of matches) {
    const full = m[0];
    const cmd = m[1]?.trim();
    if (!cmd) continue;
    const res = await runLocalShellCommand(cmd, cwd, 8000);
    const snippet = res.output.slice(0, 2000) || (res.ok ? "(empty)" : `(exit ${res.exitCode})`);
    out = out.replace(full, snippet);
    count += 1;
  }
  return { text: out, interpolatedCount: count };
}

// ── @file Fuzzy Autocomplete ──────────────────────────────────────────────────

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "target",
  ".venv",
  "__pycache__",
  ".cache",
  ".turbo",
]);

export function indexWorkspaceFiles(cwd: string, maxFiles = 2000): string[] {
  const root = resolve(cwd);
  const results: string[] = [];
  const stack: string[] = [root];

  while (stack.length > 0 && results.length < maxFiles) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        results.push(relative(root, full).replace(/\\/g, "/"));
      }
    }
  }
  return results.sort();
}

export function extractActiveAtMention(draft: string): { query: string; startIdx: number } | null {
  // Match `@<token>` at the end of the current draft (preceded by start-of-string or whitespace)
  const m = draft.match(/(?:^|[\s\n])@([^\s@]*)$/);
  if (!m) return null;
  const query = m[1] ?? "";
  const atIdx = draft.lastIndexOf("@");
  return { query, startIdx: atIdx };
}

export function fuzzyFilterFiles(files: string[], query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return files.slice(0, limit);

  const scored: Array<{ file: string; score: number }> = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    const base = lower.split("/").pop() ?? lower;
    let score = -1;
    if (base === q) score = 1000;
    else if (base.startsWith(q)) score = 800 - base.length;
    else if (lower.includes(q)) score = 500 - lower.indexOf(q);
    else {
      // Subsequence fuzzy match
      let qi = 0;
      let bonus = 0;
      for (let i = 0; i < lower.length && qi < q.length; i++) {
        if (lower[i] === q[qi]) {
          qi += 1;
          if (i === 0 || lower[i - 1] === "/" || lower[i - 1] === "_" || lower[i - 1] === "-") {
            bonus += 10;
          }
        }
      }
      if (qi === q.length) score = 100 + bonus - lower.length * 0.1;
    }
    if (score >= 0) scored.push({ file, score });
  }
  scored.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return scored.slice(0, limit).map((s) => s.file);
}

// ── Clipboard Image Paste (macOS) ─────────────────────────────────────────────

export interface ClipboardImageAttachment {
  id: string;
  mimeType: string;
  base64: string;
  byteLength: number;
  label: string;
}

/**
 * Checks the macOS clipboard for PNG/TIFF image data and extracts it as base64 PNG.
 * Returns null if the clipboard contains text or no image.
 */
export function readClipboardImage(): ClipboardImageAttachment | null {
  if (process.platform !== "darwin") return null;
  const outPath = join(tmpdir(), `agy-clip-${process.pid}-${Date.now()}.png`);
  try {
    // Use osascript to write clipboard PNG image directly if present
    const script = [
      "try",
      `  set imgData to the clipboard as «class PNGf»`,
      `  set fRef to open for access POSIX file "${outPath}" with write permission`,
      "  write imgData to fRef",
      "  close access fRef",
      '  return "OK"',
      "on error",
      '  return "NONE"',
      "end try",
    ].join("\n");

    const proc = Bun.spawnSync(["osascript", "-e", script], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = new TextDecoder().decode(proc.stdout).trim();
    if (out !== "OK" || !existsSync(outPath)) return null;
    const buf = readFileSync(outPath);
    if (buf.length === 0) return null;
    const kb = Math.max(1, Math.round(buf.length / 1024));
    return {
      id: `img_${Date.now().toString(36)}`,
      mimeType: "image/png",
      base64: buf.toString("base64"),
      byteLength: buf.length,
      label: `image.png (${kb}KB)`,
    };
  } catch {
    return null;
  } finally {
    try {
      if (existsSync(outPath)) unlinkSync(outPath);
    } catch {
      // ignore
    }
  }
}

// ── macOS Wake Lock (`/wake` → `caffeinate -i`) ───────────────────────────────

export class WakeLockController {
  private proc: ReturnType<typeof Bun.spawn> | null = null;

  get active(): boolean {
    return this.proc !== null;
  }

  start(): { ok: boolean; reason?: string } {
    if (this.proc) return { ok: true };
    if (process.platform !== "darwin") {
      return { ok: false, reason: "caffeinate is macOS-only" };
    }
    try {
      // -i prevents idle sleep; -w <pid> guarantees automatic exit if aeolus exits
      this.proc = Bun.spawn(["caffeinate", "-i", "-w", String(process.pid)], {
        stdout: "ignore",
        stderr: "ignore",
      });
      return { ok: true };
    } catch (err) {
      this.proc = null;
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  stop(): void {
    if (!this.proc) return;
    try {
      this.proc.kill();
    } catch {
      // ignore
    }
    this.proc = null;
  }
}
