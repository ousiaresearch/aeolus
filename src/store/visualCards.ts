import { loadTuiConfig } from "./discovery.js";
import { resolveTheme } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";
import type { DailyBriefing } from "./briefing.js";
import { renderHtmlToPng } from "./browserCdp.js";

export interface DiagramNode {
  id: string;
  label: string;
  sublabel?: string;
  tone?: "primary" | "secondary" | "accent" | "success" | "warning" | "error";
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface VisualCardSection {
  heading: string;
  items: string[];
}

function esc(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Official Ousia Research Brand Bible editorial plate tokens (Studio Edition 1.0, pp. 6). */
const VELLUM_BASE = resolveTheme("vellum-light");
export const OUSIA_EDITORIAL_THEME: AgyTheme = {
  ...VELLUM_BASE,
  id: "ousia",
  name: "Ousia Editorial",
  description: "Ousia Research Brand Bible archival paper & field-ink editorial plate",
  source: "studio",
  isLight: true,
  elementBadge: "AEOLUS",
  symbol: "◎",
  palette: {
    ...VELLUM_BASE.palette,
    bg: "#EEE7D9",
    bgPanel: "#EEE7D9",
    bgElement: "#E6DEC9",
    bgElevated: "#DDD4BC",
    border: "#C8BFA8",
    borderActive: "#182720",
    borderMuted: "#182720",
    text: "#182720",
    textBright: "#182720",
    textMuted: "#4B5951",
    primary: "#204B3E",
    secondary: "#873E2D",
    accent: "#873E2D",
    success: "#204B3E",
    warning: "#873E2D",
    error: "#873E2D",
    info: "#204B3E",
  },
};

/** Official page-15 orbital seal inline SVG (rendered strictly at >= 72 CSS px per Brand Bible). */
const OUSIA_ORBITAL_SEAL_SVG = `<svg width="72" height="72" viewBox="0 0 154 154" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Ousia Research orbital seal"><g fill="none" stroke="currentColor" stroke-width="1.55"><circle cx="77" cy="77" r="53"/><circle cx="77" cy="77" r="43" stroke-dasharray="2 4"/><path d="M77 10v134M10 77h134" opacity=".46"/><path d="M77 11l4 8-4 6-4-6zM77 128l4 7-4 8-4-8zM11 77l8-4 6 4-6 4zM129 77l6-4 8 4-8 4z"/><path d="M77 53c-7 0-9 9-4 13l-3 6-23 2-5 3 5 3 22 0 3 14 0 14 4 8 1-22 1 22 4-8 0-14 3-14 22 0 5-3-5-3-23-2-3-6c5-4 3-13-4-13Z" fill="currentColor" stroke="none"/><circle cx="77" cy="34" r="2.5" fill="currentColor"/><circle cx="120" cy="77" r="2.3" fill="currentColor"/><circle cx="77" cy="120" r="2.5" fill="currentColor"/><circle cx="34" cy="77" r="2.3" fill="currentColor"/></g></svg>`;

export function resolveActiveVisualTheme(themeId?: string): AgyTheme {
  const clean = themeId?.trim().toLowerCase();
  if (clean === "ousia" || clean === "ousia-editorial" || clean === "ousia-paper") {
    return OUSIA_EDITORIAL_THEME;
  }
  if (clean) return resolveTheme(clean);
  try {
    const cfg = loadTuiConfig();
    return resolveTheme(cfg.theme);
  } catch {
    return resolveTheme("neon");
  }
}

function wrapCardHtml(title: string, subtitle: string, bodyHtml: string, theme: AgyTheme): string {
  const p = theme.palette;
  const isOusia = theme.id === "ousia";
  const timestamp = `${new Date().toISOString().slice(0, 16).replace("T", " ")}Z`;

  if (isOusia) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: ${p.bg};
    color: ${p.text};
    font-family: "Literata", Georgia, "Times New Roman", serif;
    padding: 32px;
    line-height: 1.48;
  }
  .shell {
    background: ${p.bgPanel};
    border-top: 1.5px solid ${p.borderActive};
    border-bottom: 1.5px solid ${p.borderActive};
    padding: 18px 0 14px;
  }
  .meta-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    margin-bottom: 16px;
  }
  .meta-tag { color: ${p.secondary}; font-weight: 600; }
  .meta-right { color: ${p.textMuted}; }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    border-bottom: 1px solid ${p.border};
    padding-bottom: 16px;
    margin-bottom: 18px;
  }
  .title {
    font-family: "Barlow Condensed", "Arial Narrow", "Helvetica Neue", sans-serif;
    font-size: 34px;
    font-weight: 900;
    text-transform: uppercase;
    color: ${p.textBright};
    letter-spacing: -0.01em;
    line-height: 1.04;
  }
  .subtitle { font-size: 15px; color: ${p.text}; margin-top: 8px; max-width: 560px; }
  .seal { color: ${p.textBright}; flex-shrink: 0; width: 72px; height: 72px; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
  .panel {
    background: ${p.bgElement};
    border: 1px solid ${p.border};
    border-radius: 2px;
    padding: 14px 16px;
  }
  .panel h4 {
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: ${p.secondary};
    margin-bottom: 8px;
  }
  ul { list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13.5px; }
  li::before { content: "— "; color: ${p.primary}; font-weight: 700; }
  .meter {
    height: 6px;
    border-radius: 1px;
    background: ${p.bg};
    border: 1px solid ${p.border};
    overflow: hidden;
    margin-top: 5px;
    margin-bottom: 8px;
  }
  .meter-fill { height: 100%; background: ${p.primary}; }
  .pill-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .pill {
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    background: ${p.bg};
    border: 1px solid ${p.border};
    border-radius: 2px;
    padding: 3px 8px;
    color: ${p.textBright};
  }
  .footer {
    margin-top: 18px;
    padding-top: 10px;
    border-top: 1px solid ${p.borderActive};
    display: flex;
    justify-content: space-between;
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: ${p.text};
  }
  .footer-link { color: ${p.primary}; }
</style>
</head>
<body>
  <div class="shell">
    <div class="meta-bar">
      <span class="meta-tag">AEOLUS / RECORD</span>
      <span class="meta-right">${esc(timestamp)}</span>
    </div>
    <div class="header">
      <div>
        <div class="title">${esc(title)}</div>
        <div class="subtitle">${esc(subtitle)}</div>
      </div>
      <div class="seal">${OUSIA_ORBITAL_SEAL_SVG}</div>
    </div>
    ${bodyHtml}
    <div class="footer">
      <span>Built by Ousia Research</span>
      <span class="footer-link">ousiaresearch.xyz</span>
    </div>
  </div>
</body>
</html>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: ${p.bg};
    color: ${p.text};
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    padding: 24px;
    line-height: 1.45;
  }
  .shell {
    background: ${p.bgPanel};
    border: 1.5px solid ${p.borderActive};
    border-radius: 16px;
    padding: 24px 26px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 1px solid ${p.border};
    padding-bottom: 14px;
    margin-bottom: 18px;
  }
  .title { font-size: 22px; font-weight: 700; color: ${p.textBright}; letter-spacing: -0.02em; }
  .subtitle { font-size: 13px; color: ${p.textMuted}; margin-top: 4px; }
  .badge {
    font-size: 12px;
    font-weight: 700;
    color: ${p.bg};
    background: ${p.primary};
    border-radius: 8px;
    padding: 5px 10px;
    white-space: nowrap;
  }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
  .panel {
    background: ${p.bgElement};
    border: 1px solid ${p.border};
    border-radius: 12px;
    padding: 14px 16px;
  }
  .panel h4 {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: ${p.secondary};
    margin-bottom: 8px;
  }
  ul { list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  li::before { content: "• "; color: ${p.accent}; font-weight: 700; }
  .meter {
    height: 8px;
    border-radius: 999px;
    background: ${p.bg};
    overflow: hidden;
    margin-top: 5px;
    margin-bottom: 8px;
  }
  .meter-fill { height: 100%; border-radius: 999px; background: ${p.primary}; }
  .pill-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .pill {
    font-size: 12px;
    background: ${p.bg};
    border: 1px solid ${p.border};
    border-radius: 999px;
    padding: 3px 10px;
    color: ${p.textBright};
  }
  .footer {
    margin-top: 16px;
    padding-top: 10px;
    border-top: 1px solid ${p.borderMuted};
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: ${p.textMuted};
  }
</style>
</head>
<body>
  <div class="shell">
    <div class="header">
      <div>
        <div class="title">${esc(title)}</div>
        <div class="subtitle">${esc(subtitle)}</div>
      </div>
      <div class="badge">${esc(theme.symbol)} ${esc(theme.elementBadge)} · ${esc(theme.name)}</div>
    </div>
    ${bodyHtml}
    <div class="footer">
      <span>Aeolus · Built by Ousia Research</span>
      <span>${esc(timestamp)}</span>
    </div>
  </div>
</body>
</html>`;
}

export function buildBriefingCardHtml(briefing: DailyBriefing, theme = resolveActiveVisualTheme()): string {
  const p = theme.palette;
  const gPct = briefing.quota?.gemini?.fiveHour?.remainingPct;
  const cPct = briefing.quota?.thirdParty?.fiveHour?.remainingPct;

  const quotaRows = [
    typeof gPct === "number"
      ? `<div>Gemini 5h: <b>${Math.round(gPct)}%</b><div class="meter"><div class="meter-fill" style="width:${Math.max(2, Math.min(100, gPct))}%;background:${gPct < 20 ? p.warning : p.primary}"></div></div></div>`
      : "",
    typeof cPct === "number"
      ? `<div>Claude/GPT 5h: <b>${Math.round(cPct)}%</b><div class="meter"><div class="meter-fill" style="width:${Math.max(2, Math.min(100, cPct))}%;background:${cPct < 20 ? p.warning : p.secondary}"></div></div></div>`
      : "",
    `<div style="font-size:12px;color:${p.textMuted}">Memory budget: ${briefing.digest.memoryPercent}% · Fleet: ${briefing.fleet.active}/${briefing.fleet.total} active</div>`,
  ].join("");

  const threadsHtml =
    briefing.digest.activeThreads.length > 0
      ? `<ul>${briefing.digest.activeThreads.slice(0, 5).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
      : `<div style="font-size:13px;color:${p.success}">All open threads clear ✓</div>`;

  const attentionItems: string[] = [];
  for (const fp of briefing.watchProbes.failing.slice(0, 3)) {
    attentionItems.push(`Probe failing: ${fp.name}`);
  }
  if (briefing.pendingWrites.count > 0) {
    attentionItems.push(`${briefing.pendingWrites.count} pending write(s) awaiting approval`);
  }
  for (const c of (briefing.openCommitments ?? []).slice(0, 3)) {
    attentionItems.push(`${c.direction === "owed_by_me" ? "→" : "←"} ${c.personName}: ${c.text}`);
  }
  const attentionHtml =
    attentionItems.length > 0
      ? `<ul>${attentionItems.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>`
      : `<div style="font-size:13px;color:${p.success}">No alerts or overdue items ✓</div>`;

  const habitsHtml = briefing.journal?.topStreaks.length
    ? `<div class="pill-row">${briefing.journal.topStreaks
        .map((h) => `<span class="pill">${h.doneToday ? "✅" : "○"} ${esc(h.name)} · ${h.streak}d</span>`)
        .join("")}</div>`
    : `<div style="font-size:12px;color:${p.textMuted}">Journal: ${briefing.journal?.entriesLast7d ?? 0} entries / 7d · Voice: ${briefing.voice.ready ? "ready" : "text-only"}</div>`;

  const body = `
    <div class="grid">
      <div class="panel"><h4>⚡ Attention &amp; Commitments</h4>${attentionHtml}</div>
      <div class="panel"><h4>🧵 Open Threads</h4>${threadsHtml}</div>
      <div class="panel"><h4>🔋 First-Party Quota &amp; Fleet</h4>${quotaRows}</div>
      <div class="panel"><h4>📓 Journal &amp; Rhythm</h4>${habitsHtml}</div>
    </div>
  `;

  return wrapCardHtml(
    `${briefing.agentSigil} ${briefing.period[0]!.toUpperCase()}${briefing.period.slice(1)} Briefing`,
    `${briefing.agentName}${briefing.userName ? ` for ${briefing.userName}` : ""} · Zero-token snapshot`,
    body,
    theme,
  );
}

/**
 * Parses simple arrow-syntax diagrams (`A[Start] --> B[Build]`) into nodes & edges.
 */
export function parseSimpleFlowchartSyntax(source: string): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const nodeMap = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];

  const registerNode = (token: string): string => {
    const m = token.trim().match(/^([a-zA-Z0-9_-]+)(?:\[(.*?)\]|\((.*?)\))?$/);
    const id = (m?.[1] ?? token.trim().replace(/[^a-zA-Z0-9_-]/g, "_")) || "node";
    const label = (m?.[2] ?? m?.[3] ?? id).trim();
    if (!nodeMap.has(id)) {
      nodeMap.set(id, { id, label });
    } else if (m?.[2] || m?.[3]) {
      nodeMap.get(id)!.label = label;
    }
    return id;
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%") || /^(?:flowchart|graph)\s+/i.test(line)) continue;
    const arrowMatch = line.match(/^(.+?)\s*--(?:\s*([^->]+?)\s*)?-->\s*(.+)$/) ??
      line.match(/^(.+?)\s*-->\s*(?:\|([^|]+)\|\s*)?(.+)$/);
    if (arrowMatch) {
      const from = registerNode(arrowMatch[1]!);
      const label = arrowMatch[2]?.trim() || undefined;
      const to = registerNode(arrowMatch[3]!);
      edges.push({ from, to, ...(label ? { label } : {}) });
    }
  }
  return { nodes: Array.from(nodeMap.values()), edges };
}

export function buildDiagramCardHtml(
  spec: {
    title: string;
    subtitle?: string;
    nodes?: DiagramNode[];
    edges?: DiagramEdge[];
    mermaidLike?: string;
  },
  theme = resolveActiveVisualTheme(),
): string {
  const p = theme.palette;
  const parsed =
    (!spec.nodes || spec.nodes.length === 0) && spec.mermaidLike
      ? parseSimpleFlowchartSyntax(spec.mermaidLike)
      : { nodes: spec.nodes ?? [], edges: spec.edges ?? [] };

  const nodes = parsed.nodes.slice(0, 12);
  const edges = parsed.edges.slice(0, 20);

  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(nodes.length || 1))));
  const boxW = 220;
  const boxH = 68;
  const gapX = 56;
  const gapY = 64;
  const padX = 24;
  const padY = 24;

  const coords = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    coords.set(n.id, {
      x: padX + col * (boxW + gapX),
      y: padY + row * (boxH + gapY),
    });
  });

  const rows = Math.max(1, Math.ceil(nodes.length / cols));
  const svgW = padX * 2 + cols * boxW + Math.max(0, cols - 1) * gapX;
  const svgH = padY * 2 + rows * boxH + Math.max(0, rows - 1) * gapY;

  const toneColor = (tone?: DiagramNode["tone"]) => {
    switch (tone) {
      case "secondary":
        return p.secondary;
      case "accent":
        return p.accent;
      case "success":
        return p.success;
      case "warning":
        return p.warning;
      case "error":
        return p.error;
      default:
        return p.primary;
    }
  };

  const edgeSvg = edges
    .map((e) => {
      const a = coords.get(e.from);
      const b = coords.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x + boxW / 2;
      const y1 = a.y + boxH / 2;
      const x2 = b.x + boxW / 2;
      const y2 = b.y + boxH / 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      return `
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.borderActive}" stroke-width="2" marker-end="url(#arrow)" />
        ${e.label ? `<rect x="${mx - 44}" y="${my - 11}" width="88" height="20" rx="6" fill="${p.bg}" stroke="${p.border}" /><text x="${mx}" y="${my + 3}" text-anchor="middle" font-size="11" fill="${p.textMuted}">${esc(e.label.slice(0, 16))}</text>` : ""}
      `;
    })
    .join("");

  const nodeSvg = nodes
    .map((n) => {
      const pos = coords.get(n.id)!;
      const stroke = toneColor(n.tone);
      return `
        <g>
          <rect x="${pos.x}" y="${pos.y}" width="${boxW}" height="${boxH}" rx="12" fill="${p.bgElement}" stroke="${stroke}" stroke-width="2" />
          <text x="${pos.x + boxW / 2}" y="${pos.y + (n.sublabel ? 30 : 39)}" text-anchor="middle" font-size="14" font-weight="700" fill="${p.textBright}">${esc(n.label.slice(0, 26))}</text>
          ${n.sublabel ? `<text x="${pos.x + boxW / 2}" y="${pos.y + 50}" text-anchor="middle" font-size="11" fill="${p.textMuted}">${esc(n.sublabel.slice(0, 32))}</text>` : ""}
        </g>
      `;
    })
    .join("");

  const body = `
    <div style="overflow:hidden;border-radius:12px;background:${p.bg};border:1px solid ${p.border};padding:10px">
      <svg width="100%" viewBox="0 0 ${svgW} ${svgH}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="${p.accent}" />
          </marker>
        </defs>
        ${edgeSvg}
        ${nodeSvg}
      </svg>
    </div>
  `;

  return wrapCardHtml(spec.title, spec.subtitle ?? "Elemental Architecture Diagram (offline SVG)", body, theme);
}

export function buildSummaryCardHtml(
  spec: {
    title: string;
    subtitle?: string;
    badges?: string[];
    sections: VisualCardSection[];
  },
  theme = resolveActiveVisualTheme(),
): string {
  const badgesHtml = spec.badges?.length
    ? `<div class="pill-row" style="margin-bottom:14px">${spec.badges.map((b) => `<span class="pill">${esc(b)}</span>`).join("")}</div>`
    : "";
  const gridHtml = `<div class="grid">${spec.sections
    .slice(0, 6)
    .map(
      (s) =>
        `<div class="panel"><h4>${esc(s.heading)}</h4><ul>${s.items
          .slice(0, 6)
          .map((it) => `<li>${esc(it)}</li>`)
          .join("")}</ul></div>`,
    )
    .join("")}</div>`;
  return wrapCardHtml(spec.title, spec.subtitle ?? "Aeolus Visual Card", `${badgesHtml}${gridHtml}`, theme);
}

export async function renderVisualCardToPng(
  html: string,
  opts?: { cwd?: string; dir?: string; filenamePrefix?: string; width?: number; chromePath?: string },
): Promise<{ ok: true; path: string; width: number; height: number } | { ok: false; error: string }> {
  return renderHtmlToPng(html, {
    width: opts?.width ?? 900,
    deviceScaleFactor: 2,
    cwd: opts?.cwd,
    dir: opts?.dir,
    filenamePrefix: opts?.filenamePrefix ?? "card",
    chromePath: opts?.chromePath,
  });
}
