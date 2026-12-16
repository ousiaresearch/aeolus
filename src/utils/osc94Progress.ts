/**
 * Native OSC 9;4 Terminal Progress Bar Helper (Pillar 9).
 *
 * Emits standard OSC 9;4 sequences (`\x1b]9;4;<state>;<progress>\x07`) supported
 * by Ghostty, iTerm2, Kitty, WezTerm, ConEmu, and Windows Terminal — honoring
 * Antigravity CLI's official `AGY_CLI_OSC94=on|off` override.
 *
 * States:
 *   0 = hidden/clear
 *   1 = normal determinate (0..100)
 *   2 = error state (0..100)
 *   3 = indeterminate pulsing
 *   4 = paused/warning (0..100)
 */

export type Osc94State = "clear" | "normal" | "error" | "indeterminate" | "paused";

const STATE_CODE: Record<Osc94State, number> = {
  clear: 0,
  normal: 1,
  error: 2,
  indeterminate: 3,
  paused: 4,
};

const OSC94_CAPABLE_TERMS = [
  "ghostty",
  "iterm.app",
  "wezterm",
  "kitty",
  "windows_terminal",
  "mintty",
  "vscode",
];

export function isOsc94Enabled(env: Record<string, string | undefined> = process.env): boolean {
  const override = (env.AGY_CLI_OSC94 ?? "").trim().toLowerCase();
  if (override === "off" || override === "0" || override === "false") return false;
  if (override === "on" || override === "1" || override === "true") return true;
  if (env.WT_SESSION) return true;
  const termProg = (env.TERM_PROGRAM ?? "").toLowerCase();
  const term = (env.TERM ?? "").toLowerCase();
  return OSC94_CAPABLE_TERMS.some((t) => termProg.includes(t) || term.includes(t));
}

export function formatOsc94Sequence(state: Osc94State, percent?: number): string {
  const code = STATE_CODE[state];
  if (state === "clear" || state === "indeterminate") {
    return `\x1b]9;4;${code};0\x07`;
  }
  const clamped = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return `\x1b]9;4;${code};${clamped}\x07`;
}

export function writeOsc94Progress(
  state: Osc94State,
  percent?: number,
  opts: {
    env?: Record<string, string | undefined>;
    isTTY?: boolean;
    write?: (chunk: string) => void;
  } = {},
): boolean {
  const isTTY = opts.isTTY ?? Boolean(process.stdout.isTTY);
  if (!isTTY) return false;
  if (!isOsc94Enabled(opts.env)) return false;
  const seq = formatOsc94Sequence(state, percent);
  const writer = opts.write ?? ((chunk: string) => process.stdout.write(chunk));
  writer(seq);
  return true;
}
