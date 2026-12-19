"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  safeStorage,
  screen,
  shell,
} = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const zlib = require("node:zlib");

const APP_BG = "#101A16";
const DEFAULT_LOCAL_PORT = 8787;
const DEFAULT_BOUNDS = { width: 1320, height: 860 };
const MIN_WIDTH = 760;
const MIN_HEIGHT = 540;
const SUMMON_SHORTCUT = "CommandOrControl+Shift+A";
const CONFIG_FILENAME = "config.json";
const CONNECT_HTML_PATH = path.join(__dirname, "connect.html");
const CONNECT_FILE_URL = pathToFileURL(CONNECT_HTML_PATH).href;
const ALLOWED_REMOTE_PERMISSIONS = new Set([
  "media",
  "clipboard-read",
  "clipboard-sanitized-write",
  "notifications",
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let activeServerOrigin = null;
let memoryToken = "";
let lastError = null;
let boundsSaveTimer = null;
let localChild = null;
let localStartupPromise = null;
let localStderrTail = [];

function getConfigPath() {
  return path.join(app.getPath("userData"), CONFIG_FILENAME);
}

function getLocalRemoteConfigPath() {
  return path.join(os.homedir(), ".gemini", "aeolus", "remote.json");
}

function isLoopbackHost(hostname) {
  const clean = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (clean === "localhost" || clean === "127.0.0.1" || clean === "::1") {
    return true;
  }
  return /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(clean);
}

function validateServerUrl(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Server URL must be a string." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Please enter a server URL." };
  }
  if (trimmed.length > 2048 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, error: "Server URL contains invalid characters." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format. Example: https://aeolus.example.com" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Embedded credentials in URLs are not allowed. Use the token field instead." };
  }
  if (parsed.protocol === "https:") {
    // Allowed for remote VPS, Tailscale HTTPS, and Named Cloudflare Tunnels.
  } else if (parsed.protocol === "http:") {
    if (!isLoopbackHost(parsed.hostname)) {
      return {
        ok: false,
        error: "Plaintext http:// is only allowed for loopback addresses (localhost, 127.0.0.1, [::1]). Use https:// for remote servers.",
      };
    }
  } else {
    return {
      ok: false,
      error: `Unsupported URL scheme "${parsed.protocol}". Use https:// or loopback http://.`,
    };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const baseUrl = cleanPath && cleanPath !== "/" ? `${parsed.origin}${cleanPath}` : parsed.origin;
  return {
    ok: true,
    origin: parsed.origin,
    baseUrl,
    isLoopback: isLoopbackHost(parsed.hostname),
  };
}

function isSafeExternalUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function readLocalRemoteConfig() {
  const fallback = { port: DEFAULT_LOCAL_PORT, token: "" };
  try {
    const cfgPath = getLocalRemoteConfigPath();
    if (!fs.existsSync(cfgPath)) return fallback;
    const raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const port =
      Number.isInteger(raw?.webPort) && raw.webPort >= 1 && raw.webPort <= 65535
        ? raw.webPort
        : DEFAULT_LOCAL_PORT;
    const token = typeof raw?.webToken === "string" ? raw.webToken.trim() : "";
    return { port, token };
  } catch {
    return fallback;
  }
}

function sanitizeBounds(bounds) {
  const width =
    Number.isFinite(bounds?.width) && bounds.width >= MIN_WIDTH
      ? Math.round(bounds.width)
      : DEFAULT_BOUNDS.width;
  const height =
    Number.isFinite(bounds?.height) && bounds.height >= MIN_HEIGHT
      ? Math.round(bounds.height)
      : DEFAULT_BOUNDS.height;
  if (!Number.isFinite(bounds?.x) || !Number.isFinite(bounds?.y)) {
    return { width, height };
  }
  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  try {
    const display = screen.getDisplayMatching({ x, y, width, height });
    const area = display?.workArea;
    if (!area) return { width, height };
    const clampedW = Math.min(width, area.width);
    const clampedH = Math.min(height, area.height);
    const visibleX = x + clampedW > area.x + 40 && x < area.x + area.width - 40;
    const visibleY = y + clampedH > area.y + 40 && y < area.y + area.height - 40;
    if (!visibleX || !visibleY) {
      return { width: clampedW, height: clampedH };
    }
    return { x, y, width: clampedW, height: clampedH };
  } catch {
    return { width, height };
  }
}

function loadConfig() {
  const defaults = {
    serverUrl: null,
    bounds: { ...DEFAULT_BOUNDS },
    encryptedToken: null,
    tokenStorageMode: "none",
  };
  try {
    const cfgPath = getConfigPath();
    if (!fs.existsSync(cfgPath)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    let serverUrl = null;
    if (typeof parsed?.serverUrl === "string") {
      const checked = validateServerUrl(parsed.serverUrl);
      if (checked.ok) serverUrl = checked.baseUrl;
    }
    const bounds = {
      width: Number.isFinite(parsed?.bounds?.width) ? parsed.bounds.width : DEFAULT_BOUNDS.width,
      height: Number.isFinite(parsed?.bounds?.height) ? parsed.bounds.height : DEFAULT_BOUNDS.height,
      ...(Number.isFinite(parsed?.bounds?.x) ? { x: parsed.bounds.x } : {}),
      ...(Number.isFinite(parsed?.bounds?.y) ? { y: parsed.bounds.y } : {}),
    };
    const encryptedToken =
      typeof parsed?.encryptedToken === "string" && parsed.encryptedToken.length > 0
        ? parsed.encryptedToken
        : null;
    const tokenStorageMode =
      encryptedToken && parsed?.tokenStorageMode === "safeStorage" ? "safeStorage" : "none";
    return { serverUrl, bounds, encryptedToken, tokenStorageMode };
  } catch {
    return defaults;
  }
}

function writeConfigAtomic(cfg) {
  const cfgPath = getConfigPath();
  const dir = path.dirname(cfgPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const payload = JSON.stringify(
    {
      serverUrl: cfg.serverUrl ?? null,
      bounds: cfg.bounds ?? { ...DEFAULT_BOUNDS },
      encryptedToken: cfg.encryptedToken ?? null,
      tokenStorageMode: cfg.encryptedToken ? "safeStorage" : "none",
    },
    null,
    2,
  );
  const tmpPath = `${cfgPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, cfgPath);
  fs.chmodSync(cfgPath, 0o600);
}

function decryptStoredToken(cfg) {
  if (!cfg.encryptedToken) return "";
  try {
    if (!safeStorage.isEncryptionAvailable()) return "";
    return safeStorage.decryptString(Buffer.from(cfg.encryptedToken, "base64"));
  } catch {
    return "";
  }
}

function sealToken(rawToken) {
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token) {
    memoryToken = "";
    return { encryptedToken: null, tokenStorageMode: "none", tokenPersisted: true };
  }
  memoryToken = token;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encryptedToken = safeStorage.encryptString(token).toString("base64");
      return { encryptedToken, tokenStorageMode: "safeStorage", tokenPersisted: true };
    }
  } catch {
    // Fall through to fail-closed memory-only storage.
  }
  return { encryptedToken: null, tokenStorageMode: "none", tokenPersisted: false };
}

function getEffectiveToken(cfg) {
  if (memoryToken) return memoryToken;
  const decrypted = decryptStoredToken(cfg);
  if (decrypted) memoryToken = decrypted;
  return decrypted;
}

function scheduleBoundsSave() {
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => {
    boundsSaveTimer = null;
    persistWindowBounds();
  }, 400);
}

function persistWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
  try {
    const cfg = loadConfig();
    cfg.bounds = mainWindow.getBounds();
    writeConfigAtomic(cfg);
  } catch {
    // Best-effort bounds persistence.
  }
}

function probeServerHealth(baseUrl, token, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(`${baseUrl}/health`);
    } catch {
      resolve({ reachable: false, ok: false });
      return;
    }
    const client = parsed.protocol === "https:" ? https : http;
    const headers = { Accept: "application/json" };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const req = client.request(
      parsed,
      { method: "GET", headers, timeout: timeoutMs },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(body);
          } catch {
            // Non-JSON health response.
          }
          const isAeolus = json?.service === "aeolus-remote";
          resolve({
            reachable: true,
            ok: res.statusCode === 200 && Boolean(json?.ok ?? true),
            status: res.statusCode,
            service: json?.service,
            isAeolus,
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ reachable: false, ok: false });
    });
    req.on("error", () => {
      resolve({ reachable: false, ok: false });
    });
    req.end();
  });
}

async function authenticateAndLoad(baseUrl, origin, token) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { ok: false, error: "Window is unavailable." };
  }
  const ses = mainWindow.webContents.session;
  activeServerOrigin = origin;

  if (token) {
    if (typeof ses.fetch === "function") {
      try {
        const res = await ses.fetch(`${baseUrl}/api/auth`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Origin: origin,
          },
          body: JSON.stringify({ token }),
        });
        if (res.status === 401) {
          activeServerOrigin = null;
          return { ok: false, error: "Invalid pairing token (401 Unauthorized)." };
        }
        if (res.status === 429) {
          activeServerOrigin = null;
          return { ok: false, error: "Too many failed authentication attempts. Wait and try again." };
        }
        if (!res.ok) {
          activeServerOrigin = null;
          return { ok: false, error: `Authentication failed (HTTP ${res.status}).` };
        }
      } catch (err) {
        activeServerOrigin = null;
        return { ok: false, error: `Failed to authenticate with server: ${err?.message || "network error"}` };
      }
    } else {
      // Fallback for older Electron builds without session.fetch: server 302-strips ?token=.
      await mainWindow.loadURL(`${baseUrl}/?token=${encodeURIComponent(token)}`);
      lastError = null;
      return { ok: true };
    }
  }

  await mainWindow.loadURL(`${baseUrl}/`);
  lastError = null;
  return { ok: true };
}

async function openConnectScreen(errorMessage = null) {
  activeServerOrigin = null;
  lastError = errorMessage;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.loadFile(CONNECT_HTML_PATH);
}

function getAeolusBinaryCandidates() {
  const candidates = [];
  if (process.env.AEOLUS_BIN && process.env.AEOLUS_BIN.trim()) {
    candidates.push(process.env.AEOLUS_BIN.trim());
  }
  candidates.push("aeolus");
  const home = os.homedir();
  candidates.push(
    path.join(home, ".local", "bin", "aeolus"),
    "/opt/homebrew/bin/aeolus",
    "/usr/local/bin/aeolus",
  );
  return [...new Set(candidates)];
}

function spawnLocalGateway(binaryPath) {
  return new Promise((resolve) => {
    localStderrTail = [];
    let settled = false;
    let child;
    try {
      child = spawn(binaryPath, ["remote", "--tunnel", "none"], {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        env: { ...process.env },
      });
    } catch (err) {
      resolve({ ok: false, error: err });
      return;
    }

    const pushLog = (chunk) => {
      const lines = String(chunk || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      for (const line of lines) {
        localStderrTail.push(line);
        if (localStderrTail.length > 20) localStderrTail.shift();
      }
    };
    child.stdout?.on("data", pushLog);
    child.stderr?.on("data", pushLog);

    child.once("error", (err) => {
      if (localChild === child) localChild = null;
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: err });
      }
    });
    child.once("spawn", () => {
      localChild = child;
      if (!settled) {
        settled = true;
        resolve({ ok: true, child });
      }
    });
    child.once("exit", () => {
      if (localChild === child) localChild = null;
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startLocalAeolus() {
  if (localStartupPromise) return localStartupPromise;
  localStartupPromise = (async () => {
    let localCfg = readLocalRemoteConfig();
    let localUrl = `http://127.0.0.1:${localCfg.port}`;
    let probe = await probeServerHealth(localUrl, localCfg.token, 1200);

    if (!probe.reachable) {
      let started = false;
      for (const candidate of getAeolusBinaryCandidates()) {
        if (candidate !== "aeolus" && !fs.existsSync(candidate)) continue;
        const result = await spawnLocalGateway(candidate);
        if (result.ok) {
          started = true;
          break;
        }
        if (result.error?.code !== "ENOENT") {
          return {
            ok: false,
            error: `Could not launch "${candidate}": ${result.error?.message || "spawn error"}`,
          };
        }
      }
      if (!started) {
        return {
          ok: false,
          error: "Could not find the `aeolus` CLI on PATH. Install Aeolus or connect to a remote VPS / Tailscale URL.",
        };
      }

      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        await sleep(400);
        localCfg = readLocalRemoteConfig();
        localUrl = `http://127.0.0.1:${localCfg.port}`;
        probe = await probeServerHealth(localUrl, localCfg.token, 1200);
        if (probe.reachable && probe.ok) break;
        if (!localChild) break;
      }
    }

    if (!probe.reachable) {
      const detail = localStderrTail.length ? ` (${localStderrTail[localStderrTail.length - 1]})` : "";
      return {
        ok: false,
        error: `Local Aeolus gateway did not respond at ${localUrl}${detail}.`,
      };
    }

    const validated = validateServerUrl(localUrl);
    if (!validated.ok) return validated;
    const auth = await authenticateAndLoad(validated.baseUrl, validated.origin, localCfg.token);
    if (!auth.ok) return auth;
    return { ok: true, serverUrl: validated.baseUrl };
  })().finally(() => {
    localStartupPromise = null;
  });
  return localStartupPromise;
}

function stopLocalGateway() {
  if (!localChild) return;
  const child = localChild;
  localChild = null;
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore if already exited.
  }
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createTrayIcon() {
  try {
    const size = 16;
    const raw = Buffer.alloc((size * 4 + 1) * size);
    const cx = (size - 1) / 2;
    const cy = (size - 1) / 2;
    for (let y = 0; y < size; y++) {
      const rowOffset = y * (size * 4 + 1);
      raw[rowOffset] = 0; // PNG filter type: None
      for (let x = 0; x < size; x++) {
        const px = rowOffset + 1 + x * 4;
        const dx = Math.abs(x - cx);
        const dy = Math.abs(y - cy);
        const dist = Math.hypot(dx, dy);
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        if (dist <= 7.2) {
          // Field Dark badge (#101A16)
          r = 0x10;
          g = 0x1a;
          b = 0x16;
          a = 255;
        }
        if (dist >= 4.4 && dist <= 6.1) {
          // Relay ring (#45A384)
          r = 0x45;
          g = 0xa3;
          b = 0x84;
          a = 255;
        } else if (dist <= 2.1) {
          // Brass center dot (#E5BE8B)
          r = 0xe5;
          g = 0xbe;
          b = 0x8b;
          a = 255;
        }
        raw[px] = r;
        raw[px + 1] = g;
        raw[px + 2] = b;
        raw[px + 3] = a;
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("IDAT", zlib.deflateSync(raw)),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    return nativeImage.createFromDataURL(`data:image/png;base64,${png.toString("base64")}`);
  } catch {
    return nativeImage.createEmpty();
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    showMainWindow();
  }
}

function setupTray() {
  if (tray) return;
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip("Aeolus");
    const menu = Menu.buildFromTemplate([
      { label: "Show / Hide Aeolus", click: () => toggleMainWindow() },
      { label: "Switch Server / Connect…", click: () => { showMainWindow(); openConnectScreen(); } },
      { type: "separator" },
      {
        label: "Quit Aeolus",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on("click", () => toggleMainWindow());
  } catch {
    tray = null;
  }
}

function registerSummonShortcut() {
  try {
    globalShortcut.unregister(SUMMON_SHORTCUT);
    globalShortcut.register(SUMMON_SHORTCUT, () => toggleMainWindow());
  } catch {
    // Non-fatal if OS rejects shortcut registration.
  }
}

function normalizeUrlWithoutQuery(raw) {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return "";
  }
}

function isConnectSender(event) {
  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
  return normalizeUrlWithoutQuery(senderUrl) === normalizeUrlWithoutQuery(CONNECT_FILE_URL);
}

function isTrustedSender(event) {
  if (isConnectSender(event)) return true;
  if (!activeServerOrigin) return false;
  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
  try {
    return new URL(senderUrl).origin === activeServerOrigin;
  } catch {
    return false;
  }
}

function registerIpcHandlers() {
  ipcMain.handle("aeolus:get-config", async (event) => {
    if (!isConnectSender(event)) {
      return { ok: false, error: "Forbidden sender." };
    }
    const cfg = loadConfig();
    const localCfg = readLocalRemoteConfig();
    const localUrl = `http://127.0.0.1:${localCfg.port}`;
    const localProbe = await probeServerHealth(localUrl, localCfg.token, 1000);
    let safeStorageAvailable = false;
    try {
      safeStorageAvailable = safeStorage.isEncryptionAvailable();
    } catch {
      safeStorageAvailable = false;
    }
    return {
      ok: true,
      version: app.getVersion(),
      serverUrl: cfg.serverUrl,
      hasToken: Boolean(cfg.encryptedToken || memoryToken),
      tokenStorageMode: cfg.tokenStorageMode,
      safeStorageAvailable,
      localUrl,
      localDetected: localProbe.reachable && localProbe.ok,
      lastError,
    };
  });

  ipcMain.handle("aeolus:connect", async (event, payload) => {
    if (!isConnectSender(event)) {
      return { ok: false, error: "Forbidden sender." };
    }
    const rawUrl = payload?.serverUrl;
    const rawToken = typeof payload?.token === "string" ? payload.token.trim() : "";
    const validated = validateServerUrl(rawUrl);
    if (!validated.ok) return validated;

    const cfg = loadConfig();
    const effectiveToken = rawToken || (cfg.serverUrl === validated.baseUrl ? getEffectiveToken(cfg) : "");

    const health = await probeServerHealth(validated.baseUrl, effectiveToken, 5000);
    if (!health.reachable) {
      return { ok: false, error: `Could not reach ${validated.baseUrl}/health. Check the URL and network connection.` };
    }

    const auth = await authenticateAndLoad(validated.baseUrl, validated.origin, effectiveToken);
    if (!auth.ok) return auth;

    let tokenPersisted = true;
    let tokenStorageMode = cfg.tokenStorageMode;
    if (rawToken) {
      const sealed = sealToken(rawToken);
      cfg.encryptedToken = sealed.encryptedToken;
      cfg.tokenStorageMode = sealed.tokenStorageMode;
      tokenPersisted = sealed.tokenPersisted;
      tokenStorageMode = sealed.tokenStorageMode;
    } else if (cfg.serverUrl !== validated.baseUrl) {
      // Never reuse a previous server's token for a different server origin.
      memoryToken = "";
      cfg.encryptedToken = null;
      cfg.tokenStorageMode = "none";
      tokenStorageMode = "none";
    }
    cfg.serverUrl = validated.baseUrl;
    writeConfigAtomic(cfg);

    return {
      ok: true,
      serverUrl: validated.baseUrl,
      tokenPersisted,
      tokenStorageMode,
    };
  });

  ipcMain.handle("aeolus:start-local", async (event) => {
    if (!isConnectSender(event)) {
      return { ok: false, error: "Forbidden sender." };
    }
    return startLocalAeolus();
  });

  ipcMain.handle("aeolus:open-connect", async (event) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: "Forbidden sender." };
    }
    await openConnectScreen(null);
    return { ok: true };
  });

  ipcMain.handle("aeolus:win-minimize", (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
    return { ok: true };
  });

  ipcMain.handle("aeolus:win-maximize", (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    }
    return { ok: true };
  });

  ipcMain.handle("aeolus:win-close", (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return { ok: true };
  });
}

function createMainWindow() {
  const cfg = loadConfig();
  const bounds = sanitizeBounds(cfg.bounds);
  const macOptions =
    process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset",
          vibrancy: "under-window",
          visualEffectState: "active",
          trafficLightPosition: { x: 16, y: 16 },
        }
      : {
          frame: false,
          titleBarStyle: "hidden",
        };

  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    backgroundColor: APP_BG,
    show: false,
    title: "Aeolus",
    ...macOptions,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.on("resize", scheduleBoundsSave);
  mainWindow.on("move", scheduleBoundsSave);
  mainWindow.on("close", (event) => {
    persistWindowBounds();
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (normalizeUrlWithoutQuery(targetUrl) === normalizeUrlWithoutQuery(CONNECT_FILE_URL)) {
      return;
    }
    if (activeServerOrigin) {
      try {
        if (new URL(targetUrl).origin === activeServerOrigin) return;
      } catch {
        // Fall through to deny.
      }
    }
    event.preventDefault();
    if (isSafeExternalUrl(targetUrl)) {
      shell.openExternal(targetUrl).catch(() => {});
    }
  });

  mainWindow.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    if (!activeServerOrigin || !ALLOWED_REMOTE_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }
    try {
      callback(new URL(webContents.getURL()).origin === activeServerOrigin);
    } catch {
      callback(false);
    }
  });

  return mainWindow;
}

async function bootAttachFlow() {
  const cfg = loadConfig();

  // 1. Configured remote or loopback URL takes precedence.
  if (cfg.serverUrl) {
    const validated = validateServerUrl(cfg.serverUrl);
    if (validated.ok) {
      const token = getEffectiveToken(cfg);
      const probe = await probeServerHealth(validated.baseUrl, token, 3000);
      if (probe.reachable) {
        const auth = await authenticateAndLoad(validated.baseUrl, validated.origin, token);
        if (auth.ok) return;
        await openConnectScreen(auth.error);
        return;
      }
      await openConnectScreen(`Saved server ${validated.baseUrl} is unreachable. Reconnect or start local Aeolus.`);
      return;
    }
  }

  // 2. Otherwise probe a running local Aeolus gateway on loopback.
  const localCfg = readLocalRemoteConfig();
  const localUrl = `http://127.0.0.1:${localCfg.port}`;
  const localProbe = await probeServerHealth(localUrl, localCfg.token, 1200);
  if (localProbe.reachable && localProbe.ok) {
    const validated = validateServerUrl(localUrl);
    if (validated.ok) {
      const auth = await authenticateAndLoad(validated.baseUrl, validated.origin, localCfg.token);
      if (auth.ok) return;
      await openConnectScreen(auth.error);
      return;
    }
  }

  // 3. No server running yet — present native Ousia setup screen.
  await openConnectScreen(null);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  showMainWindow();
});

app.on("before-quit", () => {
  isQuitting = true;
  if (boundsSaveTimer) {
    clearTimeout(boundsSaveTimer);
    boundsSaveTimer = null;
  }
  persistWindowBounds();
  stopLocalGateway();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on("activate", () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    bootAttachFlow().catch(() => openConnectScreen("Failed to initialize Aeolus window."));
  } else {
    showMainWindow();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !tray) {
    app.quit();
  }
});

app.whenReady().then(async () => {
  registerIpcHandlers();
  createMainWindow();
  setupTray();
  registerSummonShortcut();
  await bootAttachFlow();
});
