# Aeolus Desktop Shell

Native Electron shell for [Aeolus](https://github.com/ousiaresearch/aeolus-agent) (Ousia Research). It lives in `desktop/` as an isolated package so the core `aeolus` standalone binary stays zero-extra-dependency.

## Quick Start

```bash
cd desktop
npm install
npm start
```

Requires Node.js 22+ to install and package Electron.

## Dual Attach Mode

1. **Local Aeolus (Loopback):** On launch, the shell probes `http://127.0.0.1:8787` (or `webPort` in `~/.gemini/aeolus/remote.json`). If it is already running, Aeolus attaches directly; otherwise the setup screen lets you click **Auto-Start Local Aeolus** to launch `aeolus remote --tunnel none`.
2. **Remote VPS / Tailscale / Named Cloudflare Tunnel:** Paste your `https://` endpoint (for example `https://aeolus.example.com` or `https://node.tailnet.ts.net`) and pairing token (`webToken`). Aeolus authenticates via `POST /api/auth` to mint an `HttpOnly; SameSite=Strict` session cookie without putting the token in URL query logs.

## Security Posture

- **Renderer hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`.
- **Minimal preload bridge:** `preload.cjs` exposes only `window.aeolusDesktop` with explicit IPC helpers and zero Node/`fs`/`shell` primitives.
- **Encrypted token storage:** Pairing tokens are encrypted with Electron `safeStorage` (base64 in `config.json` with `0o600` file permissions). If the OS keyring is unavailable, tokens **fail closed to memory-only** and are never written in plaintext.
- **Strict URL & navigation gates:** Allows `https://` or loopback `http://` (`localhost`, `127.0.0.1`, `[::1]`). Rejects `file://`, `javascript:`, embedded credentials, and remote plaintext `http://`. External `http(s)://` links open in your OS default browser via `shell.openExternal`.
- **Origin-scoped IPC:** Config, connect, and local-launch IPC handlers accept calls only from `desktop/connect.html`; webviews are blocked outright.

## Shortcuts & Tray

| Action | Shortcut / Location |
| --- | --- |
| Summon / Hide window | `CommandOrControl+Shift+A` (`Cmd+Shift+A` on macOS, `Ctrl+Shift+A` on Linux/Windows) |
| Switch server / return to Connect | System tray → **Switch Server / Connect…** |
| Show / hide window | System tray click or menu |
| Quit (stops spawned local gateway) | System tray → **Quit Aeolus** |

## Local Packaging

```bash
npm run build:mac     # dmg (arm64 + x64)
npm run build:linux   # AppImage + deb (x64)
npm run build:win     # nsis (x64)
```

Artifacts are written to `desktop/dist/` as `Aeolus-${version}-${os}-${arch}.${ext}`.
Automated cross-platform builds run in `.github/workflows/desktop.yml` on `v*` / `desktop-v*` tags or manual `workflow_dispatch`.
