/**
 * Standalone iPhone-first Mobile Web Companion PWA for `aeolus remote`.
 * Zero external CDN dependencies — works completely offline over Tailscale or LAN Wi-Fi.
 */

export const MOBILE_MANIFEST_JSON = JSON.stringify(
  {
    name: "Aeolus",
    short_name: "Aeolus",
    description: "Open-source workbench for Google Antigravity CLI — Built by Ousia Research",
    start_url: "/",
    display: "standalone",
    background_color: "#090d16",
    theme_color: "#090d16",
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
  <rect width="128" height="128" rx="28" fill="#090d16"/>
  <rect x="8" y="8" width="112" height="112" rx="22" fill="none" stroke="#38bdf8" stroke-width="4"/>
  <text x="64" y="54" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="22" fill="#94a3b8">10</text>
  <text x="64" y="92" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="44" font-weight="700" fill="#38bdf8">Ne</text>
</svg>`;

export function buildMobileAppHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="Aeolus" />
<meta name="theme-color" content="#090d16" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icon.svg" />
<title>Aeolus — Antigravity Cockpit</title>
<style>
  :root {
    --bg: #090d16;
    --panel: #111827;
    --elevated: #172033;
    --border: #243047;
    --text: #e2e8f0;
    --bright: #f8fafc;
    --muted: #8b9bb4;
    --primary: #38bdf8;
    --secondary: #a78bfa;
    --accent: #fbbf24;
    --ok: #34d399;
    --warn: #f59e0b;
    --err: #f87171;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; height: 100%; width: 100%;
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    font-size: 15px; line-height: 1.45; overscroll-behavior: none;
  }
  .app {
    display: flex; flex-direction: column; height: 100dvh; max-width: 860px; margin: 0 auto;
    padding-top: env(safe-area-inset-top);
  }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 10px 14px; background: var(--panel); border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .sprite-badge {
    width: 28px; height: 28px; border-radius: 7px; border: 1px solid var(--border);
    object-fit: cover; image-rendering: pixelated; background: var(--surface2);
    display: none; flex-shrink: 0;
  }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--warn); flex-shrink: 0; }
  .dot.ok { background: var(--ok); }
  .dot.busy { background: var(--primary); animation: pulse 1.2s infinite; }
  .dot.err { background: var(--err); }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.35} }
  .title { font-weight: 700; font-size: 14px; color: var(--bright); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pills { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
  .pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
    padding: 4px 8px; border-radius: 999px; border: 1px solid var(--border);
    background: var(--elevated); color: var(--text); cursor: pointer; white-space: nowrap;
  }
  .pill.primary { border-color: var(--primary); color: var(--primary); }
  .pill.warn { border-color: var(--warn); color: var(--warn); }
  .pill.err { border-color: var(--err); color: var(--err); }
  .subbar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 14px; font-size: 12px; color: var(--muted);
    background: #0d1320; border-bottom: 1px solid var(--border); flex-shrink: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  #messages {
    flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch;
    padding: 14px; display: flex; flex-direction: column; gap: 12px;
  }
  .msg {
    padding: 11px 13px; border-radius: 12px; border: 1px solid var(--border);
    background: var(--panel); user-select: text; -webkit-user-select: text;
    word-break: break-word;
  }
  .msg.user { background: #132238; border-color: #264166; align-self: flex-end; max-width: 92%; }
  .msg.assistant { background: var(--panel); border-color: var(--border); }
  .msg.system { background: #191d2a; border-style: dashed; color: var(--muted); font-size: 13px; }
  .msg-head {
    display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;
    font-size: 11px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .copy-btn {
    background: transparent; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 2px 7px; font-size: 11px; cursor: pointer;
  }
  .copy-btn:active { border-color: var(--primary); color: var(--primary); }
  .msg-body { white-space: pre-wrap; }
  pre.code {
    background: #060911; border: 1px solid var(--border); border-radius: 8px;
    padding: 10px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12.5px; line-height: 1.4; margin: 8px 0; position: relative;
  }
  .code-bar {
    display: flex; justify-content: space-between; align-items: center;
    font-size: 11px; color: var(--muted); margin-bottom: 6px;
  }
  details.tool {
    margin-top: 8px; border: 1px solid var(--border); border-radius: 8px;
    background: #0c1220; padding: 6px 9px; font-size: 12px;
  }
  details.tool summary { cursor: pointer; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--primary); }
  .diff-add { color: var(--ok); }
  .diff-del { color: var(--err); }
  .approval-card {
    margin: 0 12px 8px; padding: 12px; border-radius: 12px;
    background: #1f170b; border: 1.5px solid var(--warn); flex-shrink: 0;
  }
  .approval-card.sev-high { background: #261014; border-color: var(--err); }
  .approval-card.sev-low { background: #0e1d26; border-color: var(--ok); }
  .approval-title { font-weight: 700; color: var(--accent); margin-bottom: 5px; font-size: 13.5px; }
  .blast-line {
    font-weight: 700; font-size: 13px; padding: 6px 9px; border-radius: 8px;
    margin-bottom: 8px; background: rgba(0,0,0,0.28); border: 1px solid var(--border);
    line-height: 1.35;
  }
  .blast-line.sev-high { color: var(--err); border-color: var(--err); }
  .blast-line.sev-medium { color: var(--warn); border-color: var(--warn); }
  .blast-line.sev-low { color: var(--ok); border-color: var(--ok); }
  .approval-guardian { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
  details.approval-details { margin-bottom: 10px; }
  details.approval-details summary {
    cursor: pointer; font-size: 12.5px; color: var(--primary); font-weight: 600;
    user-select: none; margin-bottom: 5px;
  }
  .approval-payload {
    max-height: 180px; overflow: auto; background: #090d16; border: 1px solid var(--border);
    border-radius: 8px; padding: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px; white-space: pre-wrap; user-select: text; -webkit-user-select: text;
  }
  .approval-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .hatch-card {
    margin: 0 12px 8px; padding: 12px; border-radius: 12px;
    background: #0e1d2f; border: 1.5px solid var(--primary); flex-shrink: 0;
  }
  .hatch-title { font-weight: 700; color: var(--primary); margin-bottom: 4px; font-size: 14px; }
  .hatch-meta { font-size: 12.5px; color: var(--text); margin-bottom: 8px; line-height: 1.4; }
  .hatch-files {
    background: #090d16; border: 1px solid var(--border); border-radius: 8px;
    padding: 7px 9px; margin-bottom: 10px; font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    display: flex; flex-direction: column; gap: 4px;
  }
  .hatch-file-row { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hatch-file-row b { color: var(--bright); }
  .hatch-warn { font-size: 12px; color: var(--warn); margin-bottom: 8px; }
  .hatch-banner {
    margin: 0 12px 6px; padding: 7px 11px; border-radius: 10px;
    background: #0e1d2f; border: 1px solid var(--border); flex-shrink: 0;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    font-size: 12.5px; color: var(--text);
  }
  .first-breath-card {
    border: 1px solid var(--primary); background: #0e1d2f; border-radius: 12px;
    padding: 14px; display: flex; flex-direction: column; gap: 8px;
  }
  .first-breath-card .fb-title { font-weight: 700; color: var(--primary); font-size: 15px; }
  .first-breath-card .fb-body { font-size: 13.5px; color: var(--text); line-height: 1.45; }
  .btn {
    border: 1px solid var(--border); background: var(--elevated); color: var(--bright);
    padding: 9px 13px; border-radius: 9px; font-size: 13.5px; font-weight: 600; cursor: pointer;
    flex: 1; min-width: 90px; text-align: center;
  }
  .btn.ok { background: #0f3a2e; border-color: var(--ok); color: var(--ok); }
  .btn.deny { background: #3a1419; border-color: var(--err); color: var(--err); }
  .btn.primary { background: #0e2e45; border-color: var(--primary); color: var(--primary); }
  .chips {
    display: flex; gap: 6px; overflow-x: auto; padding: 6px 12px 0; flex-shrink: 0;
    scrollbar-width: none;
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    background: var(--panel); border: 1px solid var(--border); color: var(--muted);
    padding: 4px 10px; border-radius: 999px; font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; cursor: pointer; white-space: nowrap;
  }
  .composer {
    display: flex; align-items: flex-end; gap: 8px;
    padding: 8px 12px calc(10px + env(safe-area-inset-bottom));
    background: var(--panel); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  textarea#prompt {
    flex: 1; min-height: 40px; max-height: 130px; resize: none;
    background: var(--bg); color: var(--bright); border: 1px solid var(--border);
    border-radius: 12px; padding: 9px 12px; font-size: 15px; font-family: inherit;
    outline: none; line-height: 1.35;
  }
  textarea#prompt:focus { border-color: var(--primary); }
  #sendBtn {
    height: 40px; padding: 0 16px; border-radius: 12px; border: none;
    background: var(--primary); color: #04131f; font-weight: 700; font-size: 14px; cursor: pointer;
  }
  #sendBtn.stop { background: var(--err); color: #fff; }
  .sheet-backdrop {
    position: fixed; inset: 0; background: rgba(2,6,14,0.72);
    display: none; align-items: flex-end; justify-content: center; z-index: 50;
  }
  .sheet-backdrop.open { display: flex; }
  .sheet {
    width: 100%; max-width: 640px; max-height: 75dvh; overflow-y: auto;
    background: var(--panel); border-top: 1px solid var(--border); border-radius: 16px 16px 0 0;
    padding: 16px 16px calc(20px + env(safe-area-inset-bottom));
  }
  .sheet h3 { margin: 0 0 10px; font-size: 15px; color: var(--bright); }
  .sheet-row {
    padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px;
    background: var(--elevated); margin-bottom: 8px; cursor: pointer;
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
  }
  .sheet-row.active { border-color: var(--primary); }
  #toast {
    position: fixed; top: calc(56px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%);
    background: var(--elevated); border: 1px solid var(--primary); color: var(--bright);
    padding: 7px 14px; border-radius: 999px; font-size: 12.5px; display: none; z-index: 60;
    box-shadow: 0 8px 24px rgba(0,0,0,0.45);
  }
  .auth-gate {
    padding: 24px 18px; display: none; flex-direction: column; gap: 12px; margin: auto; max-width: 400px;
  }
  .auth-gate.open { display: flex; }
  .auth-gate input {
    padding: 11px 12px; border-radius: 10px; border: 1px solid var(--border);
    background: var(--panel); color: var(--bright); font-size: 15px; font-family: ui-monospace, monospace;
  }
  .studio-credit {
    padding: 0 12px max(4px, env(safe-area-inset-bottom));
    display: flex; justify-content: space-between; align-items: center;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px; letter-spacing: 0.02em; color: var(--muted); opacity: 0.72;
    background: var(--panel); flex-shrink: 0;
  }
  .studio-credit a { color: inherit; text-decoration: none; }
</style>
</head>
<body>
<div class="app">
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
    </div>
  </header>

  <div class="subbar">
    <span id="statusText">Connecting…</span>
    <span id="quotaText"></span>
  </div>

  <div id="authGate" class="auth-gate">
    <div style="font-weight:700;font-size:17px;color:var(--bright)">Connect to Aeolus</div>
    <div style="color:var(--muted);font-size:13px">Scan the QR code printed by <code>aeolus remote</code> or paste your bearer token below.</div>
    <input id="tokenInput" type="password" placeholder="Bearer token" autocomplete="off" />
    <button class="btn primary" id="tokenSaveBtn" type="button">Connect</button>
    <div style="color:var(--muted);font-size:11px;font-family:ui-monospace,monospace;opacity:0.78">Built by Ousia Research · ousiaresearch.xyz</div>
  </div>

  <main id="messages"></main>

  <div id="liveStepsBar" style="display:none;margin:0 12px 6px;padding:8px 10px;border-radius:10px;background:var(--surface2);border:1px solid var(--border);font-size:12px;line-height:1.45"></div>
  <div id="onboardingHost"></div>
  <div id="approvalHost"></div>

  <div class="chips">
    <button class="chip" data-action="pivot">/pivot</button>
    <button class="chip" data-prompt="/compact">/compact</button>
    <button class="chip" data-action="new">/new</button>
    <button class="chip" data-action="onboard">/onboard</button>
    <button class="chip" data-action="presence">/presence</button>
    <button class="chip" data-sheet="briefing">☀ briefing</button>
    <button class="chip" data-sheet="reminders">⏰ remind</button>
    <button class="chip" data-sheet="connect">🔌 apps</button>
    <button class="chip" data-sheet="projects">📁 proj</button>
    <button class="chip" data-sheet="recall">🧠 recall</button>
    <button class="chip" data-sheet="missions">🚀 missions</button>
    <button class="chip" data-sheet="journal">📓 journal</button>
    <button class="chip" data-sheet="flows">⚡ flows</button>
    <button class="chip" data-action="voice">/voice</button>
    <button class="chip" data-sheet="fleet">🛰 fleet</button>
    <button class="chip" data-sheet="packs">📦 packs</button>
    <button class="chip" data-sheet="models">models</button>
    <button class="chip" data-sheet="sessions">sessions</button>
    <button class="chip" data-sheet="artifacts">artifacts</button>
    <button class="chip" data-action="copy-last">copy last</button>
  </div>

  <div class="composer">
    <input id="fileInput" type="file" accept="image/*,audio/*,.md,.txt,.json,.ts,.js,.py" style="display:none" />
    <button class="pill" id="uploadBtn" type="button" title="Attach image, audio or file">📎</button>
    <button class="pill" id="voiceBtn" type="button" title="Record voice note (native agy audio)">🎤</button>
    <textarea id="prompt" rows="1" placeholder="Message Aeolus…"></textarea>
    <button id="sendBtn" type="button">Send</button>
  </div>
  <div class="studio-credit">
    <span>Built by Ousia Research</span>
    <a href="https://ousiaresearch.xyz" target="_blank" rel="noopener noreferrer">ousiaresearch.xyz</a>
  </div>
</div>

<div id="sheetBackdrop" class="sheet-backdrop">
  <div class="sheet" id="sheetContent"></div>
</div>
<div id="toast"></div>

<script>
(() => {
  const qs = new URLSearchParams(location.search);
  let urlToken = qs.get("token");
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

    const speakBtn = document.createElement("button");
    speakBtn.className = "copy-btn";
    speakBtn.type = "button";
    speakBtn.textContent = "🔊";
    speakBtn.title = "Play voice reply";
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
    const prevLabel = btn ? btn.textContent : "🔊";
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
      if (btn) { btn.disabled = false; btn.textContent = prevLabel; }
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

    const contentText = m.role === "assistant" ? stripHatchXml(m.content || "") : (m.content || "");
    if (entry.lastContent !== contentText) {
      entry.lastContent = contentText;
      entry.copyBtn.style.display = contentText ? "" : "none";
      if (entry.speakBtn) entry.speakBtn.style.display = (m.role === "assistant" && contentText) ? "" : "none";
      entry.bodyHost.replaceChildren();
      if (contentText) {
        entry.bodyHost.appendChild(renderRichBody(contentText));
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
    if (!vid || !img) return;
    let cached = spriteUrlCache.get(state);
    if (!cached) {
      try {
        const hdrs = token ? { Authorization: "Bearer " + token } : {};
        const res = await fetch("/api/sprite?state=" + encodeURIComponent(state), { headers: hdrs, credentials: "same-origin" });
        if (res.status === 404) {
          spriteMissing = true;
          vid.style.display = "none";
          img.style.display = "none";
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
    } else {
      vid.style.display = "none";
      if (img.src !== cached.url) img.src = cached.url;
      img.style.display = "block";
    }
  }

  function renderSnapshot(s) {
    snap = s;
    const busy = ["thinking","working","tool_use"].includes(s.activity);
    const dot = $("connDot");
    dot.className = "dot " + (s.paused ? "err" : busy ? "busy" : s.activity === "error" ? "err" : "ok");
    void updateSpriteBadge(s.activity);
    $("headerTitle").textContent = s.sessionTitle || "ANTIGRAVITY";
    const curModel = (s.models || []).find((m) => m.modelId === s.currentModelId);
    $("modelPill").textContent = curModel ? curModel.name.replace(/^Gemini \\d+\\s*/i, "G ").slice(0, 14) : (s.currentModelId || "model").slice(0, 14);
    $("pausePill").textContent = s.paused ? "PAUSED" : "pause";
    $("pausePill").className = "pill " + (s.paused ? "err" : "");
    $("statusText").textContent = (s.paused ? "ESTOP PAUSED · " : "") + (s.statusNote || s.activity);

    const qParts = [];
    if (s.quota && s.quota.gemini && s.quota.gemini.fiveHour) qParts.push("G:" + s.quota.gemini.fiveHour.remainingPct + "%");
    if (s.quota && s.quota.thirdParty && s.quota.thirdParty.fiveHour) qParts.push("C:" + s.quota.thirdParty.fiveHour.remainingPct + "%");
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
          cardHtml += "<div class='approval-guardian'>🛡 Guardian (" + esc(gv.decision) + " · " + esc(gv.risk) + "): " + esc(gv.reason || "") + "</div>";
        }
        if (payloadText) {
          const summaryLabel = detail && detail.isPatch
            ? ("👁 View Patch (" + esc(detail.headline || "diff") + ")")
            : ("👁 View Details (" + esc((detail && detail.headline) || "payload") + ")");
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

  function openSheet(kind) {
    if (!snap) return;
    const sc = $("sheetContent");
    sc.innerHTML = "";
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
    } else if (kind === "connect") {
      sc.innerHTML = "<h3>🔌 Connect Apps (Composio)</h3><p style='color:var(--muted);font-size:12px'>Loading connected OAuth apps…</p>";
      loadConnectSheet(sc);
    } else if (kind === "projects") {
      sc.innerHTML = "<h3>📁 Project Workspaces</h3><p style='color:var(--muted);font-size:12px'>Loading bookmarked repos…</p>";
      loadProjectsSheet(sc);
    } else if (kind === "recall") {
      sc.innerHTML = "<h3>🧠 Deep Recall Vault</h3><p style='color:var(--muted);font-size:12px'>Loading knowledge vault…</p>";
      loadRecallSheet(sc);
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
          appendSheetNote(sc, "No matches for \"" + escHtml(queryText) + "\".");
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
      pre.style.cssText = "white-space:pre-wrap;font-size:12px;line-height:1.45;background:rgba(255,255,255,0.04);padding:10px;border-radius:10px;max-height:50vh;overflow:auto;margin:6px 0 12px";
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
      lineEl.style.cssText = "display:flex;gap:8px;padding:1px 4px;cursor:pointer;border-radius:4px;" + (commented.has(lnNum) ? "background:rgba(255,184,108,0.14)" : "");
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

    const dlBtn = document.createElement("a");
    dlBtn.className = "btn";
    dlBtn.textContent = "⬇ Download .md";
    dlBtn.href = "/api/artifact/download?name=" + encodeURIComponent(artifact.name);
    dlBtn.download = artifact.name;
    dlBtn.style.textDecoration = "none";
    actions.appendChild(dlBtn);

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

  function closeSheet() { $("sheetBackdrop").classList.remove("open"); }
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
        else if (msg.type === "turn_done") {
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
      } catch {}
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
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

  $("modelPill").onclick = () => openSheet("models");
  $("sessionsPill").onclick = () => openSheet("sessions");
  $("pausePill").onclick = () => sendAction({ type: "pause", paused: !(snap && snap.paused) });

  document.querySelectorAll(".chip").forEach((el) => {
    el.onclick = () => {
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
      else if (act === "copy-last") {
        const assts = (snap && snap.messages || []).filter((m) => m.role === "assistant" && m.content);
        if (assts.length) copyText(assts[assts.length - 1].content);
        else showToast("No response yet");
      }
    };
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
    if (e.key === "Enter" && !e.shiftKey) {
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
  async function uploadBlob(blob, fileName, mimeType) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const dataBase64 = btoa(bin);
    const caption = promptEl.value.trim();
    if (caption) { promptEl.value = ""; promptEl.style.height = "auto"; }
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

  $("uploadBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    e.target.value = "";
    await uploadBlob(file, file.name || "upload.bin", file.type || "application/octet-stream");
  };

  let activeRecorder = null;
  let audioChunks = [];
  $("voiceBtn").onclick = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    if (activeRecorder && activeRecorder.state === "recording") {
      activeRecorder.stop();
      $("voiceBtn").textContent = "🎤";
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
      $("voiceBtn").textContent = "⏹";
      showToast("Recording voice note… tap ⏹ to send");
    } catch {
      showToast("Microphone permission denied");
    }
  };

  connect();
})();
</script>
</body>
</html>`;
}
