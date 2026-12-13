export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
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
