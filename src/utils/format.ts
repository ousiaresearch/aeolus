export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function fmtDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  const secs = ms / 1_000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.floor(secs % 60);
  if (mins < 60) return `${mins}m ${String(rem).padStart(2, "0")}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function fmtClockTime(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function fmtCountdown(isoOrMs?: string | number, nowMs = Date.now()): string {
  if (!isoOrMs) return "";
  const target = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(target)) return "";
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diffSec < 60) return "<1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) {
    const remM = mins % 60;
    return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  }
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

export function fmtRelativeTime(isoOrMs?: string | number): string {
  if (!isoOrMs) return "";
  const ms = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function makeProgressBar(pct: number, width: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

export function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  if (max <= 1) return "…";
  return str.slice(0, max - 1) + "…";
}

/**
 * Blend `fgHex` into `bgHex` by `ratio` (0 = pure bg, 1 = pure fg).
 * Used to produce subtle theme-matched diff backgrounds from theme.palette.diffAdd / diffDel.
 */
export function tintHex(fgHex: string, bgHex: string, ratio: number): string {
  const parse = (hex: string): [number, number, number] | null => {
    const clean = hex.replace(/^#/, "");
    if (clean.length !== 6) return null;
    const n = Number.parseInt(clean, 16);
    if (Number.isNaN(n)) return null;
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  };
  const a = parse(fgHex);
  const b = parse(bgHex);
  if (!a || !b) return bgHex;
  const r = Math.max(0, Math.min(1, ratio));
  const mix = (x: number, y: number) => Math.round(x * r + y * (1 - r));
  const toHex = (v: number) => v.toString(16).padStart(2, "0");
  return `#${toHex(mix(a[0], b[0]))}${toHex(mix(a[1], b[1]))}${toHex(mix(a[2], b[2]))}`;
}

interface DiffOp {
  type: "eq" | "del" | "add";
  line: string;
}

/**
 * Compute a contextual unified diff between `oldStr` and `newStr` (3 lines of context).
 * Falls back cleanly to a compact replacement hunk for very large files (>600 lines each).
 */
export function buildUnifiedDiff(
  oldStr: string,
  newStr: string,
  filePath?: string,
  contextLines = 3,
): string {
  const oldLines = oldStr === "" ? [] : oldStr.split("\n");
  const newLines = newStr === "" ? [] : newStr.split("\n");
  const headerPath = filePath || "file";
  const header = [`--- a/${headerPath}`, `+++ b/${headerPath}`];

  if (oldLines.length === 0 && newLines.length === 0) {
    return "";
  }

  // Trim common prefix and suffix to shrink DP matrix
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length === 0 && midNew.length === 0) {
    return "";
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: "eq", line: oldLines[i] });
  }

  if (midOld.length * midNew.length <= 250_000) {
    // Classic LCS table on middle slice
    const m = midOld.length;
    const n = midNew.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        ops.push({ type: "eq", line: midOld[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: "del", line: midOld[i] });
        i++;
      } else {
        ops.push({ type: "add", line: midNew[j] });
        j++;
      }
    }
    while (i < m) ops.push({ type: "del", line: midOld[i++] });
    while (j < n) ops.push({ type: "add", line: midNew[j++] });
  } else {
    for (const line of midOld) ops.push({ type: "del", line });
    for (const line of midNew) ops.push({ type: "add", line });
  }

  for (let i = oldLines.length - suffix; i < oldLines.length; i++) {
    ops.push({ type: "eq", line: oldLines[i] });
  }

  // Group into hunks with `contextLines` surrounding each change
  const changeIndices: number[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].type !== "eq") changeIndices.push(idx);
  }
  if (changeIndices.length === 0) return "";

  const ranges: Array<[number, number]> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  // Precompute 1-based line positions before each op
  const oldPos: number[] = new Array(ops.length + 1);
  const newPos: number[] = new Array(ops.length + 1);
  let oLine = 1;
  let nLine = 1;
  for (let idx = 0; idx < ops.length; idx++) {
    oldPos[idx] = oLine;
    newPos[idx] = nLine;
    if (ops[idx].type === "eq") {
      oLine++;
      nLine++;
    } else if (ops[idx].type === "del") {
      oLine++;
    } else {
      nLine++;
    }
  }
  oldPos[ops.length] = oLine;
  newPos[ops.length] = nLine;

  const out: string[] = [...header];
  for (const [start, end] of ranges) {
    let oldCount = 0;
    let newCount = 0;
    const body: string[] = [];
    for (let idx = start; idx <= end; idx++) {
      const op = ops[idx];
      if (op.type === "eq") {
        oldCount++;
        newCount++;
        body.push(` ${op.line}`);
      } else if (op.type === "del") {
        oldCount++;
        body.push(`-${op.line}`);
      } else {
        newCount++;
        body.push(`+${op.line}`);
      }
    }
    const oStart = oldCount === 0 ? Math.max(0, oldPos[start] - 1) : oldPos[start];
    const nStart = newCount === 0 ? Math.max(0, newPos[start] - 1) : newPos[start];
    out.push(`@@ -${oStart},${oldCount} +${nStart},${newCount} @@`);
    out.push(...body);
  }

  return out.join("\n");
}

export function playChime(kind: "done" | "approve" | "error", enabled: boolean): void {
  if (!enabled || process.platform !== "darwin") return;
  const soundMap = {
    done: "/System/Library/Sounds/Glass.aiff",
    approve: "/System/Library/Sounds/Ping.aiff",
    error: "/System/Library/Sounds/Basso.aiff",
  };
  try {
    Bun.spawn(["afplay", soundMap[kind]], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch {
    // ignore if afplay unavailable
  }
}
