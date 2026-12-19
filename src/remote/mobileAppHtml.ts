/**
 * Standalone iPhone-first Mobile Web Companion PWA & Widescreen Living Cockpit for `aeolus remote`.
 * Zero external CDN dependencies — works completely offline over Tailscale or LAN Wi-Fi.
 */

import { buildLivingWorldsEngineScript } from "./livingWorldsEngine.js";

export const MOBILE_MANIFEST_JSON = JSON.stringify(
  {
    name: "Aeolus",
    short_name: "Aeolus",
    description: "Open-source workbench for Google Antigravity CLI — Built by Ousia Research",
    start_url: "/",
    display: "standalone",
    background_color: "#101A16",
    theme_color: "#101A16",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any maskable",
      },
    ],
  },
  null,
  2,
);

export const MOBILE_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="26" fill="#111F1A"/>
  <rect x="9" y="9" width="110" height="110" rx="19" fill="none" stroke="#2D5A4B" stroke-width="2"/>
  <path d="M64 14v10M64 104v10M14 64h10M104 64h10" stroke="#E5BE8B" stroke-width="2" opacity="0.7"/>
  <text x="64" y="66" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-size="38" font-weight="800" letter-spacing="2" fill="#EEE7D9">AE</text>
  <path d="M36 78h56" stroke="#E5BE8B" stroke-width="2.5"/>
  <text x="64" y="96" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12" letter-spacing="2.2" fill="#9BB3A7">AEOLUS</text>
</svg>`;

const OUSIA_ORBITAL_SEAL_72 = `<svg class="ousia-seal" width="72" height="72" viewBox="0 0 154 154" fill="none" role="img" aria-label="Ousia Research orbital seal"><g fill="none" stroke="currentColor" stroke-width="1.55"><circle cx="77" cy="77" r="53"/><circle cx="77" cy="77" r="43" stroke-dasharray="2 4"/><path d="M77 10v134M10 77h134" opacity=".46"/><path d="M77 11l4 8-4 6-4-6zM77 128l4 7-4 8-4-8zM11 77l8-4 6 4-6 4zM129 77l6-4 8 4-8 4z"/><path d="M77 53c-7 0-9 9-4 13l-3 6-23 2-5 3 5 3 22 0 3 14 0 14 4 8 1-22 1 22 4-8 0-14 3-14 22 0 5-3-5-3-23-2-3-6c5-4 3-13-4-13Z" fill="currentColor" stroke="none"/><circle cx="77" cy="34" r="2.5" fill="currentColor"/><circle cx="120" cy="77" r="2.3" fill="currentColor"/><circle cx="77" cy="120" r="2.5" fill="currentColor"/><circle cx="34" cy="77" r="2.3" fill="currentColor"/></g></svg>`;
const OUSIA_ORBITAL_SEAL_24 = `<svg class="ousia-seal" width="22" height="22" viewBox="0 0 154 154" fill="none" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="5"><circle cx="77" cy="77" r="53"/><path d="M77 14v126M14 77h126" opacity=".5"/><circle cx="77" cy="77" r="16" fill="currentColor" stroke="none"/></g></svg>`;

export function buildMobileAppHtml(): string {
  const safeWorldsEngineJs = buildLivingWorldsEngineScript().replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="Aeolus" />
<meta name="theme-color" id="themeColorMeta" content="#101A16" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icon.svg" />
<title>Aeolus — Antigravity Cockpit</title>
<script>
(() => {
  try {
    const q = new URLSearchParams(location.search).get("theme");
    const saved = q === "paper" || q === "dark" ? q : localStorage.getItem("aeolus_pwa_theme");
    if (saved === "paper") {
      document.documentElement.setAttribute("data-theme", "paper");
      const m = document.getElementById("themeColorMeta");
      if (m) m.setAttribute("content", "#EEE7D9");
    }
  } catch {}
})();
</script>
<style>
  :root {
    --font-display: "Barlow Condensed", "Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", ui-sans-serif, system-ui, sans-serif;
    --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    --font-reading: "Literata", "Iowan Old Style", "Palatino Linotype", Georgia, ui-serif, serif;
    --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

    /* Field Dark (Ousia Evergreen) — Default */
    --bg: #101A16;
    --panel: #15231D;
    --elevated: #1C2E26;
    --surface2: #16261F;
    --code-bg: #0B1410;
    --user-bg: #1A3329;
    --user-border: #326A56;
    --system-bg: #13201B;
    --border: #263C32;
    --border-strong: #375647;
    --text: #E5DED1;
    --bright: #F4EFE4;
    --muted: #93A79C;
    --primary: #45A384;
    --primary-ink: #0B1612;
    --primary-soft: #17342A;
    --secondary: #E5BE8B;
    --accent: #E5BE8B;
    --ok: #58BE92;
    --ok-soft: #133126;
    --warn: #E2A84B;
    --warn-soft: #2A2112;
    --err: #D66D55;
    --err-soft: #2E1712;
    --backdrop: rgba(6, 12, 9, 0.76);
    --shadow: rgba(4, 10, 7, 0.5);
    --glass-bg: rgba(16, 26, 22, 0.72);
    --glass-strong: rgba(18, 30, 25, 0.80);
    --glass-panel: rgba(18, 31, 26, 0.68);
    --glass-user: rgba(26, 51, 41, 0.78);
    --glass-border: rgba(229, 222, 209, 0.14);
  }
  html[data-theme="paper"] {
    /* Field Light (Ousia Paper — exact Brand Bible tokens) */
    --bg: #EEE7D9;
    --panel: #E6DEC9;
    --elevated: #F5F0E5;
    --surface2: #E8E0CE;
    --code-bg: #E2D9C5;
    --user-bg: #DCE8E2;
    --user-border: #204B3E;
    --system-bg: #E7DFCE;
    --border: #C7BCA6;
    --border-strong: #87968D;
    --text: #182720;
    --bright: #0F1A15;
    --muted: #4C5D54;
    --primary: #204B3E;
    --primary-ink: #EEE7D9;
    --primary-soft: #D6E3DC;
    --secondary: #873E2D;
    --accent: #873E2D;
    --ok: #204B3E;
    --ok-soft: #D7E5DE;
    --warn: #9A6318;
    --warn-soft: #F0E3C7;
    --err: #873E2D;
    --err-soft: #EEDBD4;
    --backdrop: rgba(24, 39, 32, 0.52);
    --shadow: rgba(24, 39, 32, 0.16);
    --glass-bg: rgba(238, 231, 217, 0.78);
    --glass-strong: rgba(243, 237, 225, 0.86);
    --glass-panel: rgba(232, 224, 206, 0.76);
    --glass-user: rgba(218, 232, 225, 0.84);
    --glass-border: rgba(24, 39, 32, 0.14);
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; height: 100%; width: 100%;
    background: var(--bg); color: var(--text);
    font-family: var(--font-sans);
    font-size: 15px; line-height: 1.48; overscroll-behavior: none;
  }
  #worldCanvas {
    position: fixed; inset: 0; width: 100vw; height: 100vh;
    z-index: 0; pointer-events: none; display: block;
  }
  .app {
    position: relative; z-index: 1; background: transparent;
    display: flex; flex-direction: column; height: 100dvh; max-width: 860px; margin: 0 auto;
    padding-top: env(safe-area-inset-top);
    border-left: 1px solid var(--border); border-right: 1px solid var(--border);
  }
  .cockpit-sidebar { display: none; }
  .stage-main {
    display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0;
    background: transparent; position: relative;
  }
  @media (max-width: 899px) {
    .app { border-left: none; border-right: none; }
    header, .subbar, .chips, .composer, .studio-credit {
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
    }
    header { background: var(--glass-strong); }
    .subbar { background: var(--glass-bg); }
    .msg { background: var(--glass-bg); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }
    .msg.user { background: var(--glass-user); }
    .msg.assistant { background: var(--glass-strong); }
    .chips { background: var(--glass-bg); }
    .composer { background: var(--glass-strong); }
    .studio-credit { background: var(--glass-bg); }
  }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    padding: 9px 12px; background: var(--panel); border-bottom: 1.5px solid var(--border-strong);
    flex-shrink: 0;
  }
  .brand { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .sprite-badge {
    width: 26px; height: 26px; border-radius: 4px; border: 1px solid var(--border-strong);
    object-fit: cover; image-rendering: pixelated; background: var(--surface2);
    display: none; flex-shrink: 0;
  }
  .dot {
    width: 7px; height: 7px; border-radius: 1.5px; background: var(--warn); flex-shrink: 0;
    transform: rotate(45deg);
  }
  .dot.ok { background: var(--ok); }
  .dot.busy { background: var(--accent); animation: pulse 1.2s infinite; }
  .dot.err { background: var(--err); }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.32} }
  .title {
    font-family: var(--font-display); font-weight: 800; font-size: 16.5px;
    letter-spacing: 0.08em; text-transform: uppercase; line-height: 1;
    color: var(--bright); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .pills { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; flex-shrink: 0; }
  .pill {
    font-family: var(--font-mono); font-size: 10.5px; letter-spacing: 0.02em;
    padding: 4px 7px; border-radius: 4px; border: 1px solid var(--border-strong);
    background: var(--elevated); color: var(--text); cursor: pointer; white-space: nowrap;
    display: inline-flex; align-items: center; justify-content: center;
  }
  .pill.icon-pill { width: 28px; height: 24px; padding: 0; }
  .pill:active { opacity: 0.82; }
  .pill.primary { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
  .pill.warn { border-color: var(--warn); color: var(--warn); background: var(--warn-soft); }
  .pill.err { border-color: var(--err); color: var(--err); background: var(--err-soft); }
  .subbar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 5px 14px; font-size: 11px; letter-spacing: 0.04em; color: var(--muted);
    background: var(--surface2); border-bottom: 1px solid var(--border); flex-shrink: 0;
    font-family: var(--font-mono);
  }
  #statusText, #quotaText { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #messages {
    flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch;
    padding: 14px; display: flex; flex-direction: column; gap: 11px;
    scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent;
  }
  .msg {
    padding: 11px 13px; border-radius: 5px; border: 1px solid var(--border);
    background: var(--panel); user-select: text; -webkit-user-select: text;
    word-break: break-word;
  }
  .msg.user {
    background: var(--user-bg); border-color: var(--user-border);
    align-self: flex-end; max-width: 90%;
  }
  .msg.assistant {
    background: var(--elevated); border-color: var(--border);
    border-left: 2.5px solid var(--primary);
  }
  .msg.system {
    background: var(--system-bg); border-style: dashed; border-color: var(--border-strong);
    color: var(--muted); font-size: 12.5px; font-family: var(--font-mono);
  }
  .msg-head {
    display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;
    font-size: 10.5px; letter-spacing: 0.05em; text-transform: uppercase;
    color: var(--muted); font-family: var(--font-mono);
  }
  .copy-btn {
    background: transparent; border: 1px solid var(--border-strong); color: var(--muted);
    border-radius: 4px; padding: 2px 7px; font-size: 10.5px; font-family: var(--font-mono); cursor: pointer;
  }
  .copy-btn:active { border-color: var(--primary); color: var(--primary); }
  .msg-body { white-space: pre-wrap; color: var(--text); }
  pre.code {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 5px;
    padding: 10px; overflow-x: auto; font-family: var(--font-mono);
    font-size: 12px; line-height: 1.45; margin: 8px 0; position: relative; color: var(--bright);
  }
  .code-bar {
    display: flex; justify-content: space-between; align-items: center;
    font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--muted); margin-bottom: 6px; padding-bottom: 5px; border-bottom: 1px solid var(--border);
  }
  details.tool {
    margin-top: 8px; border: 1px solid var(--border); border-radius: 5px;
    background: var(--code-bg); padding: 6px 9px; font-size: 12px;
  }
  details.tool summary { cursor: pointer; font-family: var(--font-mono); color: var(--primary); }
  .diff-add { color: var(--ok); }
  .diff-del { color: var(--err); }
  .approval-card {
    margin: 0 12px 8px; padding: 12px; border-radius: 5px;
    background: var(--warn-soft); border: 1px solid var(--warn); border-left: 3.5px solid var(--warn);
    flex-shrink: 0;
  }
  .approval-card.sev-high { background: var(--err-soft); border-color: var(--err); border-left-color: var(--err); }
  .approval-card.sev-low { background: var(--ok-soft); border-color: var(--ok); border-left-color: var(--ok); }
  .approval-title {
    font-family: var(--font-mono); font-weight: 700; color: var(--bright);
    margin-bottom: 6px; font-size: 12.5px; letter-spacing: 0.02em;
  }
  .blast-line {
    font-weight: 700; font-size: 12.5px; padding: 6px 9px; border-radius: 4px;
    margin-bottom: 8px; background: var(--code-bg); border: 1px solid var(--border);
    line-height: 1.38; font-family: var(--font-mono);
  }
  .blast-line.sev-high { color: var(--err); border-color: var(--err); }
  .blast-line.sev-medium { color: var(--warn); border-color: var(--warn); }
  .blast-line.sev-low { color: var(--ok); border-color: var(--ok); }
  .approval-guardian { font-size: 12px; color: var(--muted); margin-bottom: 8px; font-family: var(--font-mono); }
  details.approval-details { margin-bottom: 10px; }
  details.approval-details summary {
    cursor: pointer; font-size: 12px; color: var(--primary); font-weight: 600;
    font-family: var(--font-mono); user-select: none; margin-bottom: 5px;
  }
  .approval-payload {
    max-height: 180px; overflow: auto; background: var(--code-bg); border: 1px solid var(--border);
    border-radius: 4px; padding: 8px; font-family: var(--font-mono); color: var(--bright);
    font-size: 11.5px; white-space: pre-wrap; user-select: text; -webkit-user-select: text;
  }
  .approval-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .hatch-card {
    margin: 0 12px 8px; padding: 12px; border-radius: 5px;
    background: var(--primary-soft); border: 1px solid var(--primary); border-left: 3.5px solid var(--primary);
    flex-shrink: 0;
  }
  .hatch-title { font-family: var(--font-display); font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; color: var(--bright); margin-bottom: 4px; font-size: 15px; }
  .hatch-meta { font-size: 12.5px; color: var(--text); margin-bottom: 8px; line-height: 1.45; }
  .hatch-files {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 4px;
    padding: 7px 9px; margin-bottom: 10px; font-size: 11.5px;
    font-family: var(--font-mono);
    display: flex; flex-direction: column; gap: 4px;
  }
  .hatch-file-row { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hatch-file-row b { color: var(--bright); }
  .hatch-warn { font-size: 12px; color: var(--warn); margin-bottom: 8px; font-family: var(--font-mono); }
  .hatch-banner {
    margin: 0 12px 6px; padding: 7px 11px; border-radius: 5px;
    background: var(--primary-soft); border: 1px solid var(--border-strong); flex-shrink: 0;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    font-size: 12px; color: var(--text);
  }
  .first-breath-card {
    border: 1px solid var(--primary); border-left: 3px solid var(--accent);
    background: var(--elevated); border-radius: 5px;
    padding: 15px; display: flex; flex-direction: column; gap: 9px;
  }
  .first-breath-card .fb-title {
    font-family: var(--font-display); font-weight: 800; letter-spacing: 0.06em;
    text-transform: uppercase; color: var(--bright); font-size: 17px;
  }
  .first-breath-card .fb-body { font-family: var(--font-reading); font-size: 14px; color: var(--text); line-height: 1.55; }
  .btn {
    border: 1px solid var(--border-strong); background: var(--elevated); color: var(--bright);
    padding: 9px 13px; border-radius: 5px; font-size: 13px; font-weight: 600;
    font-family: var(--font-mono); cursor: pointer;
    flex: 1; min-width: 90px; text-align: center;
  }
  .btn.ok { background: var(--ok-soft); border-color: var(--ok); color: var(--ok); }
  .btn.deny { background: var(--err-soft); border-color: var(--err); color: var(--err); }
  .btn.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-ink); }
  .chips {
    display: flex; gap: 6px; overflow-x: auto; padding: 7px 12px 6px; flex-shrink: 0;
    border-top: 1px solid var(--border); background: var(--surface2);
    scrollbar-width: none;
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    background: var(--elevated); border: 1px solid var(--border-strong); color: var(--text);
    padding: 5px 10px; border-radius: 4px; font-size: 11.5px; letter-spacing: 0.02em;
    font-family: var(--font-mono); cursor: pointer; white-space: nowrap;
  }
  .chip.chip-deck {
    background: var(--primary-soft); border-color: var(--primary); color: var(--primary); font-weight: 600;
  }
  .composer {
    display: flex; align-items: flex-end; gap: 7px;
    padding: 8px 12px 7px;
    background: var(--panel); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .composer-tool {
    height: 40px; min-width: 38px; padding: 0 9px; border-radius: 5px;
    border: 1px solid var(--border-strong); background: var(--elevated);
    color: var(--text); font-family: var(--font-mono); font-size: 14px; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
  }
  .composer-tool:active { border-color: var(--primary); color: var(--primary); }
  .composer-tool.recording { border-color: var(--err); background: var(--err-soft); color: var(--err); }
  textarea#prompt {
    flex: 1; min-height: 40px; max-height: 130px; resize: none;
    background: var(--bg); color: var(--bright); border: 1px solid var(--border-strong);
    border-radius: 5px; padding: 9px 11px; font-size: 15px; font-family: var(--font-sans);
    outline: none; line-height: 1.35;
  }
  textarea#prompt:focus { border-color: var(--primary); }
  textarea#prompt::placeholder { color: var(--muted); }
  #sendBtn {
    height: 40px; padding: 0 15px; border-radius: 5px; border: 1px solid var(--primary);
    background: var(--primary); color: var(--primary-ink); font-family: var(--font-mono);
    font-weight: 700; font-size: 12.5px; letter-spacing: 0.04em; text-transform: uppercase; cursor: pointer;
  }
  #sendBtn.stop { background: var(--err); border-color: var(--err); color: #F4EFE4; }
  .sheet-backdrop {
    position: fixed; inset: 0; background: var(--backdrop);
    display: none; align-items: flex-end; justify-content: center; z-index: 50;
  }
  .sheet-backdrop.open { display: flex; }
  .sheet {
    width: 100%; max-width: 640px; max-height: 78dvh; overflow-y: auto;
    background: var(--panel); border-top: 2px solid var(--accent); border-radius: 8px 8px 0 0;
    padding: 16px 16px calc(20px + env(safe-area-inset-bottom));
    box-shadow: 0 -10px 28px var(--shadow);
    scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent;
  }
  .sheet h3 {
    margin: 0 0 10px; font-family: var(--font-display); font-weight: 800;
    font-size: 18px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--bright);
    padding-bottom: 7px; border-bottom: 1px solid var(--border);
  }
  .sheet-row {
    padding: 10px 12px; border: 1px solid var(--border); border-radius: 5px;
    background: var(--elevated); margin-bottom: 8px; cursor: pointer;
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    color: var(--text);
  }
  .sheet-row.active { border-color: var(--primary); background: var(--primary-soft); }
  .deck-section {
    font-family: var(--font-mono); font-size: 10.5px; letter-spacing: 0.08em;
    text-transform: uppercase; color: var(--muted); margin: 12px 0 6px;
  }
  .deck-grid {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px;
  }
  .deck-tile {
    text-align: left; padding: 9px 10px; border-radius: 5px;
    border: 1px solid var(--border-strong); background: var(--elevated); color: var(--text);
    cursor: pointer; display: flex; flex-direction: column; gap: 2px;
  }
  .deck-tile:active { border-color: var(--primary); background: var(--primary-soft); }
  .deck-tile-name {
    font-family: var(--font-mono); font-size: 12px; font-weight: 700; color: var(--bright);
  }
  .deck-tile-desc { font-size: 11.5px; color: var(--muted); line-height: 1.3; }
  #toast {
    position: fixed; top: calc(56px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%);
    background: var(--elevated); border: 1px solid var(--accent); color: var(--bright);
    padding: 7px 14px; border-radius: 4px; font-family: var(--font-mono); font-size: 12px;
    display: none; z-index: 60; box-shadow: 0 8px 24px var(--shadow);
  }
  .auth-gate {
    padding: 22px 18px; display: none; flex-direction: column; gap: 12px; margin: auto 14px;
    max-width: 400px; width: calc(100% - 28px); align-self: center;
    background: var(--panel); border: 1px solid var(--border-strong);
    border-top: 2.5px solid var(--accent); border-radius: 6px;
  }
  .auth-gate.open { display: flex; }
  .auth-seal-wrap {
    display: flex; align-items: center; gap: 14px; padding-bottom: 10px;
    border-bottom: 1px solid var(--border);
  }
  .ousia-seal { color: var(--bright); flex-shrink: 0; display: block; }
  .auth-kicker {
    font-family: var(--font-mono); font-size: 10.5px; letter-spacing: 0.08em;
    text-transform: uppercase; color: var(--accent); margin-bottom: 2px;
  }
  .auth-heading {
    font-family: var(--font-display); font-weight: 800; font-size: 22px;
    letter-spacing: 0.05em; text-transform: uppercase; color: var(--bright); line-height: 1.05;
  }
  .auth-sub { font-family: var(--font-reading); font-size: 13px; color: var(--muted); line-height: 1.48; }
  .auth-gate input {
    padding: 10px 12px; border-radius: 5px; border: 1px solid var(--border-strong);
    background: var(--bg); color: var(--bright); font-size: 14px; font-family: var(--font-mono);
  }
  .auth-gate input:focus { outline: none; border-color: var(--primary); }
  .auth-credit {
    padding-top: 8px; border-top: 1px solid var(--border);
    display: flex; justify-content: space-between; align-items: center;
    color: var(--muted); font-size: 10.5px; font-family: var(--font-mono); letter-spacing: 0.03em;
  }
  .studio-credit {
    padding: 3px 12px max(6px, env(safe-area-inset-bottom));
    display: flex; justify-content: space-between; align-items: center;
    font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.03em;
    color: var(--muted); background: var(--panel); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .studio-credit a { color: inherit; text-decoration: none; }
  .conn-head {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px solid var(--border);
  }
  .conn-head h3 { margin: 0; padding: 0; border: 0; }
  .conn-head-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .conn-summary {
    font-family: var(--font-mono); font-size: 11px; color: var(--muted);
    margin-bottom: 10px; letter-spacing: 0.02em;
  }
  .conn-section {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    font-family: var(--font-mono); font-size: 10.5px; letter-spacing: 0.08em;
    text-transform: uppercase; color: var(--muted);
    margin: 14px 0 7px; padding-bottom: 4px; border-bottom: 1px solid var(--border);
  }
  .conn-group {
    font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.08em;
    text-transform: uppercase; color: var(--accent); margin: 10px 0 5px;
  }
  .conn-card {
    padding: 9px 11px; border: 1px solid var(--border); border-radius: 5px;
    background: var(--elevated); margin-bottom: 7px;
    display: flex; flex-direction: column; gap: 6px;
  }
  .conn-top {
    display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;
  }
  .conn-title {
    font-family: var(--font-mono); font-size: 12px; font-weight: 700; color: var(--bright);
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  }
  .conn-mark { font-family: var(--font-mono); font-size: 11px; }
  .conn-mark.ok { color: var(--ok); }
  .conn-mark.warn { color: var(--warn); }
  .conn-mark.err { color: var(--err); }
  .conn-mark.muted { color: var(--muted); }
  .conn-mark.zero { color: var(--primary); }
  .conn-desc {
    font-family: var(--font-reading); font-size: 12px; color: var(--muted); line-height: 1.38;
  }
  .conn-meta {
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    font-family: var(--font-mono); font-size: 10.5px; color: var(--muted);
  }
  .conn-pill {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 1px 6px; border-radius: 3px; border: 1px solid var(--border-strong);
    font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.03em;
    color: var(--muted); background: var(--code-bg); white-space: nowrap;
  }
  .conn-pill.ok { color: var(--ok); border-color: var(--ok); background: var(--ok-soft); }
  .conn-pill.warn { color: var(--warn); border-color: var(--warn); background: var(--warn-soft); }
  .conn-pill.err { color: var(--err); border-color: var(--err); background: var(--err-soft); }
  .conn-pill.zero { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
  .conn-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .conn-btn {
    border: 1px solid var(--border-strong); background: var(--panel); color: var(--bright);
    padding: 4px 9px; border-radius: 4px; font-family: var(--font-mono); font-size: 11px;
    font-weight: 600; cursor: pointer;
  }
  .conn-btn:active { border-color: var(--primary); color: var(--primary); }
  .conn-btn:disabled { opacity: 0.55; cursor: default; }
  .conn-btn.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-ink); }
  .conn-btn.danger { color: var(--err); border-color: var(--err); background: var(--err-soft); }
  .conn-probe {
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    font-family: var(--font-mono); font-size: 11px; color: var(--text);
    padding-top: 2px;
  }
  .conn-probe-detail { color: var(--muted); font-size: 10.5px; word-break: break-word; }
  .conn-key-form {
    display: none; flex-direction: column; gap: 6px;
    padding-top: 6px; border-top: 1px dashed var(--border);
  }
  .conn-key-form.open { display: flex; }
  .conn-key-input {
    width: 100%; padding: 7px 9px; border-radius: 4px;
    border: 1px solid var(--border-strong); background: var(--bg); color: var(--bright);
    font-family: var(--font-mono); font-size: 12px;
  }
  .conn-key-input:focus { outline: none; border-color: var(--primary); }

  /* ── Living Cockpit, Sky Scrubber, Companion Dock & Worlds Gallery ──────── */
  .composer-dock { position: relative; flex-shrink: 0; }
  .composer-sprite-dock {
    position: absolute; right: 18px; bottom: calc(100% + 4px);
    display: none; align-items: flex-end; justify-content: center;
    pointer-events: none; z-index: 3;
    filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.35));
  }
  .composer-sprite-dock.active { display: flex; }
  .composer-sprite-dock img, .composer-sprite-dock video {
    width: 44px; height: 44px; image-rendering: pixelated; object-fit: contain;
    border-radius: 6px; display: none;
  }
  .sky-scrubber-bar {
    display: none; align-items: center; justify-content: flex-end; gap: 6px;
    padding: 4px 12px 2px; flex-shrink: 0;
  }
  .sky-scrubber-bar.visible { display: flex; }
  .sky-scrub-pill {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 4px 10px; border-radius: 999px;
    border: 1px solid var(--glass-border); background: var(--glass-strong);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    font-family: var(--font-mono); font-size: 10.5px; color: var(--bright);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.2);
  }
  .sky-scrub-toggle {
    border: none; background: transparent; color: var(--bright); padding: 0;
    font-family: var(--font-mono); font-size: 10.5px; letter-spacing: 0.05em;
    cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
  }
  .sky-scrub-toggle:hover { color: var(--accent); }
  .sky-scrub-controls {
    display: none; align-items: center; gap: 7px;
  }
  .sky-scrub-pill.expanded .sky-scrub-controls { display: inline-flex; }
  .sky-scrub-range {
    width: 132px; accent-color: var(--primary); cursor: pointer;
  }
  .sky-scrub-btn {
    border: 1px solid var(--glass-border); background: var(--elevated); color: var(--muted);
    border-radius: 999px; padding: 1px 7px; font-family: var(--font-mono);
    font-size: 10px; cursor: pointer;
  }
  .sky-scrub-btn:hover { color: var(--bright); border-color: var(--primary); }
  .worlds-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 10px;
    margin-bottom: 12px;
  }
  .world-card {
    display: flex; flex-direction: column; text-align: left;
    border: 1px solid var(--border-strong); border-radius: 9px; overflow: hidden;
    background: var(--elevated); color: var(--text); padding: 0; cursor: pointer;
    transition: border-color 140ms ease, transform 140ms ease;
  }
  .world-card:hover { border-color: var(--primary); transform: translateY(-1px); }
  .world-card.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .world-preview-wrap {
    position: relative; width: 100%; aspect-ratio: 16 / 9; background: #0B1410; overflow: hidden;
  }
  .world-preview-canvas { width: 100%; height: 100%; display: block; }
  .world-active-badge {
    position: absolute; top: 6px; right: 6px; padding: 1px 6px; border-radius: 999px;
    background: var(--accent); color: #101A16; font-family: var(--font-mono);
    font-size: 9px; font-weight: 700; letter-spacing: 0.06em;
  }
  .world-card-body { padding: 7px 9px 9px; display: flex; flex-direction: column; gap: 3px; }
  .world-card-title {
    display: flex; align-items: center; justify-content: space-between; gap: 4px;
    font-family: var(--font-mono); font-size: 11.5px; font-weight: 700; color: var(--bright);
  }
  .world-card-tag {
    font-family: var(--font-mono); font-size: 9px; color: var(--muted);
    border: 1px solid var(--border); border-radius: 3px; padding: 0 4px; text-transform: uppercase;
  }
  .world-card-desc {
    font-size: 11px; color: var(--muted); line-height: 1.32;
  }
  .worlds-controls {
    display: flex; flex-direction: column; gap: 10px;
    padding: 11px 12px; border-radius: 8px;
    border: 1px solid var(--border); background: var(--code-bg);
  }
  .worlds-ctrl-row {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    font-family: var(--font-mono); font-size: 11.5px; color: var(--text);
  }
  .worlds-loc-grid {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; width: 100%;
  }
  @media (max-width: 560px) {
    .worlds-loc-grid { grid-template-columns: 1fr 1fr; }
    .worlds-loc-label { grid-column: span 2; }
  }
  .worlds-input {
    width: 100%; padding: 6px 8px; border-radius: 5px;
    border: 1px solid var(--border-strong); background: var(--bg); color: var(--bright);
    font-family: var(--font-mono); font-size: 11.5px;
  }

  /* ── Widescreen Desktop Cockpit (>= 900px) ──────────────────────────────── */
  @media (min-width: 900px) {
    .app {
      max-width: none; width: 100%; height: 100dvh; overflow: hidden;
      display: grid; grid-template-columns: 252px minmax(0, 1fr);
      padding-top: 0; border-left: none; border-right: none;
    }
    .cockpit-sidebar {
      display: flex; flex-direction: column; gap: 10px; min-height: 0; overflow-y: auto;
      padding: 16px 13px 14px;
      background: var(--glass-panel);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      border-right: 1px solid var(--glass-border);
      scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent;
    }
    .sb-brand {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 2px 2px 10px; border-bottom: 1px solid var(--glass-border);
    }
    .sb-brand-left {
      display: flex; align-items: center; gap: 7px; min-width: 0; color: var(--bright);
    }
    .sb-wordmark {
      font-family: var(--font-display); font-weight: 800; font-size: 18px;
      letter-spacing: 0.08em; text-transform: uppercase; line-height: 1;
    }
    .sb-world-pill {
      font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.02em;
      padding: 3px 8px; border-radius: 999px;
      border: 1px solid var(--accent); background: rgba(229, 190, 139, 0.12);
      color: var(--bright); cursor: pointer; white-space: nowrap;
      max-width: 112px; overflow: hidden; text-overflow: ellipsis;
    }
    .sb-world-pill:hover { background: rgba(229, 190, 139, 0.22); }
    .sb-new-btn {
      width: 100%; padding: 9px 12px; border-radius: 8px;
      border: 1px solid var(--primary); background: var(--primary); color: var(--primary-ink);
      font-family: var(--font-mono); font-size: 12px; font-weight: 700;
      letter-spacing: 0.03em; cursor: pointer; text-align: left;
    }
    .sb-new-btn:hover { filter: brightness(1.06); }
    .sb-nav {
      display: flex; flex-direction: column; gap: 3px;
    }
    .sb-nav-btn {
      display: flex; align-items: center; justify-content: space-between;
      width: 100%; padding: 7px 10px; border-radius: 7px;
      border: 1px solid transparent; background: transparent; color: var(--text);
      font-family: var(--font-mono); font-size: 11.5px; letter-spacing: 0.02em;
      cursor: pointer; text-align: left;
    }
    .sb-nav-btn:hover {
      background: var(--glass-bg); border-color: var(--glass-border); color: var(--bright);
    }
    .sb-nav-glyph { color: var(--muted); font-size: 10.5px; }
    .sb-world-card {
      margin-top: auto; padding: 10px 11px; border-radius: 10px;
      border: 1px solid var(--glass-border); background: var(--glass-bg);
      display: flex; flex-direction: column; gap: 5px;
    }
    .sb-world-card-head {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.06em;
      text-transform: uppercase; color: var(--accent);
    }
    .sb-world-coords {
      font-family: var(--font-mono); font-size: 11px; color: var(--bright);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .sb-world-readout {
      font-family: var(--font-mono); font-size: 10.5px; color: var(--muted); line-height: 1.38;
    }
    .sb-card-actions { display: flex; gap: 6px; margin-top: 3px; }
    .sb-mini-btn {
      flex: 1; padding: 5px 8px; border-radius: 6px;
      border: 1px solid var(--glass-border); background: var(--elevated);
      color: var(--text); font-family: var(--font-mono); font-size: 10.5px; cursor: pointer;
    }
    .sb-mini-btn:hover { border-color: var(--primary); color: var(--bright); }

    .stage-main {
      padding: 14px 28px 12px; height: 100dvh; overflow: hidden;
    }
    header {
      max-width: 820px; width: 100%; margin: 0 auto 6px;
      border-radius: 14px; border: 1px solid var(--glass-border);
      background: var(--glass-strong);
      backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
      padding: 9px 14px;
    }
    .subbar {
      max-width: 820px; width: 100%; margin: 0 auto 4px;
      border-radius: 9px; border: 1px solid var(--glass-border);
      background: var(--glass-bg);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
    }
    #messages {
      max-width: 820px; width: 100%; margin: 0 auto;
      padding: 14px 4px 20px; background: transparent;
    }
    .msg {
      background: var(--glass-bg);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      border-color: var(--glass-border); border-radius: 10px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
    }
    .msg.user { background: var(--glass-user); }
    .msg.assistant { background: var(--glass-strong); }
    .msg.system { background: var(--glass-bg); }
    #liveStepsBar, .approval-card, .hatch-card, .hatch-banner {
      max-width: 820px; width: 100%; margin-left: auto; margin-right: auto;
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    }
    .auth-gate {
      background: var(--glass-strong);
      backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.34);
      border-radius: 14px;
    }
    .sky-scrubber-bar {
      max-width: 820px; width: 100%; margin: 0 auto 4px; padding: 0 2px;
    }
    .chips {
      max-width: 820px; width: 100%; margin: 0 auto 7px;
      border: none; background: transparent; padding: 2px 2px;
    }
    .chip {
      background: var(--glass-bg); border-color: var(--glass-border);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      border-radius: 999px; padding: 4px 11px;
    }
    .composer-dock {
      max-width: 820px; width: 100%; margin: 0 auto;
    }
    .composer {
      border-radius: 22px; padding: 8px 10px 8px 12px;
      border: 1px solid var(--glass-border);
      background: var(--glass-strong);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.28);
    }
    textarea#prompt {
      border-radius: 14px; background: rgba(11, 20, 16, 0.48);
    }
    html[data-theme="paper"] textarea#prompt {
      background: rgba(255, 252, 245, 0.72);
    }
    #sendBtn { border-radius: 14px; }
    .studio-credit {
      max-width: 820px; width: 100%; margin: 6px auto 0;
      padding: 0 6px; background: transparent; border: none; opacity: 0.78;
    }
    .sheet-backdrop { align-items: center; padding: 24px; }
    .sheet {
      max-width: 780px; max-height: 84dvh; border-radius: 14px;
      border: 1px solid var(--glass-border); border-top: 2px solid var(--accent);
      background: var(--glass-strong);
      backdrop-filter: blur(22px); -webkit-backdrop-filter: blur(22px);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42);
    }
  }
</style>
</head>
<body>
<canvas id="worldCanvas" aria-hidden="true"></canvas>
<div class="app">
  <aside class="cockpit-sidebar" id="cockpitSidebar" aria-label="Aeolus Navigation">
    <div class="sb-brand">
      <div class="sb-brand-left">
        ${OUSIA_ORBITAL_SEAL_24}
        <span class="sb-wordmark">AEOLUS</span>
      </div>
      <button class="sb-world-pill" id="sidebarWorldPill" type="button" data-sheet="worlds" title="Open Living Worlds Gallery">Far Watch</button>
    </div>
    <button class="sb-new-btn" id="sidebarNewBtn" type="button">+ New chat</button>
    <nav class="sb-nav" aria-label="Cockpit sections">
      <button class="sb-nav-btn" type="button" data-sheet="sessions"><span>Sessions</span><span class="sb-nav-glyph">S</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="work"><span>Work Ledger</span><span class="sb-nav-glyph">W</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="connections"><span>Connections</span><span class="sb-nav-glyph">C</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="packs"><span>Skills</span><span class="sb-nav-glyph">K</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="worlds"><span>Worlds</span><span class="sb-nav-glyph">O</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="briefing"><span>Briefing</span><span class="sb-nav-glyph">B</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="recall"><span>Recall</span><span class="sb-nav-glyph">R</span></button>
      <button class="sb-nav-btn" type="button" data-sheet="about"><span>About</span><span class="sb-nav-glyph">?</span></button>
    </nav>
    <div class="sb-world-card" id="sidebarWorldCard">
      <div class="sb-world-card-head">
        <span id="sidebarWorldName">Far Watch</span>
        <span id="sidebarWorldMode">LIVE</span>
      </div>
      <div class="sb-world-coords" id="sidebarWorldCoords">Resolving sky…</div>
      <div class="sb-world-readout" id="sidebarWorldReadout">Observatory dome ready</div>
      <div class="sb-card-actions">
        <button class="sb-mini-btn" id="sidebarThemeBtn" type="button">◐ Theme</button>
        <button class="sb-mini-btn" id="sidebarWorldsBtn" type="button" data-sheet="worlds">Gallery</button>
      </div>
    </div>
  </aside>

  <div class="stage-main">
  <header>
    <div class="brand">
      <div id="connDot" class="dot"></div>
      <video id="spriteVid" class="sprite-badge" autoplay loop muted playsinline></video>
      <img id="spriteImg" class="sprite-badge" alt="Companion" />
      <div class="title" id="headerTitle">AEOLUS</div>
    </div>
    <div class="pills">
      <button class="pill primary" id="modelPill" type="button">model</button>
      <button class="pill" id="sessionsPill" type="button">sessions</button>
      <button class="pill" id="pausePill" type="button">pause</button>
      <button class="pill icon-pill" id="themeToggleBtn" type="button" title="Switch Field Dark / Paper theme" aria-label="Toggle Field Dark or Paper theme"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/></svg></button>
    </div>
  </header>

  <div class="subbar">
    <span id="statusText">Connecting…</span>
    <span id="quotaText"></span>
  </div>

  <div id="authGate" class="auth-gate">
    <div class="auth-seal-wrap">
      ${OUSIA_ORBITAL_SEAL_72}
      <div>
        <div class="auth-kicker">Field Instrument</div>
        <div class="auth-heading">Connect to Aeolus</div>
      </div>
    </div>
    <div class="auth-sub">Open-source workbench for Google Antigravity CLI. Scan the QR code printed by <code>aeolus remote</code> or paste your bearer token below.</div>
    <input id="tokenInput" type="password" placeholder="Bearer token" autocomplete="off" />
    <button class="btn primary" id="tokenSaveBtn" type="button">Connect</button>
    <div class="auth-credit">
      <span>Built by Ousia Research</span>
      <span>ousiaresearch.xyz</span>
    </div>
  </div>

  <main id="messages"></main>

  <div id="liveStepsBar" style="display:none;margin:0 12px 6px;padding:8px 10px;border-radius:5px;background:var(--surface2);border:1px solid var(--border-strong);font-family:var(--font-mono);font-size:11.5px;line-height:1.45"></div>
  <div id="onboardingHost"></div>
  <div id="approvalHost"></div>

  <div class="sky-scrubber-bar" id="skyScrubber">
    <div class="sky-scrub-pill" id="skyScrubPill">
      <button class="sky-scrub-toggle" id="skyScrubToggleBtn" type="button" title="Scrub sky time -12h to +12h">LIVE · ↻</button>
      <div class="sky-scrub-controls">
        <span style="color:var(--muted)">-12h</span>
        <input class="sky-scrub-range" id="skyScrubRange" type="range" min="-720" max="720" step="15" value="0" aria-label="Sky time offset in minutes" />
        <span style="color:var(--muted)">+12h</span>
        <span id="skyScrubReadout" style="min-width:46px;text-align:right">LIVE</span>
        <button class="sky-scrub-btn" id="skyScrubLiveBtn" type="button">LIVE</button>
        <button class="sky-scrub-btn" id="skyScrubCloseBtn" type="button" aria-label="Collapse sky scrubber">×</button>
      </div>
    </div>
  </div>

  <div class="chips">
    <button class="chip chip-deck" data-sheet="deck" type="button">⊞ deck</button>
    <button class="chip" data-sheet="worlds" type="button">worlds</button>
    <button class="chip" data-sheet="work" type="button">work</button>
    <button class="chip" data-sheet="briefing" type="button">briefing</button>
    <button class="chip" data-sheet="recall" type="button">recall</button>
    <button class="chip" data-sheet="missions" type="button">missions</button>
    <button class="chip" data-prompt="/compact" type="button">/compact</button>
    <button class="chip" data-action="new" type="button">/new</button>
  </div>

  <div class="composer-dock">
    <div class="composer-sprite-dock" id="composerSpriteDock" aria-hidden="true">
      <video id="composerSpriteVid" autoplay loop muted playsinline></video>
      <img id="composerSpriteImg" alt="" />
    </div>
    <div class="composer">
      <input id="fileInput" type="file" accept="image/*,audio/*,.md,.txt,.json,.ts,.js,.py" style="display:none" />
      <input id="cameraInput" type="file" accept="image/*" capture="environment" style="display:none" />
      <button class="composer-tool" id="lookBtn" type="button" title="Look — snap photo with camera" aria-label="Snap photo with camera"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></button>
      <button class="composer-tool" id="uploadBtn" type="button" title="Attach image, audio or file" aria-label="Attach file"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>
      <button class="composer-tool" id="voiceBtn" type="button" title="Record voice note (native agy audio)" aria-label="Record voice note"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg></button>
      <textarea id="prompt" rows="1" placeholder="Message Aeolus…"></textarea>
      <button id="sendBtn" type="button">Send</button>
    </div>
  </div>
  <div class="studio-credit">
    <span>Built by Ousia Research</span>
    <a href="https://ousiaresearch.xyz" target="_blank" rel="noopener noreferrer">ousiaresearch.xyz</a>
  </div>
  </div>
</div>

<template id="fieldDeckTemplate">
  <h3>Field Deck</h3>
  <div class="deck-section">Tools &amp; Memory</div>
  <div class="deck-grid">
    <button class="deck-tile" data-sheet="worlds" type="button"><span class="deck-tile-name">◇ worlds</span><span class="deck-tile-desc">Live sky, habitats &amp; themes</span></button>
    <button class="deck-tile" data-sheet="work" type="button"><span class="deck-tile-name">work</span><span class="deck-tile-desc">Ledger, holds &amp; reserves</span></button>
    <button class="deck-tile" data-sheet="briefing" type="button"><span class="deck-tile-name">briefing</span><span class="deck-tile-desc">Daily summary &amp; schedule</span></button>
    <button class="deck-tile" data-sheet="reminders" type="button"><span class="deck-tile-name">reminders</span><span class="deck-tile-desc">Timed pings &amp; check-ins</span></button>
    <button class="deck-tile" data-sheet="recall" type="button"><span class="deck-tile-name">recall</span><span class="deck-tile-desc">Deep knowledge vault</span></button>
    <button class="deck-tile" data-sheet="missions" type="button"><span class="deck-tile-name">missions</span><span class="deck-tile-desc">Autonomous goal runs</span></button>
    <button class="deck-tile" data-sheet="journal" type="button"><span class="deck-tile-name">journal</span><span class="deck-tile-desc">Daily notes &amp; log</span></button>
    <button class="deck-tile" data-sheet="flows" type="button"><span class="deck-tile-name">flows</span><span class="deck-tile-desc">Saved workflows</span></button>
    <button class="deck-tile" data-sheet="connections" type="button"><span class="deck-tile-name">◇ connections</span><span class="deck-tile-desc">Vault keys, health checks &amp; MCP hub</span></button>
    <button class="deck-tile" data-sheet="connect" type="button"><span class="deck-tile-name">apps</span><span class="deck-tile-desc">Composio &amp; connectors</span></button>
    <button class="deck-tile" data-sheet="projects" type="button"><span class="deck-tile-name">projects</span><span class="deck-tile-desc">Tracked workspaces</span></button>
  </div>
  <div class="deck-section">Workspace &amp; Fleet</div>
  <div class="deck-grid">
    <button class="deck-tile" data-sheet="stage" type="button"><span class="deck-tile-name">live stage</span><span class="deck-tile-desc">Sandboxed proofs &amp; sparks</span></button>
    <button class="deck-tile" data-sheet="sparks" type="button"><span class="deck-tile-name">sparks</span><span class="deck-tile-desc">Overnight curiosity log</span></button>
    <button class="deck-tile" data-sheet="gaze" type="button"><span class="deck-tile-name">gaze</span><span class="deck-tile-desc">Ambient workbench delta</span></button>
    <button class="deck-tile" data-sheet="chemistry" type="button"><span class="deck-tile-name">chemistry</span><span class="deck-tile-desc">Rhythms &amp; boundaries</span></button>
    <button class="deck-tile" data-sheet="fleet" type="button"><span class="deck-tile-name">fleet</span><span class="deck-tile-desc">Profiles &amp; council</span></button>
    <button class="deck-tile" data-sheet="packs" type="button"><span class="deck-tile-name">packs</span><span class="deck-tile-desc">Specialist packs</span></button>
    <button class="deck-tile" data-sheet="artifacts" type="button"><span class="deck-tile-name">artifacts</span><span class="deck-tile-desc">Inspect &amp; comment</span></button>
    <button class="deck-tile" data-sheet="models" type="button"><span class="deck-tile-name">models</span><span class="deck-tile-desc">Switch model &amp; effort</span></button>
    <button class="deck-tile" data-sheet="sessions" type="button"><span class="deck-tile-name">sessions</span><span class="deck-tile-desc">Resume or branch chat</span></button>
    <button class="deck-tile" data-action="copy-last" type="button"><span class="deck-tile-name">copy last</span><span class="deck-tile-desc">Copy latest reply</span></button>
  </div>
  <div class="deck-section">Session &amp; Companion</div>
  <div class="deck-grid">
    <button class="deck-tile" data-action="presence" type="button"><span class="deck-tile-name">/presence</span><span class="deck-tile-desc">Quiet hours &amp; dream</span></button>
    <button class="deck-tile" data-action="voice" type="button"><span class="deck-tile-name">/voice</span><span class="deck-tile-desc">Spoken reply modes</span></button>
    <button class="deck-tile" data-action="onboard" type="button"><span class="deck-tile-name">/onboard</span><span class="deck-tile-desc">Agent type &amp; identity</span></button>
    <button class="deck-tile" data-action="pivot" type="button"><span class="deck-tile-name">/pivot</span><span class="deck-tile-desc">Change active thread</span></button>
    <button class="deck-tile" data-action="toggle-theme" type="button"><span class="deck-tile-name">theme</span><span class="deck-tile-desc">Toggle Dark / Paper</span></button>
    <button class="deck-tile" data-sheet="about" type="button"><span class="deck-tile-name">about</span><span class="deck-tile-desc">Aeolus &amp; Ousia Research</span></button>
  </div>
</template>

<div id="sheetBackdrop" class="sheet-backdrop">
  <div class="sheet" id="sheetContent"></div>
</div>
<div id="toast"></div>

<script>
${safeWorldsEngineJs}
</script>

<script>
(() => {
  const qs = new URLSearchParams(location.search);
  let urlToken = qs.get("token");
  const initialSheet = qs.get("sheet") || "";
  if (urlToken) {
    history.replaceState({}, "", location.pathname);
  }
  let ws = null;
  let snap = null;
  let reconnectMs = 1000;
  let emptyPlaceholder = null;
  const msgNodes = new Map();
  let renderedApprovalId = null;
  let renderedOnboardingKey = null;
  let onboardingState = { active: false, pendingHatch: null };
  let availableAgentTypes = [];

  function stripHatchXml(raw) {
    if (!raw || raw.indexOf("<aeolus-hatch") === -1) return raw || "";
    let out = raw.replace(/<aeolus-hatch\\b[^>]*?(?:\\/>|>[\\s\\S]*?<\\/aeolus-hatch>)/gi, "");
    const openIdx = out.search(/<aeolus-hatch\\b/i);
    if (openIdx >= 0) out = out.slice(0, openIdx);
    return out.replace(/\\n{3,}/g, "\\n\\n").trim();
  }

  const $ = (id) => document.getElementById(id);
  const messagesEl = $("messages");
  const promptEl = $("prompt");
  const sendBtn = $("sendBtn");

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.style.display = "block";
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.style.display = "none"; }, 2400);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        showToast("Copied " + text.length + " chars");
        return;
      }
    } catch {}
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
      showToast("Copied " + text.length + " chars");
    } catch {
      showToast("Copy failed — select text directly");
    }
    ta.remove();
  }

  function esc(s) {
    return String(s || "").replace(/[&<>"]/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  }
  const escHtml = esc;
  function appendSheetNote(sc, html, style) {
    const p = document.createElement("p");
    p.style.cssText = style || "color:var(--muted);font-size:13px";
    p.innerHTML = html;
    sc.appendChild(p);
  }

  function renderRichBody(content) {
    const frag = document.createDocumentFragment();
    const parts = String(content || "").split(/(\`\`\`[\\s\\S]*?\`\`\`)/g);
    for (const part of parts) {
      if (part.startsWith("\`\`\`") && part.endsWith("\`\`\`")) {
        const inner = part.slice(3, -3);
        const nl = inner.indexOf("\\n");
        const lang = nl >= 0 ? inner.slice(0, nl).trim() : "";
        const code = nl >= 0 ? inner.slice(nl + 1) : inner;
        const pre = document.createElement("pre");
        pre.className = "code";
        const bar = document.createElement("div");
        bar.className = "code-bar";
        bar.innerHTML = "<span>" + esc(lang || "code") + "</span>";
        const btn = document.createElement("button");
        btn.className = "copy-btn";
        btn.type = "button";
        btn.textContent = "Copy";
        btn.onclick = () => copyText(code);
        bar.appendChild(btn);
        const codeEl = document.createElement("code");
        codeEl.textContent = code;
        pre.appendChild(bar);
        pre.appendChild(codeEl);
        frag.appendChild(pre);
      } else if (part) {
        const fileTags = [];
        const cleaned = part.replace(/<aeolus-send-file\\s+([^>]*?)\\/>/gi, (_m, attrs) => {
          const pm = attrs.match(/path=["']([^"']+)["']/i);
          const cm = attrs.match(/caption=["']([^"']+)["']/i);
          if (pm && pm[1]) fileTags.push({ path: pm[1], caption: cm ? cm[1] : "" });
          return "";
        }).trim();
        if (cleaned) {
          const div = document.createElement("div");
          div.className = "msg-body";
          div.textContent = cleaned;
          frag.appendChild(div);
        }
        for (const f of fileTags) {
          const isImg = /\\.(png|jpe?g|webp|gif)$/i.test(f.path);
          const url = "/api/file?path=" + encodeURIComponent(f.path) + (isImg ? "&inline=1" : "");
          if (isImg) {
            const img = document.createElement("img");
            img.src = url;
            img.alt = f.caption || f.path;
            img.style.cssText = "max-width:100%;border-radius:10px;margin-top:8px;border:1px solid var(--border);display:block";
            frag.appendChild(img);
          } else {
            const a = document.createElement("a");
            a.href = url;
            a.className = "pill";
            a.style.cssText = "display:inline-block;margin-top:6px;text-decoration:none";
            a.textContent = "📎 " + (f.caption || f.path.split("/").pop());
            frag.appendChild(a);
          }
        }
      }
    }
    return frag;
  }

  function formatToolBodyHtml(tc) {
    if (tc.diffText) {
      return tc.diffText.split("\\n").map((line) => {
        const cls = line.startsWith("+") ? "diff-add" : line.startsWith("-") ? "diff-del" : "";
        return "<span class='" + cls + "'>" + esc(line) + "</span>";
      }).join("\\n");
    }
    if (tc.outputText) {
      return esc(tc.outputText.slice(0, 2000));
    }
    return "";
  }

  function createMessageEntry(m) {
    const card = document.createElement("div");
    card.className = "msg " + m.role;
    card.setAttribute("data-msg-id", m.id);

    const head = document.createElement("div");
    head.className = "msg-head";
    const labelSpan = document.createElement("span");
    head.appendChild(labelSpan);

    const headBtns = document.createElement("span");
    headBtns.style.display = "inline-flex";
    headBtns.style.gap = "6px";

    const SPEAKER_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
    const speakBtn = document.createElement("button");
    speakBtn.className = "copy-btn";
    speakBtn.type = "button";
    speakBtn.innerHTML = SPEAKER_SVG;
    speakBtn.title = "Play voice reply";
    speakBtn.setAttribute("aria-label", "Play voice reply");
    speakBtn.style.display = "none";
    if (m.role === "assistant") headBtns.appendChild(speakBtn);

    const copyBtn = document.createElement("button");
    copyBtn.className = "copy-btn";
    copyBtn.type = "button";
    copyBtn.textContent = "Copy";
    copyBtn.style.display = "none";
    headBtns.appendChild(copyBtn);
    head.appendChild(headBtns);
    card.appendChild(head);

    const thoughtDet = document.createElement("details");
    thoughtDet.className = "tool";
    thoughtDet.style.display = "none";
    const thoughtSum = document.createElement("summary");
    const thoughtPre = document.createElement("pre");
    thoughtPre.className = "code";
    thoughtPre.style.margin = "6px 0 0";
    thoughtDet.appendChild(thoughtSum);
    thoughtDet.appendChild(thoughtPre);
    card.appendChild(thoughtDet);

    const bodyHost = document.createElement("div");
    card.appendChild(bodyHost);

    const toolHost = document.createElement("div");
    card.appendChild(toolHost);

    const entry = {
      card,
      labelSpan,
      speakBtn,
      copyBtn,
      thoughtDet,
      thoughtSum,
      thoughtPre,
      bodyHost,
      toolHost,
      toolNodes: new Map(),
      lastBadge: null,
      lastThought: null,
      lastContent: null,
    };
    copyBtn.onclick = () => copyText(entry.lastContent || "");
    speakBtn.onclick = () => speakMessageText(entry.lastContent || "", speakBtn);
    return entry;
  }

  let activeVoiceAudio = null;
  let activeVoiceUrl = null;
  async function speakMessageText(text, btn) {
    if (!text) return;
    if (activeVoiceAudio) {
      try { activeVoiceAudio.pause(); } catch {}
      activeVoiceAudio = null;
    }
    if (activeVoiceUrl) {
      try { URL.revokeObjectURL(activeVoiceUrl); } catch {}
      activeVoiceUrl = null;
    }
    const prevHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || "Voice unavailable — configure /tools or /voice");
        return;
      }
      const blob = await res.blob();
      const audioUrl = URL.createObjectURL(blob);
      const audio = new Audio(audioUrl);
      activeVoiceAudio = audio;
      activeVoiceUrl = audioUrl;
      const cleanup = () => {
        if (activeVoiceUrl === audioUrl) activeVoiceUrl = null;
        if (activeVoiceAudio === audio) activeVoiceAudio = null;
        try { URL.revokeObjectURL(audioUrl); } catch {}
      };
      audio.onended = cleanup;
      audio.onerror = cleanup;
      await audio.play();
    } catch {
      showToast("Could not play voice audio");
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = prevHtml; }
    }
  }

  function patchMessageEntry(entry, m) {
    const badge = m.role === "user" ? "YOU" : (m.proactive ? "✦ CHECK-IN · " : "") + (m.modelBadge || m.role.toUpperCase());
    if (entry.lastBadge !== badge) {
      entry.labelSpan.textContent = badge;
      entry.lastBadge = badge;
    }

    const thoughtText = m.thought || "";
    if (entry.lastThought !== thoughtText) {
      entry.lastThought = thoughtText;
      if (thoughtText) {
        entry.thoughtDet.style.display = "";
        entry.thoughtSum.textContent = "Reasoning (" + thoughtText.length + " chars)";
        entry.thoughtPre.textContent = thoughtText;
      } else {
        entry.thoughtDet.style.display = "none";
      }
    }

    const rawContent = m.role === "assistant" ? stripHatchXml(m.content || "") : (m.content || "");
    const stageRefs = [];
    const contentText = rawContent.replace(/<aeolus-stage\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/aeolus-stage>)/gi, (_all, attrs, inner) => {
      const tm = attrs.match(/\\btitle\\s*=\\s*(?:"([^"]+)"|'([^']+)')/i);
      const pm = attrs.match(/\\bpath\\s*=\\s*(?:"([^"]+)"|'([^']+)')/i);
      stageRefs.push({ title: (tm && (tm[1] || tm[2])) || (inner || "").trim() || "Interactive Proof", path: (pm && (pm[1] || pm[2])) || "" });
      return "";
    }).trim();
    if (entry.lastContent !== rawContent) {
      entry.lastContent = rawContent;
      entry.copyBtn.style.display = contentText ? "" : "none";
      if (entry.speakBtn) entry.speakBtn.style.display = (m.role === "assistant" && contentText) ? "" : "none";
      entry.bodyHost.replaceChildren();
      if (contentText) {
        entry.bodyHost.appendChild(renderRichBody(contentText));
      }
      for (const sr of stageRefs) {
        const sBtn = document.createElement("button");
        sBtn.className = "btn primary";
        sBtn.type = "button";
        sBtn.style.marginTop = "8px";
        sBtn.style.fontFamily = "var(--font-mono)";
        sBtn.style.fontSize = "11.5px";
        sBtn.textContent = "◈ Open on Stage: " + sr.title;
        sBtn.onclick = () => openSheet("stage", sr.title);
        entry.bodyHost.appendChild(sBtn);
      }
    }

    const activeToolIds = new Set();
    for (const tc of (m.toolCalls || [])) {
      const tid = tc.toolCallId || tc.title;
      activeToolIds.add(tid);
      let tn = entry.toolNodes.get(tid);
      if (!tn) {
        const det = document.createElement("details");
        det.className = "tool";
        const sum = document.createElement("summary");
        const pre = document.createElement("pre");
        pre.className = "code";
        pre.style.margin = "6px 0 0";
        pre.style.display = "none";
        det.appendChild(sum);
        det.appendChild(pre);
        entry.toolHost.appendChild(det);
        tn = { det, sum, pre, lastSum: "", lastBody: "" };
        entry.toolNodes.set(tid, tn);
      }
      const icon = tc.status === "completed" ? "✓" : tc.status === "failed" ? "✖" : "◐";
      if (window.aeolusDesktop) {
        const family = String(tc.kind || tc.title || "").toLowerCase().match(/^(terminal|shell|execute|command|read|view|open|edit|write|patch|delete|fetch|research|web|search|image|picture|memory|recall|agent|delegate|fork|task|background)/)?.[1];
        tn.sum.dataset.kind = family === "shell" ? "terminal" : family || "unknown";
        tn.sum.dataset.live = icon === "◐" ? "yes" : "no";
      }
      const sumText = icon + " " + (tc.title || "tool");
      if (tn.lastSum !== sumText) {
        tn.sum.textContent = sumText;
        tn.lastSum = sumText;
      }
      const bodyHtml = formatToolBodyHtml(tc);
      if (tn.lastBody !== bodyHtml) {
        tn.lastBody = bodyHtml;
        if (bodyHtml) {
          tn.pre.style.display = "";
          tn.pre.innerHTML = bodyHtml;
        } else {
          tn.pre.style.display = "none";
          tn.pre.textContent = "";
        }
      }
    }
    for (const [tid, tn] of entry.toolNodes.entries()) {
      if (!activeToolIds.has(tid)) {
        tn.det.remove();
        entry.toolNodes.delete(tid);
      }
    }
  }

  let lastSpriteState = "";
  let spriteMissing = false;
  const spriteUrlCache = new Map();
  async function updateSpriteBadge(activity) {
    if (spriteMissing) return;
    const state = activity === "thinking" ? "thinking" : (activity === "working" || activity === "tool_use") ? "working" : "idle";
    if (state === lastSpriteState) return;
    lastSpriteState = state;
    const vid = $("spriteVid");
    const img = $("spriteImg");
    const dock = $("composerSpriteDock");
    const dVid = $("composerSpriteVid");
    const dImg = $("composerSpriteImg");
    if (!vid || !img) return;
    let cached = spriteUrlCache.get(state);
    if (!cached) {
      try {
        const res = await fetch("/api/sprite?state=" + encodeURIComponent(state), { credentials: "same-origin" });
        if (res.status === 404) {
          spriteMissing = true;
          vid.style.display = "none";
          img.style.display = "none";
          if (dock) dock.classList.remove("active");
          return;
        }
        if (!res.ok) return;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        const blob = await res.blob();
        cached = { url: URL.createObjectURL(blob), isVideo: ct.startsWith("video/") };
        spriteUrlCache.set(state, cached);
      } catch {
        return;
      }
    }
    if (lastSpriteState !== state) return;
    if (cached.isVideo) {
      img.style.display = "none";
      if (vid.src !== cached.url) vid.src = cached.url;
      vid.style.display = "block";
      vid.play().catch(() => {});
      if (dock && dVid && dImg) {
        dImg.style.display = "none";
        if (dVid.src !== cached.url) dVid.src = cached.url;
        dVid.style.display = "block";
        dock.classList.add("active");
        dVid.play().catch(() => {});
      }
    } else {
      vid.style.display = "none";
      if (img.src !== cached.url) img.src = cached.url;
      img.style.display = "block";
      if (dock && dVid && dImg) {
        dVid.style.display = "none";
        if (dImg.src !== cached.url) dImg.src = cached.url;
        dImg.style.display = "block";
        dock.classList.add("active");
      }
    }
  }

  // Desktop-only presentation metadata. Never forward text, IDs or response objects.
  let windTurn, windSession, windEnd, windBlocked, windOffline = false;
  const sealIds = new Map();
  function publishWind(s, event) {
    if (!window.aeolusDesktop || !s) return;
    const messages = s.messages || [];
    const last = messages.at(-1);
    const id = messages.findLast(x => x.role === "user")?.id;
    const accepted = windSession === s.sessionId && id && id !== windTurn && last?.role === "user" && s.activity === "thinking";
    if (id !== windTurn || windSession !== s.sessionId) { windEnd = null; windBlocked = false; }
    const ap = s.pendingApproval;
    if (windOffline || s.activity === "error" || s.statusNote === "Cancelled" || s.statusNote === "Permission denied" ||
        (event?.type === "permission_resolved" && ap && ap.approvalId === event.approvalId &&
         (!event.optionId || !ap.options?.some(o => o.optionId === event.optionId && o.kind?.startsWith("allow"))))) {
      windEnd = null; windBlocked = true;
    }
    windTurn = id; windSession = s.sessionId;
    if (event?.type === "turn_done" && id && id === event.requestId && !s.pendingApproval && !windOffline && ["thinking","working","tool_use"].includes(s.activity)) {
      windEnd = !windBlocked && event.stopReason === "end_turn" ? "complete" : event.stopReason === "cancelled" ? "interrupted" : null;
    }
    const root = document.documentElement.dataset;
    const key = s.cwd || "default";
    if (!sealIds.has(key)) sealIds.set(key, crypto.getRandomValues(new Uint32Array(1))[0]);
    root.seal = sealIds.get(key);
    root.thread = messages.length ? "yes" : "no";
    const active = last?.role === "assistant" && (last.toolCalls || []).some(t => ["pending","in_progress"].includes(t.status));
    root.activity = windOffline ? "disconnected" : s.activity === "error" ? "error" : s.pendingApproval ? "approval" :
      s.statusNote === "Cancelled" ? "interrupted" : s.activity === "idle" ? windEnd || "idle" :
      active || s.activity === "tool_use" ? "tool" : s.activity === "thinking" ? "thinking" :
      s.activity === "working" && last?.streaming ? "streaming" : "idle";
    document.dispatchEvent(new Event(accepted ? "wind-send" : "wind-sync"));
  }

  function renderSnapshot(s) {
    publishWind(s);
    snap = s;
    const busy = ["thinking","working","tool_use"].includes(s.activity);
    const dot = $("connDot");
    dot.className = "dot " + (s.paused ? "err" : busy ? "busy" : s.activity === "error" ? "err" : "ok");
    void updateSpriteBadge(s.activity);
    syncWorldActivity(s);
    $("headerTitle").textContent = s.sessionTitle || "ANTIGRAVITY";
    const curModel = (s.models || []).find((m) => m.modelId === s.currentModelId);
    $("modelPill").textContent = curModel ? curModel.name.replace(/^Gemini \\d+\\s*/i, "G ").slice(0, 14) : (s.currentModelId || "model").slice(0, 14);
    $("pausePill").textContent = s.paused ? "PAUSED" : "pause";
    $("pausePill").className = "pill " + (s.paused ? "err" : "");
    $("statusText").textContent = (s.paused ? "ESTOP PAUSED · " : "") + (s.statusNote || s.activity || "Ready");

    const qParts = [];
    if (s.quota && s.quota.gemini && s.quota.gemini.fiveHour && typeof s.quota.gemini.fiveHour.remainingPct === "number") qParts.push("G:" + s.quota.gemini.fiveHour.remainingPct + "%");
    if (s.quota && s.quota.thirdParty && s.quota.thirdParty.fiveHour && typeof s.quota.thirdParty.fiveHour.remainingPct === "number") qParts.push("C:" + s.quota.thirdParty.fiveHour.remainingPct + "%");
    if (s.contextUsage && s.contextUsage.size > 0) {
      const pct = Math.min(100, Math.round((s.contextUsage.used / s.contextUsage.size) * 100));
      qParts.push("ctx:" + pct + "%");
    }
    if (s.cacheWarmth && s.cacheWarmth.label) {
      const hr = typeof s.cacheWarmth.hitRatePct === "number" ? " ◎" + Math.round(s.cacheWarmth.hitRatePct) + "%" : "";
      qParts.push(s.cacheWarmth.label + hr);
    }
    $("quotaText").textContent = qParts.join(" · ");

    sendBtn.textContent = busy ? "Stop" : "Send";
    sendBtn.className = busy ? "stop" : "";

    if (s.onboarding) onboardingState = s.onboarding;

    const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
    const list = s.messages || [];
    if (list.length === 0) {
      for (const entry of msgNodes.values()) entry.card.remove();
      msgNodes.clear();
      if (!emptyPlaceholder) {
        emptyPlaceholder = document.createElement("div");
        messagesEl.appendChild(emptyPlaceholder);
      }
      if (onboardingState && onboardingState.active && !onboardingState.pendingHatch) {
        emptyPlaceholder.className = "first-breath-card";
        emptyPlaceholder.innerHTML =
          "<div class='fb-title'>🌬 First Breath — Aeolus</div>" +
          "<div class='fb-body'>The winds are still. A fresh Aeolus instance just woke up — no name, no preset persona, no assumptions yet.<br><br>Just reply naturally to shape who we are to each other: what would you like to call me, what vibe fits you best, and what should I call you?</div>";
        const fbActions = document.createElement("div");
        fbActions.className = "approval-actions";
        const skipBtn = document.createElement("button");
        skipBtn.className = "btn";
        skipBtn.type = "button";
        skipBtn.textContent = "✕ Skip onboarding";
        skipBtn.onclick = () => sendAction({ type: "hatch_skip" });
        fbActions.appendChild(skipBtn);
        emptyPlaceholder.appendChild(fbActions);
      } else {
        emptyPlaceholder.className = "msg system";
        emptyPlaceholder.textContent = "Connected to " + (s.agentInfo || "Antigravity ACP") + " in " + s.cwd + ". Send a prompt below.";
      }
    } else {
      if (emptyPlaceholder) {
        emptyPlaceholder.remove();
        emptyPlaceholder = null;
      }
      const nextIds = new Set(list.map((m) => m.id));
      for (const [id, entry] of msgNodes.entries()) {
        if (!nextIds.has(id)) {
          entry.card.remove();
          msgNodes.delete(id);
        }
      }
      for (const m of list) {
        let entry = msgNodes.get(m.id);
        if (!entry) {
          entry = createMessageEntry(m);
          msgNodes.set(m.id, entry);
          messagesEl.appendChild(entry.card);
        }
        patchMessageEntry(entry, m);
      }
    }
    if (atBottom) messagesEl.scrollTop = messagesEl.scrollHeight;

    renderOnboardingHost(onboardingState, list.length);

    const ah = $("approvalHost");
    const nextApprovalId = s.pendingApproval ? s.pendingApproval.approvalId : null;
    if (nextApprovalId !== renderedApprovalId) {
      renderedApprovalId = nextApprovalId;
      ah.innerHTML = "";
      if (s.pendingApproval) {
        const ap = s.pendingApproval;
        const br = ap.blastRadius || null;
        const sev = br && br.severity ? br.severity : "medium";
        const card = document.createElement("div");
        card.className = "approval-card sev-" + sev;
        const detail = ap.detailPreview || null;
        const payloadText = detail && detail.body
          ? detail.body
          : (typeof ap.rawInput === "string" ? ap.rawInput : JSON.stringify(ap.rawInput || {}, null, 2));
        let cardHtml = "<div class='approval-title'>⚠ Permission Required: " + esc(ap.title) + "</div>";
        if (br && br.oneLine) {
          cardHtml += "<div class='blast-line sev-" + esc(sev) + "'>" + esc(br.oneLine) + "</div>";
        }
        if (ap.guardianVerdict) {
          const gv = ap.guardianVerdict;
          cardHtml += "<div class='approval-guardian'>◈ Guardian (" + esc(gv.decision) + " · " + esc(gv.risk) + "): " + esc(gv.reason || "") + "</div>";
        }
        if (payloadText) {
          const summaryLabel = detail && detail.isPatch
            ? ("View Patch (" + esc(detail.headline || "diff") + ")")
            : ("View Details (" + esc((detail && detail.headline) || "payload") + ")");
          const openAttr = (!detail || !detail.isPatch) && payloadText.length <= 100 && payloadText.indexOf("\\n") === -1 ? " open" : "";
          const formattedBody = detail && detail.filetype === "diff"
            ? payloadText.split("\\n").map((ln) => {
                if (ln.startsWith("+") && !ln.startsWith("+++")) return "<span class='diff-add'>" + esc(ln) + "</span>";
                if (ln.startsWith("-") && !ln.startsWith("---")) return "<span class='diff-del'>" + esc(ln) + "</span>";
                return esc(ln);
              }).join("\\n")
            : esc(payloadText);
          cardHtml += "<details class='approval-details'" + openAttr + "><summary>" + summaryLabel + "</summary><div class='approval-payload'>" + formattedBody + "</div></details>";
        }
        card.innerHTML = cardHtml;
        const actions = document.createElement("div");
        actions.className = "approval-actions";
        let hasAlways = false;
        for (const opt of (ap.options || [])) {
          if (opt.kind === "allow_always" || String(opt.optionId || "").toLowerCase().includes("always")) hasAlways = true;
          const b = document.createElement("button");
          const isDeny = opt.kind.includes("reject");
          b.className = "btn " + (isDeny ? "deny" : "ok");
          b.type = "button";
          b.textContent = opt.name;
          b.onclick = () => sendAction({ type: "permission", approvalId: ap.approvalId, optionId: opt.optionId });
          actions.appendChild(b);
        }
        if (!hasAlways && (ap.options || []).length > 0) {
          const ab = document.createElement("button");
          ab.className = "btn primary";
          ab.type = "button";
          ab.textContent = "✓ Always";
          ab.onclick = () => sendAction({ type: "permission_always", approvalId: ap.approvalId });
          actions.appendChild(ab);
        }
        card.appendChild(actions);
        ah.appendChild(card);
      }
    }
  }

  function openHatchFilesSheet(rec) {
    const sc = $("sheetContent");
    sc.innerHTML = "<h3>🌬 Staged Hatch Files (" + esc(rec.agentType || "default") + ")</h3>";
    for (const f of (rec.files || [])) {
      const box = document.createElement("div");
      box.style.marginBottom = "12px";
      box.innerHTML =
        "<div style='font-weight:700;color:var(--primary);font-size:13px;margin-bottom:4px'>" +
        esc(f.name) + " <span style='color:var(--muted);font-weight:400'>(" + f.bytes + "B · ~" + f.tokens + " tok)</span></div>" +
        "<pre class='code' style='max-height:220px;white-space:pre-wrap'>" + esc((f.content || "").trimEnd()) + "</pre>";
      sc.appendChild(box);
    }
    const actions = document.createElement("div");
    actions.className = "approval-actions";
    const approveBtn = document.createElement("button");
    approveBtn.className = "btn ok";
    approveBtn.type = "button";
    approveBtn.textContent = "✓ Hatch & Activate";
    approveBtn.onclick = () => { sendAction({ type: "hatch_approve", hatchId: rec.id }); closeSheet(); };
    const closeBtn = document.createElement("button");
    closeBtn.className = "btn";
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.onclick = closeSheet;
    actions.appendChild(approveBtn);
    actions.appendChild(closeBtn);
    sc.appendChild(actions);
    $("sheetBackdrop").classList.add("open");
  }

  function renderOnboardingHost(ob, msgCount) {
    const host = $("onboardingHost");
    if (!host) return;
    const pending = ob && ob.pendingHatch ? ob.pendingHatch : null;
    const key = pending
      ? ("hatch:" + pending.id + ":" + pending.status)
      : (ob && ob.active && msgCount > 0 ? "active-banner" : "none");
    if (key === renderedOnboardingKey) return;
    renderedOnboardingKey = key;
    host.innerHTML = "";

    if (pending) {
      const card = document.createElement("div");
      card.className = "hatch-card";
      const sum = pending.summary || {};
      const metaLines = [];
      if (sum.agentName) metaLines.push("Name: <b>" + esc(sum.agentName) + "</b>" + (sum.sigil ? " (" + esc(sum.sigil) + ")" : ""));
      if (sum.vibe) metaLines.push("Vibe: " + esc(sum.vibe));
      if (sum.userName) metaLines.push("Human: <b>" + esc(sum.userName) + "</b>");
      const totalTok = (pending.files || []).reduce((acc, f) => acc + (f.tokens || 0), 0);
      metaLines.push("Agent type: <code>" + esc(pending.agentType || "default") + "</code> · ~" + totalTok + " tok");
      if (pending.status === "tweaking") metaLines.push("<span style='color:var(--accent)'>✏ Waiting for your tweak message…</span>");

      let html = "<div class='hatch-title'>🌬 Aeolus Hatch Card — Ready to Activate</div>";
      html += "<div class='hatch-meta'>" + metaLines.join("<br>") + "</div>";
      html += "<div class='hatch-files'>";
      for (const f of (pending.files || [])) {
        html += "<div class='hatch-file-row'><b>" + esc(f.name) + "</b> (" + f.bytes + "B · ~" + f.tokens + " tok)</div>";
      }
      html += "</div>";
      if (pending.warnings && pending.warnings.length > 0) {
        html += "<div class='hatch-warn'>⚠ " + esc(pending.warnings.slice(0, 3).join("; ")) + "</div>";
      }
      card.innerHTML = html;

      const actions = document.createElement("div");
      actions.className = "approval-actions";

      const approveBtn = document.createElement("button");
      approveBtn.className = "btn ok";
      approveBtn.type = "button";
      approveBtn.textContent = "✓ Hatch & Activate";
      approveBtn.onclick = () => sendAction({ type: "hatch_approve", hatchId: pending.id });

      const viewBtn = document.createElement("button");
      viewBtn.className = "btn primary";
      viewBtn.type = "button";
      viewBtn.textContent = "👁 View Files";
      viewBtn.onclick = () => openHatchFilesSheet(pending);

      const tweakBtn = document.createElement("button");
      tweakBtn.className = "btn";
      tweakBtn.type = "button";
      tweakBtn.textContent = "✏ Tweak";
      tweakBtn.onclick = () => {
        sendAction({ type: "hatch_tweak", hatchId: pending.id });
        promptEl.focus();
      };

      const skipBtn = document.createElement("button");
      skipBtn.className = "btn deny";
      skipBtn.type = "button";
      skipBtn.textContent = "✕ Skip";
      skipBtn.onclick = () => sendAction({ type: "hatch_skip", hatchId: pending.id });

      actions.appendChild(approveBtn);
      actions.appendChild(viewBtn);
      actions.appendChild(tweakBtn);
      actions.appendChild(skipBtn);
      card.appendChild(actions);
      host.appendChild(card);
      return;
    }

    if (ob && ob.active && msgCount > 0) {
      const bar = document.createElement("div");
      bar.className = "hatch-banner";
      bar.innerHTML = "<span>🌬 First-Breath onboarding active — reply to shape your identity</span>";
      const skipBtn = document.createElement("button");
      skipBtn.className = "pill";
      skipBtn.type = "button";
      skipBtn.textContent = "Skip";
      skipBtn.onclick = () => sendAction({ type: "hatch_skip" });
      bar.appendChild(skipBtn);
      host.appendChild(bar);
    }
  }

  function sendAction(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return;
    }
    fetch("/api/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => {
      if (r.status === 401) {
        $("authGate").classList.add("open");
        throw new Error("Unauthorized");
      }
      return r.json();
    }).then((d) => {
      if (d.message) showToast(d.message);
      if (d.snapshot) renderSnapshot(d.snapshot);
    }).catch(() => showToast("Not connected"));
  }

  function openSheet(kind, focusArg) {
    const sc = $("sheetContent");
    sc.innerHTML = "";
    if (kind === "stage") {
      sc.innerHTML = "<h3>◈ Live Stage — Sandboxed Interactive Proofs</h3><div style='font-family:var(--font-mono);font-size:11px;color:var(--muted);margin-bottom:8px'>Loading staged proofs &amp; Dream Sparks…</div>";
      $("sheetBackdrop").classList.add("open");
      (async () => {
        try {
          const tok = urlToken || localStorage.getItem("aeolus_remote_token") || "";
          const hdrs = tok ? { Authorization: "Bearer " + tok } : {};
          const res = await fetch("/api/stage", { headers: hdrs, credentials: "same-origin" });
          const data = await res.json().catch(() => ({ ok: false, items: [] }));
          const items = Array.isArray(data.items) ? data.items : [];
          sc.innerHTML = "<h3>◈ Live Stage — Sandboxed Interactive Proofs</h3>";
          if (!items.length) {
            const empty = document.createElement("div");
            empty.style.cssText = "font-family:var(--font-reading);font-size:13px;color:var(--muted);padding:10px 0";
            empty.textContent = "No interactive proofs staged yet. Overnight Dream Sparks or <aeolus-stage /> proofs appear here automatically.";
            sc.appendChild(empty);
            return;
          }
          let active = items.find((i) => i.id === focusArg || i.title === focusArg) || items[0];
          const tabRow = document.createElement("div");
          tabRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px";
          const frame = document.createElement("iframe");
          frame.setAttribute("sandbox", "allow-scripts");
          frame.setAttribute("referrerpolicy", "no-referrer");
          frame.style.cssText = "width:100%;height:360px;border:1px solid var(--border-strong);border-radius:5px;background:var(--bg);display:block";
          const metaLine = document.createElement("div");
          metaLine.style.cssText = "font-family:var(--font-mono);font-size:10.5px;color:var(--muted);margin:6px 0 8px";
          const selectItem = (item) => {
            active = item;
            const qTok = tok ? ("?token=" + encodeURIComponent(tok)) : "";
            frame.src = "/api/stage/" + encodeURIComponent(item.id) + qTok;
            metaLine.textContent = (item.source === "spark" ? "DREAM SPARK · SANDBOXED" : "LIVE PROOF") + " · " + item.title + " · " + Math.max(1, Math.round((item.bytes || 0) / 1024)) + " KB · CSP locked";
            tabRow.querySelectorAll("button").forEach((b) => b.classList.toggle("primary", b.dataset.stageId === item.id));
          };
          for (const item of items.slice(0, 6)) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "pill";
            b.dataset.stageId = item.id;
            b.textContent = item.title;
            b.onclick = () => selectItem(item);
            tabRow.appendChild(b);
          }
          sc.appendChild(tabRow);
          sc.appendChild(frame);
          sc.appendChild(metaLine);
          selectItem(active);
          const replyRow = document.createElement("div");
          replyRow.style.cssText = "display:flex;gap:6px;margin-top:4px";
          const inp = document.createElement("input");
          inp.type = "text";
          inp.placeholder = "Comment on this proof…";
          inp.style.cssText = "flex:1;padding:8px 10px;border-radius:4px;border:1px solid var(--border-strong);background:var(--surface2);color:var(--text);font-size:13px";
          const sendBtn = document.createElement("button");
          sendBtn.type = "button";
          sendBtn.className = "btn primary";
          sendBtn.textContent = "Send";
          sendBtn.onclick = () => {
            const note = inp.value.trim();
            if (!note) return;
            sendAction({ type: "prompt", text: "[Live Stage: " + active.title + "] " + note });
            closeSheet();
          };
          inp.onkeydown = (e) => { if (e.key === "Enter") sendBtn.click(); };
          replyRow.appendChild(inp);
          replyRow.appendChild(sendBtn);
          sc.appendChild(replyRow);
        } catch {
          sc.innerHTML = "<h3>◈ Live Stage</h3><div style='color:var(--muted)'>Could not load stage items.</div>";
        }
      })();
      return;
    }
    if (kind === "sparks" || kind === "gaze" || kind === "chemistry") {
      const actionType = kind + "_command";
      const titles = { sparks: "✦ Dream Sparks", gaze: "◈ Ambient Workbench Gaze", chemistry: "◈ Working Chemistry (CHEMISTRY.md)" };
      sc.innerHTML = "<h3>" + titles[kind] + "</h3><div style='color:var(--muted);font-family:var(--font-mono);font-size:11.5px'>Loading…</div>";
      $("sheetBackdrop").classList.add("open");
      (async () => {
        try {
          const tok = urlToken || localStorage.getItem("aeolus_remote_token") || "";
          const hdrs = Object.assign({ "Content-Type": "application/json" }, tok ? { Authorization: "Bearer " + tok } : {});
          const res = await fetch("/api/action", {
            method: "POST",
            credentials: "same-origin",
            headers: hdrs,
            body: JSON.stringify({ type: actionType, args: kind === "gaze" ? "now" : "show" }),
          });
          const out = await res.json().catch(() => ({ ok: false }));
          sc.innerHTML = "<h3>" + titles[kind] + "</h3>";
          const pre = document.createElement("div");
          pre.style.cssText = "white-space:pre-wrap;font-family:var(--font-mono);font-size:11.5px;line-height:1.5;color:var(--text);background:var(--surface2);border:1px solid var(--border);border-radius:4px;padding:10px;margin-bottom:10px;max-height:300px;overflow:auto";
          pre.textContent = (out && out.message) || "No output.";
          sc.appendChild(pre);
          if (kind === "sparks") {
            const stBtn = document.createElement("button");
            stBtn.type = "button";
            stBtn.className = "btn primary";
            stBtn.textContent = "◈ Open Live Stage";
            stBtn.onclick = () => openSheet("stage");
            sc.appendChild(stBtn);
          }
        } catch {
          sc.innerHTML = "<h3>" + titles[kind] + "</h3><div style='color:var(--muted)'>Failed to load.</div>";
        }
      })();
      return;
    }
    if (kind === "deck") {
      const tpl = $("fieldDeckTemplate");
      if (tpl && tpl.content) {
        sc.appendChild(tpl.content.cloneNode(true));
        sc.querySelectorAll(".deck-tile").forEach((tile) => {
          tile.onclick = () => {
            const sh = tile.getAttribute("data-sheet");
            if (!sh) closeSheet();
            dispatchControl(tile);
          };
        });
      }
      $("sheetBackdrop").classList.add("open");
      return;
    }
    if (kind === "about") {
      const isPaper = document.documentElement.getAttribute("data-theme") === "paper";
      sc.innerHTML =
        "<h3>About Aeolus</h3>" +
        "<div class='auth-seal-wrap' style='margin-bottom:12px'>" +
        ${JSON.stringify(OUSIA_ORBITAL_SEAL_72)} +
        "<div><div class='auth-kicker'>Ousia Research</div>" +
        "<div style='font-family:var(--font-reading);font-size:13.5px;color:var(--text);line-height:1.45'>" +
        "Aeolus is an open-source workbench for Google Antigravity CLI. Built by Ousia Research." +
        "</div></div></div>" +
        "<div style='font-family:var(--font-mono);font-size:11.5px;color:var(--muted);margin-bottom:12px'>" +
        "Palette: <strong style='color:var(--bright)'>" + (isPaper ? "Field Paper (#EEE7D9)" : "Field Dark (#101A16)") + "</strong> · " +
        "<a href='https://ousiaresearch.xyz' target='_blank' rel='noopener noreferrer' style='color:var(--primary)'>ousiaresearch.xyz</a>" +
        "</div>";
      const toggleBtn = document.createElement("button");
      toggleBtn.className = "btn primary";
      toggleBtn.type = "button";
      toggleBtn.textContent = isPaper ? "Switch to Field Dark" : "Switch to Field Paper";
      toggleBtn.onclick = () => { toggleTheme(); openSheet("about"); };
      sc.appendChild(toggleBtn);
      $("sheetBackdrop").classList.add("open");
      return;
    }
    if (!snap) {
      showToast("Connect first to open " + kind);
      return;
    }
    if (kind === "onboard") {
      sc.innerHTML = "<h3>🌬 Choose Aeolus Agent Type</h3>";
      const list = availableAgentTypes && availableAgentTypes.length > 0
        ? availableAgentTypes
        : [{ id: "default", icon: "🌬", label: "Default", description: "General personal collaborator", extraFiles: [], defaults: {} }];
      for (const t of list) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.style.flexDirection = "column";
        row.style.alignItems = "flex-start";
        row.style.gap = "3px";
        const extra = (t.extraFiles || []).length > 0 ? " <span style='color:var(--accent);font-size:11.5px'>(+" + esc(t.extraFiles.join(", ")) + ")</span>" : "";
        const defs = [];
        if (t.defaults && t.defaults.effort) defs.push("effort=" + t.defaults.effort);
        if (t.defaults && t.defaults.guardianMode) defs.push("guardian=" + t.defaults.guardianMode);
        const defStr = defs.length > 0 ? " · " + esc(defs.join(", ")) : "";
        row.innerHTML =
          "<div style='font-weight:700;color:var(--bright)'>" + esc(t.icon || "◈") + " " + esc(t.label) + extra + "</div>" +
          "<div style='font-size:12px;color:var(--muted)'>" + esc(t.description || "") + defStr + "</div>";
        row.onclick = () => { sendAction({ type: "onboard_start", agentType: t.id }); closeSheet(); };
        sc.appendChild(row);
      }
      $("sheetBackdrop").classList.add("open");
      return;
    }
    if (kind === "presence") {
      const p = (snap && snap.proactive) || {};
      const enabled = Boolean(p.enabled);
      const dreamOn = p.dreamEnabled !== false;
      const qh = p.quietHours ? (p.quietHours.start + "-" + p.quietHours.end) : "off";
      sc.innerHTML =
        "<h3>✨ Proactive Presence &amp; Dream Memory</h3>" +
        "<div style='font-size:12.5px;color:var(--muted);margin-bottom:10px'>" +
        "Presence: <strong style='color:var(--bright)'>" + (enabled ? "ON" : "OFF") + "</strong>" +
        " · Mode: <code>" + esc(p.mode || "companion") + "</code>" +
        " · Dream: <code>" + (dreamOn ? "ON" : "OFF") + "</code> (" + esc(String(p.openThreadCount || 0)) + " threads)<br/>" +
        "Quiet: <code>" + esc(qh) + "</code> (" + esc(p.timezone || "UTC") + ")" +
        " · Today: <code>" + esc(String(p.deliveredToday || 0)) + "/" + esc(String(p.maxPerDay || 3)) + "</code>" +
        " · Unanswered: <code>" + esc(String(p.consecutiveUnanswered || 0)) + "/" + esc(String(p.maxConsecutiveUnanswered || 2)) + "</code>" +
        "</div>";
      const rows = [
        { label: enabled ? "⏸ Pause Proactive Presence" : "▶ Enable Proactive Presence", args: enabled ? "off" : "on" },
        { label: "⚡ Ping Now (Live Check-in)", args: "ping" },
        { label: "🌙 Dream Now (Consolidate Memory & Threads)", args: "dream now" },
        { label: dreamOn ? "🔕 Pause Auto-Dream Consolidation" : "🌙 Enable Auto-Dream Consolidation", args: dreamOn ? "dream off" : "dream on" },
        { label: p.quietHours ? "☀ Clear Quiet Hours" : "🌙 Set Quiet Hours (22:00-08:00)", args: p.quietHours ? "quiet off" : "quiet 22:00-08:00" },
        { label: "✨ Switch Mode: Companion (Samantha rhythm)", args: "mode companion" },
        { label: "🛠 Switch Mode: Ops (Runbook health sweeps)", args: "mode ops" },
      ];
      for (const item of rows) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.textContent = item.label;
        row.onclick = () => { sendAction({ type: "presence_command", args: item.args }); closeSheet(); };
        sc.appendChild(row);
      }
      $("sheetBackdrop").classList.add("open");
      return;
    }
    if (kind === "voice") {
      sc.innerHTML =
        "<h3>🎙 Voice Presence &amp; Tool Vault</h3>" +
        "<div style='font-size:12.5px;color:var(--muted);margin-bottom:10px'>" +
        "Tap <code>🔊</code> on any reply to listen, or choose automatic voice mode below." +
        "</div>";
      const rows = [
        { label: "🎙 Mirror Mode (voice reply when you send voice)", args: "mirror" },
        { label: "🔊 Always Mode (voice + text on every reply)", args: "always" },
        { label: "☀ Check-ins Mode (proactive check-ins speak aloud)", args: "checkins" },
        { label: "🔇 Turn Voice Presence Off", args: "off" },
        { label: "▶ Play Voice Preview Now", speak: "Hey — voice presence is live. I'm right here whenever you want to talk." },
      ];
      for (const item of rows) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.textContent = item.label;
        row.onclick = () => {
          closeSheet();
          if (item.speak) speakMessageText(item.speak, null);
          else sendAction({ type: "voice_command", args: item.args });
        };
        sc.appendChild(row);
      }
      $("sheetBackdrop").classList.add("open");
      return;
    }
    if (kind === "models") {
      sc.innerHTML = "<h3>Switch Model &amp; Mode</h3>";
      for (const m of (snap.models || [])) {
        const row = document.createElement("div");
        row.className = "sheet-row" + (m.modelId === snap.currentModelId ? " active" : "");
        row.innerHTML = "<span>" + esc(m.name) + "</span><span style='color:var(--muted);font-size:12px'>" + (m.modelId === snap.currentModelId ? "ACTIVE" : "") + "</span>";
        row.onclick = () => { sendAction({ type: "model", modelId: m.modelId }); closeSheet(); };
        sc.appendChild(row);
      }
      if ((snap.modes || []).length) {
        const h = document.createElement("h3");
        h.style.marginTop = "14px";
        h.textContent = "Execution Mode";
        sc.appendChild(h);
        for (const md of snap.modes) {
          const row = document.createElement("div");
          row.className = "sheet-row" + (md.id === snap.currentModeId ? " active" : "");
          row.innerHTML = "<span>" + esc(md.name) + "</span><span style='color:var(--muted);font-size:12px'>" + esc(md.id) + "</span>";
          row.onclick = () => { sendAction({ type: "mode", modeId: md.id }); closeSheet(); };
          sc.appendChild(row);
        }
      }
      {
        const eh = document.createElement("h3");
        eh.style.marginTop = "14px";
        eh.textContent = "Thinking Level (/effort)";
        sc.appendChild(eh);
        const effortLevels = [
          { id: "low", label: "Low", desc: "fast / minimal thinking" },
          { id: "medium", label: "Medium", desc: "balanced reasoning" },
          { id: "high", label: "High", desc: "deep reasoning" },
          { id: "xhigh", label: "Extra (xhigh)", desc: "maximum thinking budget" },
        ];
        const curEff = String(snap.currentEffort || "high").toLowerCase();
        for (const ef of effortLevels) {
          const row = document.createElement("div");
          row.className = "sheet-row" + (ef.id === curEff ? " active" : "");
          row.innerHTML = "<span>" + esc(ef.label) + "</span><span style='color:var(--muted);font-size:12px'>" + esc(ef.desc) + "</span>";
          row.onclick = () => { sendAction({ type: "effort", effort: ef.id }); closeSheet(); };
          sc.appendChild(row);
        }
      }
    } else if (kind === "sessions") {
      sc.innerHTML = "<h3>Sessions</h3>";
      const newBtn = document.createElement("button");
      newBtn.className = "btn primary";
      newBtn.style.marginBottom = "10px";
      newBtn.textContent = "+ Start Fresh Session";
      newBtn.onclick = () => { sendAction({ type: "new" }); closeSheet(); };
      sc.appendChild(newBtn);
      for (const sess of (snap.sessions || []).slice(0, 20)) {
        const row = document.createElement("div");
        row.className = "sheet-row" + (sess.sessionId === snap.sessionId ? " active" : "");
        row.innerHTML = "<span>" + esc(sess.title || sess.sessionId.slice(0, 12)) + "</span><span style='color:var(--muted);font-size:11px'>" + esc(sess.sessionId.slice(0, 8)) + "</span>";
        row.onclick = () => { sendAction({ type: "resume", sessionId: sess.sessionId }); closeSheet(); };
        sc.appendChild(row);
      }
    } else if (kind === "artifacts") {
      sc.innerHTML = "<h3>Session Artifacts (/artifact)</h3><p style='color:var(--muted);font-size:12px'>Loading artifacts…</p>";
      loadArtifactsSheet(sc);
    } else if (kind === "briefing") {
      sc.innerHTML = "<h3>☀ Daily Briefing</h3><p style='color:var(--muted);font-size:12px'>Building zero-token briefing…</p>";
      loadBriefingSheet(sc);
    } else if (kind === "reminders") {
      sc.innerHTML = "<h3>⏰ Reminders</h3><p style='color:var(--muted);font-size:12px'>Loading reminders…</p>";
      loadRemindersSheet(sc);
    } else if (kind === "connections") {
      sc.innerHTML = "<h3>◇ Connections</h3><p style='color:var(--muted);font-family:var(--font-mono);font-size:12px'>Loading vault connectors &amp; MCP hub…</p>";
      loadConnectionsSheet(sc);
    } else if (kind === "connect") {
      sc.innerHTML = "<h3>🔌 Connect Apps (Composio)</h3><p style='color:var(--muted);font-size:12px'>Loading connected OAuth apps…</p>";
      loadConnectSheet(sc);
    } else if (kind === "projects") {
      sc.innerHTML = "<h3>📁 Project Workspaces</h3><p style='color:var(--muted);font-size:12px'>Loading bookmarked repos…</p>";
      loadProjectsSheet(sc);
    } else if (kind === "recall") {
      sc.innerHTML = "<h3>🧠 Deep Recall Vault</h3><p style='color:var(--muted);font-size:12px'>Loading knowledge vault…</p>";
      loadRecallSheet(sc);
    } else if (kind === "work") {
      sc.innerHTML = "<h3>🗂 Work Ledger</h3><p style='color:var(--muted);font-size:12px'>Loading running, waiting &amp; upcoming work…</p>";
      loadWorkSheet(sc);
    } else if (kind === "missions") {
      sc.innerHTML = "<h3>🚀 Autonomous Missions</h3><p style='color:var(--muted);font-size:12px'>Loading background missions…</p>";
      loadMissionsSheet(sc);
    } else if (kind === "journal") {
      sc.innerHTML = "<h3>📓 Journal &amp; Habits</h3><p style='color:var(--muted);font-size:12px'>Loading journal…</p>";
      loadJournalSheet(sc);
    } else if (kind === "flows") {
      sc.innerHTML = "<h3>⚡ Event Flows &amp; Quota Autopilot</h3><p style='color:var(--muted);font-size:12px'>Loading flows…</p>";
      loadFlowsSheet(sc);
    } else if (kind === "fleet") {
      sc.innerHTML = "<h3>🛰 Aeolus Fleet &amp; Relay</h3><p style='color:var(--muted);font-size:12px'>Loading fleet profiles…</p>";
      loadFleetSheet(sc);
    } else if (kind === "packs") {
      sc.innerHTML = "<h3>📦 Specialist Packs</h3><p style='color:var(--muted);font-size:12px'>Loading starter &amp; installed packs…</p>";
      loadPacksSheet(sc);
    } else if (kind === "worlds") {
      sc.innerHTML = "<h3>◇ Living Worlds</h3><p style='color:var(--muted);font-family:var(--font-mono);font-size:12px'>Loading observatory &amp; habitats…</p>";
      loadWorldsSheet(sc);
    }
    $("sheetBackdrop").classList.add("open");
  }

  async function loadFlowsSheet(sc) {
    try {
      const res = await fetch("/api/flows", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>⚡ Flows</h3><p style='color:var(--err)'>Failed to load flows.</p>"; return; }
      const data = await res.json();
      const flows = data.flows || [];
      const ap = data.quotaAutopilot || { enabled: true, reserveFloorPct: 15 };
      sc.innerHTML = "<h3>⚡ Event Flows (" + flows.length + ") · Quota Floor " + ap.reserveFloorPct + "%</h3>";
      const addBtn = document.createElement("button");
      addBtn.className = "btn";
      addBtn.style.marginBottom = "10px";
      addBtn.textContent = "+ Add Flow";
      addBtn.onclick = async () => {
        const spec = prompt("Flow spec (e.g. prod on watch_fail -> notify Alert: {{source}}):");
        if (!spec || !spec.trim()) return;
        await sendAction({ type: "flow_cmd", args: "add " + spec.trim() });
        loadFlowsSheet(sc);
      };
      sc.appendChild(addBtn);
      if (!flows.length) {
        appendSheetNote(sc, "No flows configured yet.");
        return;
      }
      for (const f of flows) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.innerHTML = "<div><b>" + escHtml(f.name) + "</b> <span style='font-size:11px;color:var(--muted)'>on " + escHtml(f.trigger) + " (" + f.runCount + " runs)</span></div>";
        const tog = document.createElement("button");
        tog.className = "btn";
        tog.textContent = f.enabled ? "Pause" : "Enable";
        tog.onclick = async () => {
          await sendAction({ type: "flow_cmd", args: "toggle " + f.id });
          loadFlowsSheet(sc);
        };
        row.appendChild(tog);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>⚡ Flows</h3><p style='color:var(--err)'>Failed to load flows.</p>";
    }
  }

  async function loadJournalSheet(sc) {
    try {
      const res = await fetch("/api/journal", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>📓 Journal</h3><p style='color:var(--err)'>Failed to load journal.</p>"; return; }
      const data = await res.json();
      const s = data.summary || { entriesToday: 0, entriesLast7d: 0, topStreaks: [] };
      sc.innerHTML = "<h3>📓 Journal (" + s.entriesToday + " today · " + s.entriesLast7d + " / 7d)</h3>";
      const bar = document.createElement("div");
      bar.style.cssText = "display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap";
      const addEntry = document.createElement("button");
      addEntry.className = "btn";
      addEntry.textContent = "+ Log Thought";
      addEntry.onclick = async () => {
        const txt = prompt("Journal entry (#tags optional):");
        if (!txt || !txt.trim()) return;
        await sendAction({ type: "journal_cmd", args: "add " + txt.trim() });
        loadJournalSheet(sc);
      };
      const addHabit = document.createElement("button");
      addHabit.className = "btn";
      addHabit.textContent = "+ Habit";
      addHabit.onclick = async () => {
        const name = prompt("Habit name (e.g. Walk 20m daily):");
        if (!name || !name.trim()) return;
        await sendAction({ type: "journal_cmd", args: "habit add " + name.trim() });
        loadJournalSheet(sc);
      };
      bar.appendChild(addEntry);
      bar.appendChild(addHabit);
      sc.appendChild(bar);
      for (const h of s.topStreaks || []) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.innerHTML = "<div><b>" + escHtml(h.name) + "</b> <span style='font-size:11px;color:var(--muted)'>" + h.streak + "d streak</span></div>";
        const btn = document.createElement("button");
        btn.className = "btn";
        btn.textContent = h.doneToday ? "✅ Done" : "Check in";
        btn.onclick = async () => {
          await sendAction({ type: "journal_cmd", args: "habit done " + h.name });
          loadJournalSheet(sc);
        };
        row.appendChild(btn);
        sc.appendChild(row);
      }
      if (s.latestSnippet) {
        appendSheetNote(sc, "Latest: " + escHtml(s.latestSnippet), "color:var(--muted);font-size:12px;margin-top:8px");
      }
    } catch {
      sc.innerHTML = "<h3>📓 Journal</h3><p style='color:var(--err)'>Failed to load journal.</p>";
    }
  }

  async function loadWorkSheet(sc) {
    try {
      const res = await fetch("/api/work", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>🗂 Work Ledger</h3><p style='color:var(--err)'>Failed to load Work ledger.</p>"; return; }
      const data = await res.json();
      const snap = data.work || data.snapshot || {};
      const running = snap.running || [];
      const waiting = snap.waitingForQuota || [];
      const needs = snap.needsYou || [];
      const upcoming = snap.upcoming || [];
      const done = snap.done || [];
      const reserves = snap.activeReserves || [];
      const limits = snap.surfaceLimitations || [];

      sc.innerHTML = "<h3>🗂 Work Ledger (" + escHtml(snap.profile || "default") + ")</h3>";
      const refreshBtn = document.createElement("button");
      refreshBtn.className = "btn";
      refreshBtn.style.marginBottom = "10px";
      refreshBtn.textContent = "↻ Refresh";
      refreshBtn.onclick = () => loadWorkSheet(sc);
      sc.appendChild(refreshBtn);

      if (reserves.length) {
        for (const r of reserves) {
          const row = document.createElement("div");
          row.className = "sheet-row";
          const pct = (Number(r.targetBps || 0) / 100).toFixed(2).replace(/\\.?0+$/, "");
          row.innerHTML = "<div><b>🔋 Active Reserve · " + escHtml(r.pool) + "</b><div style='font-size:11px;color:var(--muted)'>Keep " + escHtml(pct) + "% (" + escHtml(r.window) + ") until " + escHtml(r.until) + "</div></div>";
          sc.appendChild(row);
        }
      }

      const sections = [
        ["Running", running],
        ["Waiting for quota", waiting],
        ["Needs you", needs],
        ["Upcoming", upcoming],
        ["Done", done.slice(0, 6)],
      ];
      let anyItems = false;
      for (const pair of sections) {
        const label = pair[0];
        const items = pair[1];
        if (!items.length) continue;
        anyItems = true;
        const hdr = document.createElement("div");
        hdr.style.cssText = "font-size:11px;font-weight:600;color:var(--muted);margin:10px 0 4px;text-transform:uppercase;letter-spacing:0.04em";
        hdr.textContent = label + " (" + items.length + ")";
        sc.appendChild(hdr);
        for (const it of items) {
          const row = document.createElement("div");
          row.className = "sheet-row";
          const detail = it.reason || it.state || "";
          row.innerHTML = "<div><b>" + escHtml(it.title || it.id) + "</b><div style='font-size:11px;color:var(--muted)'>" + escHtml(detail) + (it.nextCheckAt ? " · next " + escHtml(it.nextCheckAt) : "") + "</div></div>";
          sc.appendChild(row);
        }
      }
      if (!anyItems) {
        appendSheetNote(sc, "All clear — no active, held, or upcoming background work right now.");
      }
      for (const note of limits) {
        appendSheetNote(sc, note);
      }
    } catch {
      sc.innerHTML = "<h3>🗂 Work Ledger</h3><p style='color:var(--err)'>Network error loading Work ledger.</p>";
    }
  }

  async function loadMissionsSheet(sc) {
    try {
      const res = await fetch("/api/missions", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>🚀 Missions</h3><p style='color:var(--err)'>Failed to load missions.</p>"; return; }
      const data = await res.json();
      const items = data.missions || [];
      sc.innerHTML = "<h3>🚀 Autonomous Missions (" + items.length + ")</h3>";
      const startBtn = document.createElement("button");
      startBtn.className = "btn";
      startBtn.style.marginBottom = "10px";
      startBtn.textContent = "+ Start Mission";
      startBtn.onclick = async () => {
        const goal = prompt("Autonomous mission goal (e.g. Audit tests and fix flakiness --steps 6):");
        if (!goal || !goal.trim()) return;
        await sendAction({ type: "mission_cmd", args: "start " + goal.trim() });
        loadMissionsSheet(sc);
      };
      sc.appendChild(startBtn);
      if (!items.length) {
        appendSheetNote(sc, "No missions yet. Start one above.");
        return;
      }
      for (const m of items) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.innerHTML = "<div><b>" + escHtml(m.title) + "</b> <span style='font-size:11px;color:var(--muted)'>" + escHtml(m.status) + " · " + m.currentStep + "/" + m.maxSteps + "</span><div style='font-size:11px;color:var(--muted)'>" + escHtml(m.blockerQuestion || (m.checkpoints && m.checkpoints.length ? m.checkpoints[m.checkpoints.length - 1].summary : m.goal)) + "</div></div>";
        const controls = document.createElement("div");
        controls.style.cssText = "display:flex;gap:4px";
        if (m.status === "active") {
          const p = document.createElement("button");
          p.className = "btn";
          p.textContent = "Pause";
          p.onclick = async () => { await sendAction({ type: "mission_cmd", args: "pause " + m.id }); loadMissionsSheet(sc); };
          controls.appendChild(p);
        } else if (m.status === "paused" || m.status === "paused_estop") {
          const r = document.createElement("button");
          r.className = "btn";
          r.textContent = "Resume";
          r.onclick = async () => { await sendAction({ type: "mission_cmd", args: "resume " + m.id }); loadMissionsSheet(sc); };
          controls.appendChild(r);
        } else if (m.status === "waiting_input") {
          const rep = document.createElement("button");
          rep.className = "btn";
          rep.textContent = "Reply";
          rep.onclick = async () => {
            const ans = prompt("Reply to mission blocker (" + (m.blockerQuestion || m.id) + "):");
            if (!ans || !ans.trim()) return;
            await sendAction({ type: "mission_cmd", args: "reply " + m.id + " " + ans.trim() });
            loadMissionsSheet(sc);
          };
          controls.appendChild(rep);
        }
        if (m.status !== "completed" && m.status !== "cancelled") {
          const c = document.createElement("button");
          c.className = "btn";
          c.textContent = "Cancel";
          c.onclick = async () => { await sendAction({ type: "mission_cmd", args: "cancel " + m.id }); loadMissionsSheet(sc); };
          controls.appendChild(c);
        }
        row.appendChild(controls);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>🚀 Missions</h3><p style='color:var(--err)'>Failed to load missions.</p>";
    }
  }

  async function loadRecallSheet(sc, queryText = "") {
    try {
      const qs = queryText ? "?q=" + encodeURIComponent(queryText) : "";
      const res = await fetch("/api/recall" + qs, { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>🧠 Deep Recall</h3><p style='color:var(--err)'>Failed to load vault.</p>"; return; }
      const data = await res.json();
      const st = data.stats || { totalItems: 0, totalChunks: 0, config: { autoInject: true } };
      sc.innerHTML = "<h3>🧠 Deep Recall (" + st.totalItems + " items · " + st.totalChunks + " chunks)</h3>";
      const bar = document.createElement("div");
      bar.style.cssText = "display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap";
      const searchBtn = document.createElement("button");
      searchBtn.className = "btn";
      searchBtn.textContent = "🔍 Search";
      searchBtn.onclick = () => {
        const q = prompt("Search Deep Recall vault:", queryText || "");
        if (q === null) return;
        loadRecallSheet(sc, q.trim());
      };
      const saveBtn = document.createElement("button");
      saveBtn.className = "btn";
      saveBtn.textContent = "+ Save Note";
      saveBtn.onclick = async () => {
        const txt = prompt("Note to save in Deep Recall (optional #tags):");
        if (!txt || !txt.trim()) return;
        await sendAction({ type: "recall_cmd", args: "save " + txt.trim() });
        loadRecallSheet(sc, "");
      };
      const syncBtn = document.createElement("button");
      syncBtn.className = "btn";
      syncBtn.textContent = "↻ Sync";
      syncBtn.onclick = async () => {
        await sendAction({ type: "recall_cmd", args: "sync" });
        loadRecallSheet(sc, "");
      };
      bar.appendChild(searchBtn);
      bar.appendChild(saveBtn);
      bar.appendChild(syncBtn);
      sc.appendChild(bar);
      if (queryText) {
        const hits = data.hits || [];
        if (!hits.length) {
          appendSheetNote(sc, 'No matches for "' + escHtml(queryText) + '".');
          return;
        }
        for (const h of hits) {
          const row = document.createElement("div");
          row.className = "sheet-row";
          row.innerHTML = "<div><b>" + escHtml(h.title) + "</b> <span style='font-size:11px;color:var(--muted)'>" + escHtml(h.sourceType) + "</span><div style='font-size:12px;color:var(--muted)'>" + escHtml(h.snippet) + "</div></div>";
          sc.appendChild(row);
        }
        return;
      }
      const items = data.items || [];
      if (!items.length) {
        appendSheetNote(sc, "Vault is empty — tap Sync or Save Note.");
        return;
      }
      for (const it of items) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.innerHTML = "<div><b>" + escHtml(it.title) + "</b> <span style='font-size:11px;color:var(--muted)'>" + escHtml(it.sourceType) + "</span><div style='font-size:11px;color:var(--muted)'>" + escHtml(it.preview || "") + "</div></div>";
        const del = document.createElement("button");
        del.className = "btn";
        del.textContent = "Forget";
        del.onclick = async () => {
          await sendAction({ type: "recall_cmd", args: "forget " + it.id });
          loadRecallSheet(sc, "");
        };
        row.appendChild(del);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>🧠 Deep Recall</h3><p style='color:var(--err)'>Failed to load vault.</p>";
    }
  }

  async function loadProjectsSheet(sc) {
    try {
      const res = await fetch("/api/projects", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>📁 Projects</h3><p style='color:var(--err)'>Failed to load projects.</p>"; return; }
      const data = await res.json();
      const items = data.projects || [];
      sc.innerHTML = "<h3>📁 Project Workspaces (" + items.length + ")</h3>";
      const addBtn = document.createElement("button");
      addBtn.className = "btn";
      addBtn.style.marginBottom = "10px";
      addBtn.textContent = "+ Bookmark Current Workspace";
      addBtn.onclick = async () => {
        const name = prompt("Short project name (e.g. aeolus or my-game):");
        if (!name || !name.trim()) return;
        await sendAction({ type: "project_cmd", args: "add " + name.trim() });
        loadProjectsSheet(sc);
      };
      sc.appendChild(addBtn);
      if (!items.length) {
        appendSheetNote(sc, "No projects bookmarked yet.");
        return;
      }
      for (const p of items) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        const info = p.inspection || {};
        const meta = [(info.stack || []).join("/"), info.gitBranch || ""].filter(Boolean).join(" · ");
        row.innerHTML = "<div><b>" + escHtml(p.name) + "</b>" + (meta ? " <span style='font-size:11px;color:var(--muted)'>" + escHtml(meta) + "</span>" : "") + "<div style='font-size:11px;color:var(--muted)'>" + escHtml(p.path) + "</div></div>";
        const sw = document.createElement("button");
        sw.className = "btn";
        sw.textContent = data.activeCwd === p.path ? "Active" : "Switch";
        sw.onclick = async () => {
          await sendAction({ type: "project_cmd", args: "switch " + p.name });
          closeSheet();
        };
        row.appendChild(sw);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>📁 Projects</h3><p style='color:var(--err)'>Failed to load projects.</p>";
    }
  }

  async function loadConnectSheet(sc) {
    try {
      const res = await fetch("/api/connect", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>🔌 Apps</h3><p style='color:var(--err)'>Failed to load Composio status.</p>"; return; }
      const data = await res.json();
      sc.innerHTML = "<h3>🔌 Connect Apps (Composio)</h3>";
      if (!data.configured) {
        appendSheetNote(sc, "Connect 250+ OAuth apps (Gmail, Calendar, Notion, Slack, Spotify…) with one key while keeping 100% of reasoning on first-party agy quota.<br><br>Run <code>/tools set composio &lt;KEY&gt;</code> first.", "color:var(--muted);font-size:12px;line-height:1.45");
        return;
      }
      const accounts = data.accounts || [];
      if (accounts.length) {
        for (const a of accounts) {
          const row = document.createElement("div");
          row.className = "sheet-row";
          row.innerHTML = "<div><b>" + escHtml(a.toolkit) + "</b> <span style='font-size:11px;color:var(--muted)'>" + escHtml(a.status) + "</span></div>";
          const dc = document.createElement("button");
          dc.className = "btn";
          dc.textContent = "Disconnect";
          dc.onclick = async () => {
            await sendAction({ type: "connect_cmd", args: "disconnect " + a.id });
            loadConnectSheet(sc);
          };
          row.appendChild(dc);
          sc.appendChild(row);
        }
      }
      const quick = document.createElement("div");
      quick.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-top:10px";
      for (const app of ["gmail", "googlecalendar", "notion", "slack", "github", "spotify"]) {
        const b = document.createElement("button");
        b.className = "btn";
        b.textContent = "+ " + app;
        b.onclick = async () => {
          const out = await sendAction({ type: "connect_cmd", args: app });
          if (out && out.connectUrl) window.open(out.connectUrl, "_blank", "noopener");
        };
        quick.appendChild(b);
      }
      sc.appendChild(quick);
    } catch {
      sc.innerHTML = "<h3>🔌 Apps</h3><p style='color:var(--err)'>Failed to load apps.</p>";
    }
  }

  const connHealthCache = new Map();
  let connMcpDoctorCache = null;

  function connAuthHeaders(isJson) {
    const hdrs = {};
    const tok = urlToken || localStorage.getItem("aeolus_remote_token") || "";
    if (tok) hdrs["Authorization"] = "Bearer " + tok;
    if (isJson) hdrs["Content-Type"] = "application/json";
    return hdrs;
  }

  function renderConnProbeSlot(slot, result) {
    slot.innerHTML = "";
    if (!result) return;
    const pill = document.createElement("span");
    let cls = "conn-pill";
    let label = result.status || "unknown";
    if (result.status === "ok") {
      cls = "conn-pill ok";
      label = "● ok";
    } else if (result.status === "error") {
      cls = "conn-pill err";
      label = "○ error";
    } else if (result.status === "zero_key") {
      cls = "conn-pill zero";
      label = "◇ zero-key";
    } else {
      label = "○ unconfigured";
    }
    pill.className = cls;
    pill.textContent = label + (typeof result.latencyMs === "number" ? " · " + result.latencyMs + "ms" : "");
    slot.appendChild(pill);
    if (result.detail) {
      const det = document.createElement("span");
      det.className = "conn-probe-detail";
      det.textContent = result.detail;
      slot.appendChild(det);
    }
  }

  function renderMcpDoctorSlot(slot, entry) {
    slot.innerHTML = "";
    if (!entry) return;
    const pill = document.createElement("span");
    if (entry.healthy) {
      pill.className = "conn-pill ok";
      pill.textContent = "● doctor ok";
    } else {
      pill.className = "conn-pill err";
      pill.textContent = "○ doctor warn";
    }
    slot.appendChild(pill);
    if (Array.isArray(entry.issues) && entry.issues.length) {
      const det = document.createElement("span");
      det.className = "conn-probe-detail";
      det.textContent = entry.issues.join("; ");
      slot.appendChild(det);
    }
  }

  async function loadConnectionsSheet(sc) {
    try {
      const res = await fetch("/api/connections", {
        headers: connAuthHeaders(false),
        credentials: "same-origin",
      });
      if (res.status === 401) {
        $("authGate").classList.add("open");
        sc.innerHTML = "<h3>◇ Connections</h3><p style='color:var(--err);font-family:var(--font-mono);font-size:12px'>Unauthorized — sign in first.</p>";
        return;
      }
      if (!res.ok) {
        sc.innerHTML = "<h3>◇ Connections</h3><p style='color:var(--err);font-family:var(--font-mono);font-size:12px'>Failed to load connections.</p>";
        return;
      }
      const data = await res.json();
      const connectors = Array.isArray(data.connectors) ? data.connectors : [];
      const mcp = data.mcp || { catalog: [], installed: [], summary: { catalogCount: 0, installedCount: 0, enabledCount: 0, readyCount: 0 } };
      const installed = Array.isArray(mcp.installed) ? mcp.installed : [];
      const catalog = Array.isArray(mcp.catalog) ? mcp.catalog : [];
      const availableCatalog = catalog.filter((c) => !c.installed);
      const composio = data.composio || { configured: false, userId: "default" };
      const probeSlots = new Map();
      const mcpDoctorSlots = new Map();

      sc.innerHTML = "";

      const head = document.createElement("div");
      head.className = "conn-head";
      const title = document.createElement("h3");
      title.textContent = "◇ Connections";
      head.appendChild(title);

      const headActions = document.createElement("div");
      headActions.className = "conn-head-actions";
      const testAllBtn = document.createElement("button");
      testAllBtn.className = "conn-btn primary";
      testAllBtn.type = "button";
      testAllBtn.textContent = "Test all";
      testAllBtn.onclick = async () => {
        testAllBtn.disabled = true;
        testAllBtn.textContent = "Testing…";
        try {
          const r = await fetch("/api/connections/test", {
            method: "POST",
            headers: connAuthHeaders(true),
            credentials: "same-origin",
            body: JSON.stringify({ target: "all" }),
          });
          if (r.status === 401) {
            $("authGate").classList.add("open");
            return;
          }
          const out = await r.json();
          if (out && Array.isArray(out.results)) {
            let okCount = 0;
            let errCount = 0;
            for (const item of out.results) {
              connHealthCache.set(item.id, item);
              const slot = probeSlots.get(item.id);
              if (slot) renderConnProbeSlot(slot, item);
              if (item.status === "ok" || item.status === "zero_key") okCount++;
              else if (item.status === "error") errCount++;
            }
            if (out.mcpDoctor && Array.isArray(out.mcpDoctor.entries)) {
              connMcpDoctorCache = new Map();
              for (const docEntry of out.mcpDoctor.entries) {
                connMcpDoctorCache.set(docEntry.id, docEntry);
                const mSlot = mcpDoctorSlots.get(docEntry.id);
                if (mSlot) renderMcpDoctorSlot(mSlot, docEntry);
              }
            }
            showToast("Health check: " + okCount + " ready, " + errCount + " error");
          } else {
            showToast("Health check failed");
          }
        } catch {
          showToast("Network error running health checks");
        } finally {
          testAllBtn.disabled = false;
          testAllBtn.textContent = "Test all";
        }
      };
      headActions.appendChild(testAllBtn);

      const refreshBtn = document.createElement("button");
      refreshBtn.className = "conn-btn";
      refreshBtn.type = "button";
      refreshBtn.textContent = "Refresh";
      refreshBtn.onclick = () => loadConnectionsSheet(sc);
      headActions.appendChild(refreshBtn);
      head.appendChild(headActions);
      sc.appendChild(head);

      const configuredKeyCount = connectors.filter((c) => !c.zeroKey && c.configured).length;
      const keyedTotal = connectors.filter((c) => !c.zeroKey).length;
      const sumEl = document.createElement("div");
      sumEl.className = "conn-summary";
      sumEl.textContent =
        "Vault: " + configuredKeyCount + "/" + keyedTotal + " keys · MCP Hub: " +
        (mcp.summary ? mcp.summary.readyCount + "/" + mcp.summary.installedCount : "0/0") +
        " ready · Catalog: " + catalog.length;
      sc.appendChild(sumEl);

      async function runMcpAction(action, id, btnEl) {
        if (btnEl) btnEl.disabled = true;
        try {
          const r = await fetch("/api/connections/mcp", {
            method: "POST",
            headers: connAuthHeaders(true),
            credentials: "same-origin",
            body: JSON.stringify({ action, id }),
          });
          if (r.status === 401) {
            $("authGate").classList.add("open");
            return;
          }
          const out = await r.json();
          showToast((out && out.message) || ("MCP " + action + " " + id));
          await loadConnectionsSheet(sc);
        } catch {
          showToast("Network error updating MCP server");
          if (btnEl) btnEl.disabled = false;
        }
      }

      // Section 1 — Managed MCP Hub (Vault-Proxied)
      const mcpSec = document.createElement("div");
      mcpSec.className = "conn-section";
      mcpSec.innerHTML = "<span>Managed MCP Hub (Vault-Proxied)</span><span>" + escHtml(String(installed.length)) + " installed</span>";
      sc.appendChild(mcpSec);

      if (!installed.length) {
        const emptyMcp = document.createElement("div");
        emptyMcp.className = "conn-desc";
        emptyMcp.style.marginBottom = "8px";
        emptyMcp.textContent = "No MCP servers installed in this profile yet. Install any curated server below — secrets stay in the 0o600 vault and never touch mcp_config.json.";
        sc.appendChild(emptyMcp);
      } else {
        for (const srv of installed) {
          const card = document.createElement("div");
          card.className = "conn-card";

          const top = document.createElement("div");
          top.className = "conn-top";

          const statusKind = !srv.enabled ? "disabled" : srv.secretsReady ? "ready" : "missing";
          const markChar = statusKind === "ready" ? "●" : "○";
          const markCls = statusKind === "ready" ? "ok" : statusKind === "missing" ? "warn" : "muted";
          const pillCls = statusKind === "ready" ? "conn-pill ok" : statusKind === "missing" ? "conn-pill warn" : "conn-pill";
          const pillText = statusKind === "ready" ? "ready" : statusKind === "missing" ? "missing key" : "disabled";

          const titleEl = document.createElement("div");
          titleEl.className = "conn-title";
          titleEl.innerHTML =
            "<span class='conn-mark " + markCls + "'>" + markChar + "</span>" +
            "<span>" + escHtml(srv.label || srv.id) + "</span>" +
            "<span class='conn-pill'>" + escHtml(srv.category || "custom") + " · " + escHtml(srv.transport || "stdio") + "</span>";
          top.appendChild(titleEl);

          const stPill = document.createElement("span");
          stPill.className = pillCls;
          stPill.textContent = pillText;
          top.appendChild(stPill);
          card.appendChild(top);

          if (srv.description) {
            const desc = document.createElement("div");
            desc.className = "conn-desc";
            desc.textContent = srv.description;
            card.appendChild(desc);
          }

          if (Array.isArray(srv.missingRequiredKeys) && srv.missingRequiredKeys.length) {
            const miss = document.createElement("div");
            miss.className = "conn-meta";
            miss.style.color = "var(--warn)";
            miss.textContent = "Missing keys: " + srv.missingRequiredKeys.join(", ");
            card.appendChild(miss);
          }

          const docSlot = document.createElement("div");
          docSlot.className = "conn-probe";
          mcpDoctorSlots.set(srv.id, docSlot);
          if (connMcpDoctorCache && connMcpDoctorCache.has(srv.id)) {
            renderMcpDoctorSlot(docSlot, connMcpDoctorCache.get(srv.id));
          }
          card.appendChild(docSlot);

          const actions = document.createElement("div");
          actions.className = "conn-actions";
          const toggleBtn = document.createElement("button");
          toggleBtn.className = "conn-btn";
          toggleBtn.type = "button";
          toggleBtn.textContent = srv.enabled ? "Disable" : "Enable";
          toggleBtn.onclick = () => runMcpAction(srv.enabled ? "disable" : "enable", srv.id, toggleBtn);
          actions.appendChild(toggleBtn);

          const rmBtn = document.createElement("button");
          rmBtn.className = "conn-btn danger";
          rmBtn.type = "button";
          rmBtn.textContent = "Remove";
          rmBtn.onclick = () => runMcpAction("rm", srv.id, rmBtn);
          actions.appendChild(rmBtn);

          card.appendChild(actions);
          sc.appendChild(card);
        }
      }

      if (availableCatalog.length) {
        const catHdr = document.createElement("div");
        catHdr.className = "conn-group";
        catHdr.textContent = "◇ Curated Catalog (" + availableCatalog.length + " available)";
        sc.appendChild(catHdr);

        for (const item of availableCatalog) {
          const card = document.createElement("div");
          card.className = "conn-card";

          const top = document.createElement("div");
          top.className = "conn-top";

          const titleEl = document.createElement("div");
          titleEl.className = "conn-title";
          titleEl.innerHTML =
            "<span class='conn-mark zero'>◇</span>" +
            "<span>" + escHtml(item.label || item.id) + "</span>" +
            "<span class='conn-pill'>" + escHtml(item.category) + "</span>" +
            "<span class='conn-pill'>" + escHtml(item.transport) + "</span>";
          top.appendChild(titleEl);

          const instBtn = document.createElement("button");
          instBtn.className = "conn-btn primary";
          instBtn.type = "button";
          instBtn.textContent = "Install";
          instBtn.onclick = () => runMcpAction("install", item.id, instBtn);
          top.appendChild(instBtn);
          card.appendChild(top);

          if (item.description) {
            const desc = document.createElement("div");
            desc.className = "conn-desc";
            desc.textContent = item.description;
            card.appendChild(desc);
          }

          if (Array.isArray(item.requiredKeys) && item.requiredKeys.length) {
            const reqMeta = document.createElement("div");
            reqMeta.className = "conn-meta";
            reqMeta.textContent = "Keys: " + item.requiredKeys.join(", ") + (item.secretsReady ? " (in vault)" : "");
            card.appendChild(reqMeta);
          }

          sc.appendChild(card);
        }
      }

      // Section 2 — Tool Vault Connectors
      const vaultSec = document.createElement("div");
      vaultSec.className = "conn-section";
      vaultSec.innerHTML = "<span>Tool Vault Connectors</span><span>" + escHtml(String(configuredKeyCount)) + "/" + escHtml(String(keyedTotal)) + " set</span>";
      sc.appendChild(vaultSec);

      const categoryOrder = ["voice", "research", "ops", "life"];
      const grouped = new Map();
      for (const c of connectors) {
        const cat = c.category || "other";
        if (!grouped.has(cat)) grouped.set(cat, []);
        grouped.get(cat).push(c);
      }
      const orderedCats = [...categoryOrder.filter((k) => grouped.has(k)), ...Array.from(grouped.keys()).filter((k) => !categoryOrder.includes(k))];

      for (const cat of orderedCats) {
        const grpHdr = document.createElement("div");
        grpHdr.className = "conn-group";
        grpHdr.textContent = cat;
        sc.appendChild(grpHdr);

        for (const c of grouped.get(cat)) {
          const card = document.createElement("div");
          card.className = "conn-card";

          const top = document.createElement("div");
          top.className = "conn-top";

          let markChar = "○";
          let markCls = "muted";
          let badgeCls = "conn-pill";
          let badgeText = "unset";
          if (c.zeroKey) {
            markChar = "◇";
            markCls = "zero";
            badgeCls = "conn-pill zero";
            badgeText = "zero-key";
          } else if (c.configured) {
            markChar = "●";
            markCls = "ok";
            badgeCls = "conn-pill ok";
            badgeText = (c.masked || "set") + (c.source ? " · " + c.source : "");
          }

          const titleEl = document.createElement("div");
          titleEl.className = "conn-title";
          titleEl.innerHTML =
            "<span class='conn-mark " + markCls + "'>" + markChar + "</span>" +
            "<span>" + escHtml(c.label || c.id) + "</span>";
          top.appendChild(titleEl);

          const stBadge = document.createElement("span");
          stBadge.className = badgeCls;
          stBadge.textContent = badgeText;
          top.appendChild(stBadge);
          card.appendChild(top);

          if (c.description) {
            const desc = document.createElement("div");
            desc.className = "conn-desc";
            desc.textContent = c.description;
            card.appendChild(desc);
          }

          if (c.secretKey) {
            const keyMeta = document.createElement("div");
            keyMeta.className = "conn-meta";
            keyMeta.textContent = c.secretKey;
            card.appendChild(keyMeta);
          }

          const probeSlot = document.createElement("div");
          probeSlot.className = "conn-probe";
          probeSlot.setAttribute("data-probe-id", c.id);
          probeSlots.set(c.id, probeSlot);
          if (connHealthCache.has(c.id)) {
            renderConnProbeSlot(probeSlot, connHealthCache.get(c.id));
          }
          card.appendChild(probeSlot);

          const actions = document.createElement("div");
          actions.className = "conn-actions";

          const testBtn = document.createElement("button");
          testBtn.className = "conn-btn";
          testBtn.type = "button";
          testBtn.textContent = "Test";
          testBtn.onclick = async () => {
            testBtn.disabled = true;
            testBtn.textContent = "Testing…";
            try {
              const r = await fetch("/api/connections/test", {
                method: "POST",
                headers: connAuthHeaders(true),
                credentials: "same-origin",
                body: JSON.stringify({ target: c.id }),
              });
              if (r.status === 401) {
                $("authGate").classList.add("open");
                return;
              }
              const out = await r.json();
              const first = out && Array.isArray(out.results) ? out.results[0] : null;
              if (first) {
                connHealthCache.set(c.id, first);
                renderConnProbeSlot(probeSlot, first);
              }
            } catch {
              showToast("Health check failed for " + c.id);
            } finally {
              testBtn.disabled = false;
              testBtn.textContent = "Test";
            }
          };
          actions.appendChild(testBtn);

          let keyForm = null;
          if (!c.zeroKey && c.secretKey) {
            const setToggle = document.createElement("button");
            setToggle.className = "conn-btn";
            setToggle.type = "button";
            setToggle.textContent = c.configured ? "Update key" : "Set key";
            setToggle.onclick = () => {
              if (!keyForm) return;
              const opened = keyForm.classList.toggle("open");
              if (opened) {
                const inp = keyForm.querySelector("input");
                if (inp) inp.focus();
              }
            };
            actions.appendChild(setToggle);

            keyForm = document.createElement("div");
            keyForm.className = "conn-key-form";

            const inp = document.createElement("input");
            inp.type = "password";
            inp.autocomplete = "off";
            inp.spellcheck = false;
            inp.className = "conn-key-input";
            inp.placeholder = "Paste " + c.secretKey + "…";
            keyForm.appendChild(inp);

            const formActions = document.createElement("div");
            formActions.className = "conn-actions";

            const saveBtn = document.createElement("button");
            saveBtn.className = "conn-btn primary";
            saveBtn.type = "button";
            saveBtn.textContent = "Save";
            saveBtn.onclick = async () => {
              const val = inp.value;
              if (!val || !val.trim()) {
                showToast("Enter a key value first");
                return;
              }
              saveBtn.disabled = true;
              try {
                const r = await fetch("/api/connections/secret", {
                  method: "POST",
                  headers: connAuthHeaders(true),
                  credentials: "same-origin",
                  body: JSON.stringify({ action: "set", key: c.secretKey, value: val }),
                });
                inp.value = "";
                if (r.status === 401) {
                  $("authGate").classList.add("open");
                  return;
                }
                const out = await r.json();
                showToast((out && out.message) || "Saved key");
                if (out && out.ok) {
                  connHealthCache.delete(c.id);
                  await loadConnectionsSheet(sc);
                }
              } catch {
                inp.value = "";
                showToast("Network error saving key");
              } finally {
                saveBtn.disabled = false;
              }
            };
            formActions.appendChild(saveBtn);

            if (c.configured) {
              const unsetBtn = document.createElement("button");
              unsetBtn.className = "conn-btn danger";
              unsetBtn.type = "button";
              unsetBtn.textContent = "Unset";
              unsetBtn.onclick = async () => {
                unsetBtn.disabled = true;
                inp.value = "";
                try {
                  const r = await fetch("/api/connections/secret", {
                    method: "POST",
                    headers: connAuthHeaders(true),
                    credentials: "same-origin",
                    body: JSON.stringify({ action: "unset", key: c.secretKey }),
                  });
                  if (r.status === 401) {
                    $("authGate").classList.add("open");
                    return;
                  }
                  const out = await r.json();
                  showToast((out && out.message) || "Removed key");
                  connHealthCache.delete(c.id);
                  await loadConnectionsSheet(sc);
                } catch {
                  showToast("Network error removing key");
                  unsetBtn.disabled = false;
                }
              };
              formActions.appendChild(unsetBtn);
            }

            keyForm.appendChild(formActions);
          }

          card.appendChild(actions);
          if (keyForm) card.appendChild(keyForm);
          sc.appendChild(card);
        }
      }

      // Section 3 — Composio OAuth Hub
      const compSec = document.createElement("div");
      compSec.className = "conn-section";
      compSec.innerHTML = "<span>Composio OAuth Hub</span><span>" + (composio.configured ? "active" : "unset") + "</span>";
      sc.appendChild(compSec);

      const compCard = document.createElement("div");
      compCard.className = "conn-card";
      const compTop = document.createElement("div");
      compTop.className = "conn-top";

      const compTitle = document.createElement("div");
      compTitle.className = "conn-title";
      compTitle.innerHTML =
        "<span class='conn-mark " + (composio.configured ? "ok" : "muted") + "'>" + (composio.configured ? "●" : "○") + "</span>" +
        "<span>Composio OAuth</span>" +
        "<span class='conn-pill " + (composio.configured ? "ok" : "") + "'>" + (composio.configured ? "configured" : "not configured") + "</span>";
      compTop.appendChild(compTitle);

      const openCompBtn = document.createElement("button");
      openCompBtn.className = "conn-btn";
      openCompBtn.type = "button";
      openCompBtn.textContent = "OAuth apps";
      openCompBtn.onclick = () => openSheet("connect");
      compTop.appendChild(openCompBtn);
      compCard.appendChild(compTop);

      const compMeta = document.createElement("div");
      compMeta.className = "conn-meta";
      compMeta.textContent = "User ID: " + (composio.userId || "default") + " · 250+ OAuth SaaS integrations";
      compCard.appendChild(compMeta);
      sc.appendChild(compCard);
    } catch {
      sc.innerHTML = "<h3>◇ Connections</h3><p style='color:var(--err);font-family:var(--font-mono);font-size:12px'>Network error loading connections.</p>";
    }
  }

  async function loadRemindersSheet(sc) {
    try {
      const res = await fetch("/api/reminders", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>⏰ Reminders</h3><p style='color:var(--err)'>Failed to load reminders.</p>"; return; }
      const data = await res.json();
      const items = data.reminders || [];
      sc.innerHTML = "<h3>⏰ Reminders (" + items.length + ")</h3>";
      const addBtn = document.createElement("button");
      addBtn.className = "btn";
      addBtn.style.marginBottom = "10px";
      addBtn.textContent = "+ New Reminder";
      addBtn.onclick = async () => {
        const phrase = prompt("Natural reminder (e.g. 'in 30m check the build' or 'every weekday at 9am standup'):");
        if (!phrase || !phrase.trim()) return;
        await sendAction({ type: "remind_cmd", args: phrase.trim() });
        loadRemindersSheet(sc);
      };
      sc.appendChild(addBtn);
      if (!items.length) {
        appendSheetNote(sc, "No active reminders yet.");
        return;
      }
      for (const r of items) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.innerHTML = "<div><b>" + escHtml(r.text) + "</b><div style='font-size:11px;color:var(--muted)'>" + escHtml((r.dueAt || "").slice(0, 16).replace("T", " ")) + (r.recurrence ? " · 🔁 " + escHtml(r.recurrence.label) : "") + "</div></div>";
        const cancelBtn = document.createElement("button");
        cancelBtn.className = "btn";
        cancelBtn.textContent = "✕";
        cancelBtn.onclick = async () => {
          await sendAction({ type: "remind_cmd", args: "cancel " + r.id });
          loadRemindersSheet(sc);
        };
        row.appendChild(cancelBtn);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>⏰ Reminders</h3><p style='color:var(--err)'>Failed to load reminders.</p>";
    }
  }

  async function loadBriefingSheet(sc) {
    try {
      const res = await fetch("/api/briefing", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>☀ Daily Briefing</h3><p style='color:var(--err)'>Failed to load briefing.</p>"; return; }
      const data = await res.json();
      const b = data.briefing || {};
      sc.innerHTML = "<h3>☀ Daily Briefing</h3>";
      const pre = document.createElement("pre");
      pre.style.cssText = "white-space:pre-wrap;font-size:12px;line-height:1.45;background:var(--code-bg);border:1px solid var(--border);padding:10px;border-radius:5px;max-height:50vh;overflow:auto;margin:6px 0 12px";
      pre.textContent = data.formatted || "";
      sc.appendChild(pre);
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
      const schedBtn = document.createElement("button");
      schedBtn.className = "btn";
      schedBtn.textContent = "⏰ Schedule 08:30";
      schedBtn.onclick = async () => {
        const t = prompt("Daily briefing time (HH:MM, e.g. 08:30 or 20:00):", "08:30");
        if (!t) return;
        const v = confirm("Include a spoken voice note (requires /voice)?");
        await sendAction({ type: "briefing_schedule", time: t.trim(), voice: v });
        loadBriefingSheet(sc);
      };
      actions.appendChild(schedBtn);
      if (b.schedules && b.schedules.briefings && b.schedules.briefings.length > 0) {
        const offBtn = document.createElement("button");
        offBtn.className = "btn";
        offBtn.textContent = "🔕 Disable ritual";
        offBtn.onclick = async () => {
          await sendAction({ type: "briefing_off" });
          loadBriefingSheet(sc);
        };
        actions.appendChild(offBtn);
      }
      sc.appendChild(actions);
    } catch {
      sc.innerHTML = "<h3>☀ Daily Briefing</h3><p style='color:var(--err)'>Failed to load briefing.</p>";
    }
  }

  async function loadFleetSheet(sc) {
    try {
      const res = await fetch("/api/fleet", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>🛰 Fleet</h3><p style='color:var(--err)'>Failed to load fleet.</p>"; return; }
      const data = await res.json();
      const profiles = data.profiles || [];
      const relays = data.relays || [];
      sc.innerHTML = "<h3>🛰 Aeolus Fleet (" + profiles.length + ")</h3>";
      const councilBar = document.createElement("div");
      councilBar.style.cssText = "display:flex;gap:8px;margin:4px 0 10px;flex-wrap:wrap";
      const councilBtn = document.createElement("button");
      councilBtn.className = "btn";
      councilBtn.textContent = "🏛 Convene Council";
      councilBtn.onclick = async () => {
        const q = prompt("Question for your Specialist Council (3 parallel lenses + synthesis):");
        if (!q || !q.trim()) return;
        closeSheet();
        await sendAction({ type: "fleet_council", question: q.trim() });
      };
      councilBar.appendChild(councilBtn);
      sc.appendChild(councilBar);
      if (!profiles.length) {
        appendSheetNote(sc, "No profiles found yet. Open 📦 Packs to spawn a specialist.");
      } else {
        for (const p of profiles) {
          const row = document.createElement("div");
          row.className = "sheet-row";
          row.style.flexDirection = "column";
          row.style.alignItems = "stretch";
          row.style.gap = "6px";
          const dot = p.estopActive ? "⏸" : p.daemonAlive ? "●" : "○";
          const title = p.identityName ? (p.identityName + " (" + p.profile + ")") : p.profile;
          const status = p.estopActive ? "PAUSED" : p.daemonAlive ? ("LIVE :" + p.webPort) : ("IDLE :" + p.webPort);
          const top = document.createElement("div");
          top.style.display = "flex";
          top.style.justifyContent = "space-between";
          top.style.alignItems = "center";
          top.innerHTML = "<span><strong>" + esc(dot + " " + title) + "</strong> <span style='color:var(--muted);font-size:11.5px'>" + esc(p.agentTypeIcon + " " + p.agentType) + "</span></span><span style='color:var(--muted);font-size:11.5px'>" + esc(status) + "</span>";
          row.appendChild(top);
          const acts = document.createElement("div");
          acts.style.display = "flex";
          acts.style.gap = "6px";
          const pauseBtn = document.createElement("button");
          pauseBtn.className = "btn";
          pauseBtn.style.fontSize = "11.5px";
          pauseBtn.textContent = p.estopActive ? "▶ Unpause" : "⏸ Pause";
          pauseBtn.onclick = async (ev) => {
            ev.stopPropagation();
            await sendAction({ type: "fleet_pause", profile: p.profile, paused: !p.estopActive });
            loadFleetSheet(sc);
          };
          acts.appendChild(pauseBtn);
          if (!p.isCurrentProfile) {
            const askBtn = document.createElement("button");
            askBtn.className = "btn primary";
            askBtn.style.fontSize = "11.5px";
            askBtn.textContent = "🔗 Ask";
            askBtn.onclick = async (ev) => {
              ev.stopPropagation();
              const q = window.prompt("Delegate question/task to " + p.profile + ":");
              if (!q || !q.trim()) return;
              closeSheet();
              await sendAction({ type: "fleet_ask", profile: p.profile, task: q.trim() });
            };
            acts.appendChild(askBtn);
          }
          row.appendChild(acts);
          sc.appendChild(row);
        }
      }
      if (relays.length) {
        const rh = document.createElement("h3");
        rh.style.marginTop = "14px";
        rh.textContent = "🔗 Recent Relays (" + relays.length + ")";
        sc.appendChild(rh);
        for (const r of relays.slice(0, 6)) {
          const rr = document.createElement("div");
          rr.className = "sheet-row";
          rr.style.flexDirection = "column";
          rr.style.alignItems = "flex-start";
          rr.innerHTML = "<div style='font-size:12px'><strong>" + esc((r.status === "ok" ? "✅ " : "🛑 ") + r.from + " → " + r.to) + "</strong> <span style='color:var(--muted)'>hop " + r.hop + "/" + r.maxHops + "</span></div><div style='font-size:11.5px;color:var(--muted)'>" + esc(r.taskPreview || "") + "</div>";
          sc.appendChild(rr);
        }
      }
    } catch {
      sc.innerHTML = "<h3>🛰 Fleet</h3><p style='color:var(--err)'>Failed to load fleet.</p>";
    }
  }

  async function loadPacksSheet(sc) {
    try {
      const res = await fetch("/api/packs", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>📦 Packs</h3><p style='color:var(--err)'>Failed to load packs.</p>"; return; }
      const data = await res.json();
      const packs = data.packs || [];
      sc.innerHTML = "<h3>📦 Specialist Packs (" + packs.length + ")</h3><div style='font-size:12px;color:var(--muted);margin-bottom:10px'>All reasoning runs 100% on first-party agy quota. Optional /tools unlock extra sensors.</div>";
      for (const pk of packs) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        row.style.flexDirection = "column";
        row.style.alignItems = "stretch";
        row.style.gap = "6px";
        const toolsHtml = (pk.tools && pk.tools.length)
          ? pk.tools.map((t) => (t.configured ? "✓ " : "○ ") + t.alias).join(" · ")
          : "zero-key";
        row.innerHTML =
          "<div style='display:flex;justify-content:space-between;align-items:center'><strong>" + esc(pk.icon + " " + pk.name) + "</strong><span style='color:var(--muted);font-size:11px'>" + esc((pk.installed ? "✓ installed · " : "") + (pk.domainFile || pk.id)) + "</span></div>" +
          "<div style='font-size:12px;color:var(--muted)'>" + esc(pk.tagline) + "</div>" +
          "<div style='font-size:11px;color:var(--muted)'>Tools: " + esc(toolsHtml) + "</div>";
        const acts = document.createElement("div");
        acts.style.display = "flex";
        acts.style.gap = "6px";
        const instBtn = document.createElement("button");
        instBtn.className = "btn";
        instBtn.style.fontSize = "11.5px";
        instBtn.textContent = pk.installed ? "↻ Reinstall" : "⬇ Install";
        instBtn.onclick = async (ev) => {
          ev.stopPropagation();
          await sendAction({ type: "pack_command", args: "install " + pk.id + (pk.installed ? " --force" : "") });
          loadPacksSheet(sc);
        };
        const spawnBtn = document.createElement("button");
        spawnBtn.className = "btn primary";
        spawnBtn.style.fontSize = "11.5px";
        spawnBtn.textContent = "⚡ Spawn";
        spawnBtn.onclick = async (ev) => {
          ev.stopPropagation();
          const name = window.prompt("New profile name for " + pk.name + ":", pk.suggestedProfile || pk.id);
          if (!name || !name.trim()) return;
          closeSheet();
          await sendAction({ type: "fleet_spawn", packSource: pk.id, name: name.trim() });
        };
        acts.appendChild(instBtn);
        acts.appendChild(spawnBtn);
        row.appendChild(acts);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>📦 Packs</h3><p style='color:var(--err)'>Failed to load packs.</p>";
    }
  }

  async function loadArtifactsSheet(sc, openName) {
    try {
      const res = await fetch("/api/artifacts", { credentials: "same-origin" });
      if (!res.ok) { sc.innerHTML = "<h3>Artifacts</h3><p style='color:var(--err)'>Failed to load artifacts.</p>"; return; }
      const data = await res.json();
      const list = data.artifacts || [];
      if (openName) {
        await renderArtifactDetail(sc, openName);
        return;
      }
      sc.innerHTML = "<h3>Session Artifacts (" + list.length + ")</h3>";
      if (!list.length) {
        const p = document.createElement("p");
        p.style.cssText = "color:var(--muted);font-size:13px";
        p.textContent = "No markdown artifacts in this session yet.";
        sc.appendChild(p);
        return;
      }
      for (const art of list) {
        const row = document.createElement("div");
        row.className = "sheet-row";
        const badge = art.status === "approved" ? "✔ " : (art.commentCount > 0 ? "💬" + art.commentCount + " " : "");
        row.innerHTML = "<span>" + esc(badge + (art.title || art.name)) + "</span><span style='color:var(--muted);font-size:11px'>" + esc(art.name + " · " + art.lineCount + "L") + "</span>";
        row.onclick = () => renderArtifactDetail(sc, art.name);
        sc.appendChild(row);
      }
    } catch {
      sc.innerHTML = "<h3>Artifacts</h3><p style='color:var(--err)'>Network error.</p>";
    }
  }

  async function renderArtifactDetail(sc, name) {
    sc.innerHTML = "<h3>" + esc(name) + "</h3><p style='color:var(--muted);font-size:12px'>Loading…</p>";
    const res = await fetch("/api/artifact?name=" + encodeURIComponent(name), { credentials: "same-origin" });
    if (!res.ok) { sc.innerHTML = "<h3>Artifacts</h3><p style='color:var(--err)'>Artifact not found.</p>"; return; }
    const { artifact } = await res.json();
    sc.innerHTML = "";
    const top = document.createElement("div");
    top.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px";
    const h = document.createElement("h3");
    h.style.margin = "0";
    h.textContent = (artifact.title || artifact.name) + " [" + String(artifact.status || "pending").toUpperCase() + "]";
    const back = document.createElement("button");
    back.className = "pill";
    back.textContent = "← List";
    back.onclick = () => loadArtifactsSheet(sc);
    top.appendChild(h);
    top.appendChild(back);
    sc.appendChild(top);

    const hint = document.createElement("div");
    hint.style.cssText = "color:var(--muted);font-size:11px;margin-bottom:6px";
    hint.textContent = "Tap any line to pin an inline comment. Comments: " + (artifact.comments || []).length;
    sc.appendChild(hint);

    const pre = document.createElement("div");
    pre.style.cssText = "max-height:38vh;overflow:auto;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:6px;font-family:var(--mono);font-size:11.5px;line-height:1.45";
    const commented = new Set();
    for (const c of (artifact.comments || [])) {
      if (c.startLine > 0) for (let ln = c.startLine; ln <= Math.max(c.startLine, c.endLine); ln++) commented.add(ln);
    }
    const lines = artifact.lines || String(artifact.content || "").split("\\n");
    lines.forEach((lnText, idx) => {
      const lnNum = idx + 1;
      const lineEl = document.createElement("div");
      lineEl.style.cssText = "display:flex;gap:8px;padding:1px 4px;cursor:pointer;border-radius:4px;" + (commented.has(lnNum) ? "background:var(--warn-soft)" : "");
      lineEl.innerHTML = "<span style='color:var(--muted);min-width:28px;text-align:right;user-select:none'>" + lnNum + (commented.has(lnNum) ? "◆" : "") + "</span><span style='white-space:pre-wrap;word-break:break-word'>" + esc(lnText || " ") + "</span>";
      lineEl.onclick = async () => {
        const text = window.prompt("Comment on L" + lnNum + " (" + artifact.name + "):");
        if (!text || !text.trim()) return;
        await fetch("/api/action", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "artifact_comment", name: artifact.name, startLine: lnNum, endLine: lnNum, text: text.trim() }),
        });
        renderArtifactDetail(sc, artifact.name);
      };
      pre.appendChild(lineEl);
    });
    sc.appendChild(pre);

    if ((artifact.comments || []).length) {
      const cBox = document.createElement("div");
      cBox.style.cssText = "margin-top:8px;padding:6px 8px;background:var(--bg);border:1px solid var(--border);border-radius:8px;font-size:12px";
      for (const c of artifact.comments) {
        const row = document.createElement("div");
        row.style.marginBottom = "3px";
        const ref = c.startLine > 0 ? ("L" + c.startLine + (c.endLine > c.startLine ? "-L" + c.endLine : "")) : "General";
        row.innerHTML = "<b style='color:var(--warn)'>[" + esc(ref) + "]</b> " + esc(c.text);
        cBox.appendChild(row);
      }
      sc.appendChild(cBox);
    }

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;margin-top:10px;flex-wrap:wrap";
    const approveBtn = document.createElement("button");
    approveBtn.className = "btn primary";
    approveBtn.textContent = "✓ Approve & Proceed";
    approveBtn.onclick = () => { sendAction({ type: "artifact_approve", name: artifact.name }); closeSheet(); };
    actions.appendChild(approveBtn);

    const addGenBtn = document.createElement("button");
    addGenBtn.className = "btn";
    addGenBtn.textContent = "💬 Add Comment";
    addGenBtn.onclick = async () => {
      const text = window.prompt("General comment on " + artifact.name + ":");
      if (!text || !text.trim()) return;
      await fetch("/api/action", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "artifact_comment", name: artifact.name, startLine: 0, endLine: 0, text: text.trim() }),
      });
      renderArtifactDetail(sc, artifact.name);
    };
    actions.appendChild(addGenBtn);

    const dlBtn = document.createElement("a");
    dlBtn.className = "btn";
    dlBtn.textContent = "⬇ Download .md";
    dlBtn.href = "/api/artifact/download?name=" + encodeURIComponent(artifact.name);
    dlBtn.download = artifact.name;
    dlBtn.style.textDecoration = "none";
    actions.appendChild(dlBtn);

    if ((artifact.comments || []).length) {
      const sendBtn = document.createElement("button");
      sendBtn.className = "btn";
      sendBtn.textContent = "📨 Send " + artifact.comments.length + " Comment(s)";
      sendBtn.onclick = () => { sendAction({ type: "artifact_submit_comments", name: artifact.name }); closeSheet(); };
      actions.appendChild(sendBtn);
    }
    sc.appendChild(actions);
  }

  /* ── Living Worlds State, Scrubber & Gallery Sheet ─────────────────────── */
  let worldEngine = null;
  let worldsBooted = false;
  let skyRefreshTimer = null;
  let weatherRefreshTimer = null;
  let skyScrubDebounceTimer = null;
  let lastPointerPushMs = 0;
  let sheetScrubRange = null;
  let sheetScrubReadout = null;
  const worldState = {
    activeWorldId: "far-watch",
    worlds: [],
    effectiveLocation: null,
    hasExplicitLocation: false,
    showConstellationLabels: false,
    skyOffsetMinutes: 0,
    sky: null,
    weather: null,
    spritePack: [],
  };

  function currentThemeName() {
    return document.documentElement.getAttribute("data-theme") === "paper" ? "paper" : "dark";
  }

  function isReducedMotionPreferred() {
    try {
      return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch {
      return false;
    }
  }

  function formatOffsetLabel(mins) {
    const n = Math.round(Number(mins) || 0);
    if (n === 0) return "LIVE";
    const sign = n > 0 ? "+" : "-";
    const abs = Math.abs(n);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return sign + String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + "h";
  }

  function normalizeClientWeather(w) {
    if (!w || typeof w !== "object") return null;
    const rawCloud = typeof w.cloudCover === "number" && isFinite(w.cloudCover) ? w.cloudCover : 20;
    return {
      windSpeedKmh: typeof w.windSpeedKmh === "number" ? w.windSpeedKmh : 10,
      windDirectionDeg: typeof w.windDirectionDeg === "number" ? w.windDirectionDeg : 245,
      cloudCover: rawCloud > 1 ? rawCloud / 100 : rawCloud,
      precipitationMm: typeof w.precipitationMm === "number" ? w.precipitationMm : 0,
      isRaining: Boolean(w.isRaining),
      isSnowing: Boolean(w.isSnowing),
      temperatureC: typeof w.temperatureC === "number" ? w.temperatureC : undefined,
      isDay: typeof w.isDay === "boolean" ? w.isDay : undefined,
    };
  }

  function findActiveWorldSpec() {
    return (worldState.worlds || []).find((w) => w.id === worldState.activeWorldId) || null;
  }

  function resolveRenderWorldId(worldId) {
    const api = window.AeolusWorlds;
    if (api && typeof api.listWorlds === "function") {
      const ids = api.listWorlds().map((m) => m.id);
      if (ids.includes(worldId)) return worldId;
    }
    const spec = (worldState.worlds || []).find((w) => w.id === worldId);
    if (spec && spec.spritePack) return "meadow-32";
    return "far-watch";
  }

  function syncSidebarWorldCard() {
    if (window.aeolusDesktop) {
      const w = worldState.weather, age = Date.now() - Date.parse(w?.fetchedAt);
      const live = w?.ok && age >= 0 && age < 900000;
      const d = document.documentElement.dataset;
      d.sky = worldState.activeWorldId;
      d.flow = live ? Math.max(-1,Math.min(1,Math.sin(w.windDirectionDeg*Math.PI/180)*w.windSpeedKmh/50)) : 0.2;
      d.lux = live ? Math.max(0,Math.min(1,1-normalizeClientWeather(w).cloudCover)) : 0.6;
      d.expires = live ? Date.parse(w.fetchedAt) + 900000 : 0;
      document.dispatchEvent(new Event("wind-sync"));
    }
    const spec = findActiveWorldSpec();
    const api = window.AeolusWorlds;
    const meta = api && typeof api.getWorldMeta === "function" ? api.getWorldMeta(resolveRenderWorldId(worldState.activeWorldId)) : null;
    const name = (spec && spec.name) || (meta && meta.name) || "Far Watch";
    const pill = $("sidebarWorldPill");
    if (pill) pill.textContent = name;
    const sbName = $("sidebarWorldName");
    if (sbName) sbName.textContent = name;
    const sbMode = $("sidebarWorldMode");
    if (sbMode) sbMode.textContent = formatOffsetLabel(worldState.skyOffsetMinutes);
    const coordsEl = $("sidebarWorldCoords");
    if (coordsEl) {
      const loc = worldState.effectiveLocation;
      if (loc) {
        coordsEl.textContent = loc.label + (loc.approximate ? " (approx)" : "");
      } else {
        coordsEl.textContent = "Timezone fallback";
      }
    }
    const readoutEl = $("sidebarWorldReadout");
    if (readoutEl) {
      const wid = worldState.activeWorldId;
      if (wid === "wind-atlas" || wid === "rain-greenhouse") {
        if (worldState.weather) {
          const w = worldState.weather;
          const temp = typeof w.temperatureC === "number" ? Math.round(w.temperatureC) + "°C · " : "";
          const cond = w.isSnowing ? "Snow" : w.isRaining ? "Rain" : (w.cloudCover > 60 ? "Cloudy" : "Clear");
          readoutEl.textContent = temp + Math.round(w.windSpeedKmh || 0) + " km/h · " + cond;
        } else {
          readoutEl.textContent = "Fetching regional weather…";
        }
      } else if (wid === "scriptorium") {
        readoutEl.textContent = "Candlelit study · quiet cadence";
      } else if (wid === "field-instrument") {
        readoutEl.textContent = "Minimal focus · reduced motion";
      } else if (worldState.sky && worldState.sky.sun && worldState.sky.moon) {
        const sunPhase = String(worldState.sky.sun.phase || "sky");
        const illum = Math.round((Number(worldState.sky.moon.illumination) || 0) * 100);
        const mName = worldState.sky.moon.name || "Moon";
        readoutEl.textContent = sunPhase.charAt(0).toUpperCase() + sunPhase.slice(1) + " · " + mName + " (" + illum + "%)";
      } else {
        readoutEl.textContent = "Real-sky dome active";
      }
    }
    const scrubBar = $("skyScrubber");
    if (scrubBar) {
      const hasScrub = Boolean(meta && meta.hasSkyScrubber);
      scrubBar.classList.toggle("visible", hasScrub);
    }
    const toggleBtn = $("skyScrubToggleBtn");
    if (toggleBtn) {
      const lbl = formatOffsetLabel(worldState.skyOffsetMinutes);
      toggleBtn.textContent = lbl + " · ↻";
    }
    const rangeEl = $("skyScrubRange");
    if (rangeEl && Number(rangeEl.value) !== worldState.skyOffsetMinutes) {
      rangeEl.value = String(worldState.skyOffsetMinutes);
    }
    const scrubReadout = $("skyScrubReadout");
    if (scrubReadout) scrubReadout.textContent = formatOffsetLabel(worldState.skyOffsetMinutes);
    if (sheetScrubRange && Number(sheetScrubRange.value) !== worldState.skyOffsetMinutes) {
      sheetScrubRange.value = String(worldState.skyOffsetMinutes);
    }
    if (sheetScrubReadout) sheetScrubReadout.textContent = formatOffsetLabel(worldState.skyOffsetMinutes);
  }

  function pushWorldEngineState(patch) {
    if (!worldEngine) return;
    try {
      worldEngine.setState(document.documentElement.hasAttribute("data-wind") ? {...patch, reducedMotion:true} : patch);
    } catch {}
  }

  function syncWorldActivity(s) {
    if (!s) return;
    const raw = String(s.activity || "idle");
    const status = raw === "tool_use" ? "working" : (["idle", "thinking", "working", "listening", "celebrating"].includes(raw) ? raw : "idle");
    const agentName = (s.agentName || (s.sessionTitle ? String(s.sessionTitle).slice(0, 18) : "Aeolus"));
    pushWorldEngineState({
      status,
      companionState: status,
      agents: [{ id: "aeolus", name: agentName, status }],
    });
  }

  function applyWorldsSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return;
    if (snapshot.activeWorldId) worldState.activeWorldId = snapshot.activeWorldId;
    if (Array.isArray(snapshot.worlds)) worldState.worlds = snapshot.worlds;
    if (snapshot.effectiveLocation) worldState.effectiveLocation = snapshot.effectiveLocation;
    if (typeof snapshot.hasExplicitLocation === "boolean") worldState.hasExplicitLocation = snapshot.hasExplicitLocation;
    if (typeof snapshot.showConstellationLabels === "boolean") worldState.showConstellationLabels = snapshot.showConstellationLabels;
    if (Array.isArray(snapshot.spritePack)) worldState.spritePack = snapshot.spritePack;
    const loc = worldState.effectiveLocation;
    if (worldEngine) {
      try {
        worldEngine.setWorld(resolveRenderWorldId(worldState.activeWorldId));
      } catch {}
      pushWorldEngineState({
        theme: currentThemeName(),
        showLabels: worldState.showConstellationLabels,
        ...(loc ? { lat: loc.lat, lon: loc.lon } : {}),
        spritePack: worldState.spritePack.length ? worldState.spritePack : null,
      });
    }
    syncSidebarWorldCard();
  }

  document.addEventListener("wind-budget", () => pushWorldEngineState({reducedMotion:isReducedMotionPreferred()}));
  function initWorldEngine() {
    const canvas = $("worldCanvas");
    if (!canvas || !window.AeolusWorlds || typeof window.AeolusWorlds.create !== "function") return;
    try {
      worldEngine = window.AeolusWorlds.create(canvas, {
        worldId: worldState.activeWorldId,
        isMobile: window.innerWidth < 900,
        reducedMotion: isReducedMotionPreferred(),
      });
      pushWorldEngineState({
        theme: currentThemeName(),
        showLabels: worldState.showConstellationLabels,
      });
    } catch {
      worldEngine = null;
    }
    syncSidebarWorldCard();
    window.addEventListener("resize", () => {
      pushWorldEngineState({ isMobile: window.innerWidth < 900 });
    });
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (mq && typeof mq.addEventListener === "function") {
        mq.addEventListener("change", (ev) => {
          pushWorldEngineState({ reducedMotion: Boolean(ev.matches) });
        });
      }
    } catch {}
    document.addEventListener("pointermove", (e) => {
      if (!worldEngine || window.innerWidth < 900) return;
      const now = performance.now();
      if (now - lastPointerPushMs < 24) return;
      lastPointerPushMs = now;
      worldEngine.setPointer(e.clientX, e.clientY, true);
    }, { passive: true });
    document.addEventListener("pointerleave", () => {
      if (worldEngine) worldEngine.setPointer(0, 0, false);
    });
  }

  async function fetchWorldsCatalog() {
    try {
      const res = await fetch("/api/worlds", { credentials: "same-origin" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.ok) applyWorldsSnapshot(data);
      return data;
    } catch {
      return null;
    }
  }

  async function fetchWorldSky(offsetMinutes) {
    const eff = Math.max(-720, Math.min(720, Math.round(Number(offsetMinutes) || 0)));
    try {
      const res = await fetch("/api/worlds/sky?offsetMinutes=" + encodeURIComponent(String(eff)), { credentials: "same-origin" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.ok) {
        worldState.sky = data;
        if (data.coords) worldState.effectiveLocation = data.coords;
        pushWorldEngineState({
          sky: data,
          ...(data.coords ? { lat: data.coords.lat, lon: data.coords.lon } : {}),
        });
        syncSidebarWorldCard();
      }
      return data;
    } catch {
      return null;
    }
  }

  async function fetchWorldWeatherData() {
    try {
      const res = await fetch("/api/worlds/weather", { credentials: "same-origin" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data) {
        worldState.weather = data;
        if (data.coords) worldState.effectiveLocation = data.coords;
        pushWorldEngineState({ weather: normalizeClientWeather(data) });
        syncSidebarWorldCard();
      }
      return data;
    } catch {
      return null;
    }
  }

  function setSkyOffsetMinutes(nextMinutes) {
    const clamped = Math.max(-720, Math.min(720, Math.round(Number(nextMinutes) || 0)));
    worldState.skyOffsetMinutes = clamped;
    pushWorldEngineState({ skyOffsetMinutes: clamped });
    syncSidebarWorldCard();
    if (skyScrubDebounceTimer) clearTimeout(skyScrubDebounceTimer);
    skyScrubDebounceTimer = setTimeout(() => {
      skyScrubDebounceTimer = null;
      void fetchWorldSky(clamped);
    }, 120);
  }

  async function bootstrapWorlds() {
    await fetchWorldsCatalog();
    await Promise.all([
      fetchWorldSky(worldState.skyOffsetMinutes),
      fetchWorldWeatherData(),
    ]);
    if (worldsBooted) return;
    worldsBooted = true;
    skyRefreshTimer = setInterval(() => {
      if (!document.hidden) void fetchWorldSky(worldState.skyOffsetMinutes);
    }, 60000);
    weatherRefreshTimer = setInterval(() => {
      if (!document.hidden) void fetchWorldWeatherData();
    }, 600000);
  }

  async function postWorldsJson(path, body) {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Request failed" }));
    return { ok: res.ok && data && data.ok !== false, data };
  }

  async function loadWorldsSheet(sc) {
    if (!worldState.worlds.length) {
      await fetchWorldsCatalog();
    } else {
      void fetchWorldsCatalog();
    }
    const worlds = worldState.worlds.length
      ? worldState.worlds
      : (window.AeolusWorlds && typeof window.AeolusWorlds.listWorlds === "function"
          ? window.AeolusWorlds.listWorlds().map((m) => ({ id: m.id, name: m.name, tagline: m.subtitle, category: "observatory", builtin: true }))
          : []);

    sc.innerHTML = "";
    const head = document.createElement("div");
    head.className = "conn-head";
    head.innerHTML = "<h3>◇ Living Worlds</h3>";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "conn-btn";
    closeBtn.textContent = "Close";
    closeBtn.onclick = closeSheet;
    head.appendChild(closeBtn);
    sc.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "worlds-grid";
    const cardEls = [];
    const loc = worldState.effectiveLocation || { lat: 39.45, lon: -75.72 };
    const normWx = normalizeClientWeather(worldState.weather);

    for (const w of worlds) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "world-card" + (w.id === worldState.activeWorldId ? " active" : "");
      btn.dataset.worldId = w.id;

      const wrap = document.createElement("div");
      wrap.className = "world-preview-wrap";
      const cv = document.createElement("canvas");
      cv.className = "world-preview-canvas";
      cv.width = 320;
      cv.height = 180;
      wrap.appendChild(cv);
      if (w.id === worldState.activeWorldId) {
        const badge = document.createElement("span");
        badge.className = "world-active-badge";
        badge.textContent = "ACTIVE";
        wrap.appendChild(badge);
      }

      const body = document.createElement("div");
      body.className = "world-card-body";
      const titleRow = document.createElement("div");
      titleRow.className = "world-card-title";
      const nm = document.createElement("span");
      nm.textContent = w.name || w.id;
      titleRow.appendChild(nm);
      if (!w.builtin || w.spritePack) {
        const tag = document.createElement("span");
        tag.className = "world-card-tag";
        tag.textContent = w.builtin ? "pack" : "custom";
        titleRow.appendChild(tag);
      }
      const desc = document.createElement("div");
      desc.className = "world-card-desc";
      desc.textContent = w.tagline || "";
      body.appendChild(titleRow);
      body.appendChild(desc);

      btn.appendChild(wrap);
      btn.appendChild(body);
      btn.onclick = async () => {
        const prevId = worldState.activeWorldId;
        worldState.activeWorldId = w.id;
        if (worldEngine) {
          try { worldEngine.setWorld(resolveRenderWorldId(w.id)); } catch {}
        }
        syncSidebarWorldCard();
        cardEls.forEach((c) => {
          const isAct = c.dataset.worldId === w.id;
          c.classList.toggle("active", isAct);
          const oldBadge = c.querySelector(".world-active-badge");
          if (isAct && !oldBadge) {
            const b = document.createElement("span");
            b.className = "world-active-badge";
            b.textContent = "ACTIVE";
            c.querySelector(".world-preview-wrap").appendChild(b);
          } else if (!isAct && oldBadge) {
            oldBadge.remove();
          }
        });
        const res = await postWorldsJson("/api/worlds/use", { worldId: w.id });
        if (res.ok && res.data && res.data.snapshot) {
          applyWorldsSnapshot(res.data.snapshot);
          showToast("World: " + (w.name || w.id));
        } else {
          worldState.activeWorldId = prevId;
          if (worldEngine) {
            try { worldEngine.setWorld(resolveRenderWorldId(prevId)); } catch {}
          }
          syncSidebarWorldCard();
          showToast((res.data && res.data.error) || "Could not switch world");
        }
      };

      grid.appendChild(btn);
      cardEls.push(btn);

      if (window.AeolusWorlds && typeof window.AeolusWorlds.renderPreview === "function") {
        try {
          window.AeolusWorlds.renderPreview(cv, resolveRenderWorldId(w.id), {
            width: 320,
            height: 180,
            theme: currentThemeName(),
            lat: loc.lat,
            lon: loc.lon,
            skyOffsetMinutes: worldState.skyOffsetMinutes,
            showLabels: worldState.showConstellationLabels,
            weather: normWx || undefined,
            sky: worldState.sky || undefined,
          });
        } catch {}
      }
    }
    sc.appendChild(grid);

    const ctrls = document.createElement("div");
    ctrls.className = "worlds-controls";

    // Constellation labels toggle
    const labelRow = document.createElement("label");
    labelRow.className = "worlds-ctrl-row";
    labelRow.style.cursor = "pointer";
    const labelTxt = document.createElement("span");
    labelTxt.textContent = "Constellation labels";
    const labelChk = document.createElement("input");
    labelChk.type = "checkbox";
    labelChk.style.cssText = "width:16px;height:16px;accent-color:var(--relay);cursor:pointer";
    labelChk.checked = Boolean(worldState.showConstellationLabels);
    labelChk.onchange = async () => {
      const next = Boolean(labelChk.checked);
      worldState.showConstellationLabels = next;
      pushWorldEngineState({ showLabels: next });
      const res = await postWorldsJson("/api/worlds/labels", { show: next });
      if (res.ok && res.data && res.data.snapshot) {
        applyWorldsSnapshot(res.data.snapshot);
        showToast("Constellation labels " + (next ? "on" : "off"));
      } else {
        labelChk.checked = !next;
        worldState.showConstellationLabels = !next;
        pushWorldEngineState({ showLabels: !next });
        showToast((res.data && res.data.error) || "Failed to update labels");
      }
    };
    labelRow.appendChild(labelTxt);
    labelRow.appendChild(labelChk);
    ctrls.appendChild(labelRow);

    // Synced 24h Sky Time Scrubber
    const scrubRow = document.createElement("div");
    scrubRow.className = "worlds-ctrl-row";
    const scrubLbl = document.createElement("span");
    scrubLbl.textContent = "24h Sky time";
    const scrubMid = document.createElement("div");
    scrubMid.style.cssText = "display:flex;align-items:center;gap:6px;flex:1;justify-content:flex-end";
    const sRange = document.createElement("input");
    sRange.type = "range";
    sRange.min = "-720";
    sRange.max = "720";
    sRange.step = "15";
    sRange.value = String(worldState.skyOffsetMinutes);
    sRange.className = "sky-scrub-range";
    sRange.style.width = "160px";
    const sVal = document.createElement("span");
    sVal.style.minWidth = "46px";
    sVal.style.textAlign = "right";
    sVal.textContent = formatOffsetLabel(worldState.skyOffsetMinutes);
    const sReset = document.createElement("button");
    sReset.type = "button";
    sReset.className = "conn-btn";
    sReset.textContent = "Now";
    sRange.oninput = () => {
      setSkyOffsetMinutes(Number(sRange.value));
      sVal.textContent = formatOffsetLabel(worldState.skyOffsetMinutes);
    };
    sReset.onclick = () => {
      sRange.value = "0";
      setSkyOffsetMinutes(0);
      sVal.textContent = "LIVE";
    };
    sheetScrubRange = sRange;
    sheetScrubReadout = sVal;
    scrubMid.appendChild(sRange);
    scrubMid.appendChild(sVal);
    scrubMid.appendChild(sReset);
    scrubRow.appendChild(scrubLbl);
    scrubRow.appendChild(scrubMid);
    ctrls.appendChild(scrubRow);

    // Observer coarse location inputs
    const locHeader = document.createElement("div");
    locHeader.className = "worlds-ctrl-row";
    locHeader.innerHTML = "<span>Observer location <span style='color:var(--muted)'>(~1 km rounded)</span></span>";
    ctrls.appendChild(locHeader);

    const locGrid = document.createElement("div");
    locGrid.className = "worlds-loc-grid";
    const latInp = document.createElement("input");
    latInp.type = "number";
    latInp.step = "0.01";
    latInp.placeholder = "Latitude";
    latInp.className = "worlds-input";
    latInp.value = String(loc.lat != null ? loc.lat : "");
    const lonInp = document.createElement("input");
    lonInp.type = "number";
    lonInp.step = "0.01";
    lonInp.placeholder = "Longitude";
    lonInp.className = "worlds-input";
    lonInp.value = String(loc.lon != null ? loc.lon : "");
    const lblInp = document.createElement("input");
    lblInp.type = "text";
    lblInp.placeholder = "Label (optional)";
    lblInp.className = "worlds-input worlds-loc-label";
    lblInp.value = worldState.hasExplicitLocation && loc.label ? loc.label : "";
    locGrid.appendChild(latInp);
    locGrid.appendChild(lonInp);
    locGrid.appendChild(lblInp);
    ctrls.appendChild(locGrid);

    const locBtns = document.createElement("div");
    locBtns.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
    const saveLocBtn = document.createElement("button");
    saveLocBtn.type = "button";
    saveLocBtn.className = "conn-btn primary";
    saveLocBtn.textContent = "Save location";
    saveLocBtn.onclick = async () => {
      const lat = Number(latInp.value);
      const lon = Number(lonInp.value);
      if (!isFinite(lat) || !isFinite(lon)) {
        showToast("Enter valid lat / lon numbers");
        return;
      }
      const res = await postWorldsJson("/api/worlds/location", {
        lat: Math.round(lat * 100) / 100,
        lon: Math.round(lon * 100) / 100,
        label: lblInp.value.trim(),
      });
      if (res.ok && res.data && res.data.snapshot) {
        applyWorldsSnapshot(res.data.snapshot);
        void fetchWorldSky(worldState.skyOffsetMinutes);
        void fetchWorldWeatherData();
        showToast("Saved coarse location");
      } else {
        showToast((res.data && res.data.error) || "Invalid coordinates");
      }
    };
    const clearLocBtn = document.createElement("button");
    clearLocBtn.type = "button";
    clearLocBtn.className = "conn-btn";
    clearLocBtn.textContent = "Clear";
    clearLocBtn.onclick = async () => {
      const res = await postWorldsJson("/api/worlds/location", { clear: true });
      if (res.ok && res.data && res.data.snapshot) {
        applyWorldsSnapshot(res.data.snapshot);
        latInp.value = String(worldState.effectiveLocation ? worldState.effectiveLocation.lat : "");
        lonInp.value = String(worldState.effectiveLocation ? worldState.effectiveLocation.lon : "");
        lblInp.value = "";
        void fetchWorldSky(worldState.skyOffsetMinutes);
        void fetchWorldWeatherData();
        showToast("Reset to timezone fallback");
      } else {
        showToast("Could not clear location");
      }
    };
    const geoBtn = document.createElement("button");
    geoBtn.type = "button";
    geoBtn.className = "conn-btn";
    geoBtn.textContent = "Use device location";
    geoBtn.onclick = () => {
      if (!navigator.geolocation) {
        showToast("Geolocation unavailable");
        return;
      }
      geoBtn.disabled = true;
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          geoBtn.disabled = false;
          const rLat = Math.round(pos.coords.latitude * 100) / 100;
          const rLon = Math.round(pos.coords.longitude * 100) / 100;
          latInp.value = String(rLat);
          lonInp.value = String(rLon);
          const res = await postWorldsJson("/api/worlds/location", {
            lat: rLat,
            lon: rLon,
            label: lblInp.value.trim() || "Device (coarse)",
          });
          if (res.ok && res.data && res.data.snapshot) {
            applyWorldsSnapshot(res.data.snapshot);
            void fetchWorldSky(worldState.skyOffsetMinutes);
            void fetchWorldWeatherData();
            showToast("Location updated (" + rLat + ", " + rLon + ")");
          }
        },
        () => {
          geoBtn.disabled = false;
          showToast("Location permission denied");
        },
        { maximumAge: 600000, timeout: 8000, enableHighAccuracy: false },
      );
    };
    locBtns.appendChild(saveLocBtn);
    locBtns.appendChild(clearLocBtn);
    locBtns.appendChild(geoBtn);
    ctrls.appendChild(locBtns);
    sc.appendChild(ctrls);
  }

  function closeSheet() {
    sheetScrubRange = null;
    sheetScrubReadout = null;
    $("sheetBackdrop").classList.remove("open");
  }
  $("sheetBackdrop").onclick = (e) => { if (e.target === $("sheetBackdrop")) closeSheet(); };

  async function exchangeToken(rawToken) {
    const res = await fetch("/api/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: rawToken }),
    });
    return res.ok;
  }

  let reconnectTimer = null;
  async function connect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (urlToken) {
      const oneTime = urlToken;
      urlToken = null;
      try {
        await exchangeToken(oneTime);
      } catch {}
    }
    try {
      const probe = await fetch("/api/state", { credentials: "same-origin" });
      if (probe.status === 401) {
        $("authGate").classList.add("open");
        $("statusText").textContent = "Authentication required";
        return;
      }
      if (probe.ok) {
        const data = await probe.json();
        if (data && data.onboarding) onboardingState = data.onboarding;
        if (data && Array.isArray(data.agentTypes)) availableAgentTypes = data.agentTypes;
        if (data && data.snapshot) renderSnapshot(data.snapshot);
      }
    } catch {
      // Fall through to WebSocket reconnect loop
    }
    $("authGate").classList.remove("open");
    void bootstrapWorlds();
    if (ws) {
      const prev = ws;
      ws = null;
      try { prev.onclose = null; prev.close(); } catch {}
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const sock = new WebSocket(proto + "//" + location.host + "/ws");
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      windOffline = false;
      reconnectMs = 1000;
      $("connDot").className = "dot ok";
    };
    function ensureLiveAssistantMsg(messageId) {
      if (!snap) return null;
      snap.messages = snap.messages || [];
      let last = snap.messages[snap.messages.length - 1];
      if (!last || last.role !== "assistant" || (messageId && last.id !== messageId && !last.streaming)) {
        last = {
          id: messageId || ("asst-live-" + Date.now()),
          role: "assistant",
          content: "",
          thought: "",
          toolCalls: [],
          modelBadge: snap.currentModelId || undefined,
          timestamp: Date.now(),
          streaming: true,
        };
        snap.messages.push(last);
      }
      return last;
    }

    ws.onmessage = (ev) => {
      if (ws !== sock) return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "snapshot" && msg.snapshot) renderSnapshot(msg.snapshot);
        else if (msg.type === "notice" && msg.message) showToast(msg.message);
        else if (msg.type === "live_steps" && msg.steps) {
          const bar = $("liveStepsBar");
          if (bar) {
            const st = msg.steps;
            const rows = (st.steps || []).map((s) => {
              const icon = s.status === "done" ? "✅" : s.status === "in_progress" ? "⏳" : s.status === "failed" ? "❌" : s.status === "skipped" ? "⏭" : "○";
              return '<div>' + icon + ' ' + escHtml(s.title || "") + '</div>';
            }).join("");
            bar.innerHTML = '<div style="font-weight:700;margin-bottom:4px">📋 Live Progress · ' + (st.doneCount || 0) + '/' + (st.totalCount || 0) + ' (' + (st.percent || 0) + '%)</div>' + rows;
            bar.style.display = "block";
          }
        }
        else if (msg.type === "permission_resolved") publishWind(snap, msg);
        else if (msg.type === "turn_done") {
          publishWind(snap, msg);
          const bar = $("liveStepsBar");
          if (bar) bar.style.display = "none";
        }
        else if (msg.type === "tool_call_delta" && msg.delta && snap) {
          const last = ensureLiveAssistantMsg(msg.messageId);
          if (last) {
            const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
            last.toolCalls = last.toolCalls || [];
            const d = msg.delta;
            const idx = last.toolCalls.findIndex((t) => t.toolCallId === d.toolCallId);
            if (idx >= 0) {
              Object.assign(last.toolCalls[idx], d);
            } else {
              last.toolCalls.push(Object.assign({ title: "Tool Call", status: "in_progress" }, d));
            }
            const cur = idx >= 0 ? last.toolCalls[idx] : last.toolCalls[last.toolCalls.length - 1];
            $("statusText").textContent = "Tool: " + ((cur && cur.title) || "tool");
            const entry = msgNodes.get(last.id);
            if (entry) {
              patchMessageEntry(entry, last);
              if (atBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
            } else {
              renderSnapshot(snap);
            }
          }
        }
        else if (msg.type === "tool_call" && msg.toolCall && snap) {
          const last = ensureLiveAssistantMsg(msg.messageId);
          if (last) {
            const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
            last.toolCalls = last.toolCalls || [];
            const idx = last.toolCalls.findIndex((t) => t.toolCallId === msg.toolCall.toolCallId);
            if (idx >= 0) last.toolCalls[idx] = msg.toolCall;
            else last.toolCalls.push(msg.toolCall);
            $("statusText").textContent = "Tool: " + (msg.toolCall.title || "tool");
            const entry = msgNodes.get(last.id);
            if (entry) {
              patchMessageEntry(entry, last);
              if (atBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
            } else {
              renderSnapshot(snap);
            }
          }
        }
        else if ((msg.type === "delta" || msg.type === "thought") && snap) {
          const last = ensureLiveAssistantMsg(msg.messageId);
          if (last) {
            const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
            if (msg.type === "delta") last.content = msg.fullText;
            else last.thought = (last.thought || "") + (msg.text || "");
            const entry = msgNodes.get(last.id);
            if (entry) {
              patchMessageEntry(entry, last);
              if (atBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
            } else {
              renderSnapshot(snap);
            }
          }
        }
        // Deltas often arrive without a snapshot. Ignore stale identities and never
        // feed the event payload or message body to the desktop renderer.
        if (window.aeolusDesktop && ["delta","thought","tool_call_delta","tool_call"].includes(msg.type) &&
            ["thinking","working","tool_use"].includes(snap?.activity) && !windEnd &&
            msg.messageId && msg.messageId === snap.messages.at(-1)?.id) {
          publishWind({...snap, activity:msg.type === "thought" ? "thinking" : "working"});
        }
      } catch {}
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      windOffline = true; publishWind(snap);
      $("connDot").className = "dot err";
      if (ev.code === 4401) {
        $("authGate").classList.add("open");
        showToast("Invalid bearer token");
        return;
      }
      $("statusText").textContent = "Reconnecting…";
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, reconnectMs);
      reconnectMs = Math.min(8000, reconnectMs * 1.5);
    };
  }

  $("tokenSaveBtn").onclick = async () => {
    const raw = $("tokenInput").value.trim();
    if (!raw) return;
    const ok = await exchangeToken(raw).catch(() => false);
    if (!ok) {
      showToast("Invalid bearer token");
      return;
    }
    $("tokenInput").value = "";
    $("authGate").classList.remove("open");
    connect();
  };

  function syncThemeUi() {
    const isPaper = document.documentElement.getAttribute("data-theme") === "paper";
    const btn = $("themeToggleBtn");
    if (btn) {
      btn.setAttribute("title", isPaper ? "Switch to Field Dark" : "Switch to Field Paper");
      btn.setAttribute("aria-label", isPaper ? "Switch to Field Dark" : "Switch to Field Paper");
    }
    const meta = $("themeColorMeta");
    if (meta) meta.setAttribute("content", isPaper ? "#EEE7D9" : "#101A16");
  }
  function toggleTheme() {
    const isPaper = document.documentElement.getAttribute("data-theme") === "paper";
    const next = isPaper ? "dark" : "paper";
    if (next === "paper") document.documentElement.setAttribute("data-theme", "paper");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("aeolus_pwa_theme", next); } catch {}
    syncThemeUi();
    pushWorldEngineState({ theme: next });
    showToast(next === "paper" ? "Field Paper theme" : "Field Dark theme");
  }
  syncThemeUi();
  initWorldEngine();

  $("modelPill").onclick = () => openSheet("models");
  $("sessionsPill").onclick = () => openSheet("sessions");
  $("pausePill").onclick = () => sendAction({ type: "pause", paused: !(snap && snap.paused) });
  $("themeToggleBtn").onclick = toggleTheme;
  if ($("sidebarThemeBtn")) $("sidebarThemeBtn").onclick = toggleTheme;
  if ($("sidebarNewBtn")) $("sidebarNewBtn").onclick = () => sendAction({ type: "new" });
  if ($("skyScrubToggleBtn")) {
    $("skyScrubToggleBtn").onclick = () => {
      const p = $("skyScrubPill");
      if (p) p.classList.toggle("expanded");
    };
  }
  if ($("skyScrubCloseBtn")) {
    $("skyScrubCloseBtn").onclick = () => {
      const p = $("skyScrubPill");
      if (p) p.classList.remove("expanded");
    };
  }
  if ($("skyScrubRange")) {
    $("skyScrubRange").addEventListener("input", (e) => {
      setSkyOffsetMinutes(Number(e.target.value));
    });
  }
  if ($("skyScrubLiveBtn")) {
    $("skyScrubLiveBtn").onclick = () => {
      if ($("skyScrubRange")) $("skyScrubRange").value = "0";
      setSkyOffsetMinutes(0);
    };
  }

  function dispatchControl(el) {
    const act = el.getAttribute("data-action");
    const pr = el.getAttribute("data-prompt");
    const sh = el.getAttribute("data-sheet");
    if (sh) openSheet(sh);
    else if (pr) sendAction({ type: "prompt", text: pr });
    else if (act === "pivot") sendAction({ type: "pivot" });
    else if (act === "new") sendAction({ type: "new" });
    else if (act === "onboard") openSheet("onboard");
    else if (act === "presence") openSheet("presence");
    else if (act === "voice") openSheet("voice");
    else if (act === "toggle-theme") toggleTheme();
    else if (act === "copy-last") {
      const assts = (snap && snap.messages || []).filter((m) => m.role === "assistant" && m.content);
      if (assts.length) copyText(assts[assts.length - 1].content);
      else showToast("No response yet");
    }
  }

  document.querySelectorAll(".chip, .sb-nav-btn, #sidebarWorldPill, #sidebarWorldsBtn").forEach((el) => {
    el.onclick = () => dispatchControl(el);
  });

  function submitPrompt() {
    const busy = snap && ["thinking","working","tool_use"].includes(snap.activity);
    if (busy) {
      sendAction({ type: "cancel" });
      return;
    }
    const text = promptEl.value.trim();
    if (!text) return;
    promptEl.value = "";
    promptEl.style.height = "auto";
    sendAction({ type: "prompt", text });
  }

  sendBtn.onclick = submitPrompt;
  promptEl.addEventListener("input", () => {
    promptEl.style.height = "auto";
    promptEl.style.height = Math.min(130, promptEl.scrollHeight) + "px";
  });
  promptEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submitPrompt();
    }
  });

  // Register Service Worker & optional desktop/mobile notifications
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  function notifyBrowser(title, body) {
    if (document.visibilityState === "visible") return;
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification(title, { body: String(body || "").slice(0, 140), icon: "/icon.svg" }); } catch {}
    }
  }

  // Multimodal upload (image / audio / file -> /api/upload -> native ACP content blocks)
  async function uploadBlob(blob, fileName, mimeType, defaultPrompt) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const dataBase64 = btoa(bin);
    const typed = promptEl.value.trim();
    const caption = typed || (defaultPrompt || "");
    if (typed) { promptEl.value = ""; promptEl.style.height = "auto"; }
    showToast("Uploading " + fileName + "…");
    const res = await fetch("/api/upload", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName, mimeType, dataBase64, prompt: caption, sendPrompt: true }),
    });
    const out = await res.json().catch(() => ({ ok: false }));
    showToast(out.ok ? "Sent " + fileName : (out.error || "Upload failed"));
  }

  $("lookBtn").onclick = () => $("cameraInput").click();
  $("cameraInput").onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    e.target.value = "";
    await uploadBlob(file, file.name || "look.jpg", file.type || "image/jpeg", "Take a look at this.");
  };
  $("uploadBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    e.target.value = "";
    await uploadBlob(file, file.name || "upload.bin", file.type || "application/octet-stream");
  };

  const MIC_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg>';
  const STOP_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';
  let activeRecorder = null;
  let audioChunks = [];
  $("voiceBtn").onclick = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    if (activeRecorder && activeRecorder.state === "recording") {
      activeRecorder.stop();
      $("voiceBtn").innerHTML = MIC_SVG;
      $("voiceBtn").classList.remove("recording");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      showToast("Voice recording unsupported in this browser");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm"
        : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "audio/ogg");
      audioChunks = [];
      activeRecorder = new MediaRecorder(stream, { mimeType });
      activeRecorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) audioChunks.push(ev.data); };
      activeRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunks, { type: mimeType });
        const ext = mimeType.includes("mp4") ? "m4a" : (mimeType.includes("webm") ? "webm" : "ogg");
        await uploadBlob(blob, "voice." + ext, mimeType);
      };
      activeRecorder.start();
      $("voiceBtn").innerHTML = STOP_SVG;
      $("voiceBtn").classList.add("recording");
      showToast("Recording voice note… tap stop to send");
    } catch {
      showToast("Microphone permission denied");
    }
  };

  connect();
  if (initialSheet && ["stage", "sparks", "gaze", "chemistry", "deck", "about", "worlds"].includes(initialSheet)) {
    setTimeout(() => openSheet(initialSheet), 500);
  }
})();
</script>
</body>
</html>`;
}
