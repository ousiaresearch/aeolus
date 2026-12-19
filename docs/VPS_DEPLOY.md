# Deploying Aeolus on an Ubuntu / Debian VPS (24/7)

Run Aeolus continuously on a Linux VPS so your Telegram Bot Gateway, Mobile Web Companion PWA, `/schedule` cron automations, and `/kanban` work queue stay online with your laptop closed — with **zero open inbound firewall ports**.

*Built by [Ousia Research](https://ousiaresearch.xyz).*

---

## 1. Prerequisites on the VPS

```bash
# 1. Ensure Python 3.9+ and git are present (for aeolus-guard native hooks & shadow-git)
sudo apt-get update && sudo apt-get install -y git python3 tmux curl

# 2. Install Google Antigravity CLI (`agy`) per Google's Linux installer
agy --version

# 3. Install cloudflared (for persistent HTTPS tunnel with zero open ports)
# Use cloudflared-linux-arm64.deb on ARM64 VPSes, or cloudflared-linux-amd64.deb on x86_64:
ARCH="$(dpkg --print-architecture)"
curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
sudo dpkg -i /tmp/cloudflared.deb && rm /tmp/cloudflared.deb
```

*(Note: Bun is **not** required on the VPS when installing the standalone binary in Section 3 — only if you choose to build from source.)*

---

## 2. Authenticate `agy` on a Headless VPS

Aeolus works with **Google AI Pro, Free, Workspace, and AI Ultra** via official first-party `agy` auth (zero third-party API keys).

On a headless VPS, run:
```bash
agy login
# (or: agy acp --login)
```
If `agy` prints a `http://127.0.0.1:<PORT>/...` OAuth callback URL, forward that port from your laptop in a second terminal while completing sign-in in your local browser:
```bash
# On your laptop:
ssh -L <PORT>:127.0.0.1:<PORT> <user>@<vps-host>
```
Verify first-party quota access:
```bash
agy usage --json
```

---

## 3. Install Aeolus (One-Command Zero-Dependency Binary)

Zero Bun or Git checkout required on the VPS — the compiled binary embeds all `.eikon` sprites and the `aeolus-guard` plugin:

```bash
curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus-agent/main/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"

# Verify standalone install + readiness (non-interactive safe over SSH)
aeolus --version
aeolus doctor
```

*(Alternatively, clone & build from source with `bun install && bun run build:binary && cp dist/aeolus ~/.local/bin/aeolus && aeolus plugin install`.)*

---

## 4. Configure Telegram & Persistent Named Cloudflare Tunnel

### A. Telegram Bot Gateway (fail-closed allowlist)
```bash
aeolus gateway --set-token "<BOTFATHER_TOKEN>" --allow-user "<YOUR_NUMERIC_TG_ID>"
```

### B. Named Cloudflare Tunnel (recommended over `trycloudflare.com`)
Create a tunnel in Cloudflare Zero Trust Dashboard (or via `cloudflared tunnel create aeolus`) and route a hostname such as `https://aeolus.yourdomain.com` → `http://127.0.0.1:8787`.

Option 1 — Zero Trust Tunnel Connector Token (simplest on VPS):
```bash
aeolus daemon install \
  --cwd "$HOME" \
  --tunnel cloudflared-named \
  --tunnel-token "<CLOUDFLARE_TUNNEL_TOKEN>" \
  --tunnel-url "https://aeolus.yourdomain.com"
```

Option 2 — Local named tunnel (`~/.cloudflared/cert.pem`):
```bash
aeolus daemon install \
  --cwd "$HOME" \
  --tunnel cloudflared-named \
  --tunnel-name "aeolus" \
  --tunnel-url "https://aeolus.yourdomain.com"
```

*(Alternatively, install Tailscale on the VPS and pass `--tunnel tailscale` for private tailnet-only HTTPS via Tailscale Serve.)*

---

## 5. Keep the `systemd --user` Daemon Running After SSH Logout

`aeolus daemon install` automatically writes `~/.config/systemd/user/aeolus-remote.service`, binds the web PWA strictly to `127.0.0.1:8787`, enables the service, and attempts `loginctl enable-linger`.

If linger wasn't automatically granted, run once:
```bash
sudo loginctl enable-linger "$USER"
```

Useful day-to-day commands:
```bash
aeolus daemon status       # Check PID, Telegram status, HTTPS PWA URL & QR
aeolus daemon logs         # Tail stdout/stderr logs (~/.gemini/aeolus/logs/)
aeolus daemon restart      # Restart after editing ~/.gemini/aeolus/remote.json
systemctl --user status aeolus-remote.service
```

---

## 6. Running a Multi-Agent Fleet on One VPS (`aeolus spawn` / `aeolus fleet`)

You can run multiple isolated specialists side-by-side on the same VPS (for example, an always-on `companion` plus an `ops` watchdog monitoring your services with zero-token `/watch` probes):

```bash
# Spawn an isolated ops watchdog (auto-allocates next free loopback port,
# inherits your Telegram allowlist, arms proactive presence + quiet-hours break-glass)
aeolus spawn sentinel --type ops --bot-token "<SECOND_BOTFATHER_TOKEN>" --start

# Add zero-token HTTP or command watch probes on that profile
aeolus --profile sentinel watch add prod-api https://api.example.com/health --every 5m --urgent

# Monitor or pause the entire fleet from SSH or Telegram (/fleet)
aeolus fleet
aeolus fleet pause sentinel
```

---

## 7. Interactive Cockpit Over SSH + `tmux`

Whenever you want the full OpenTUI workbench on your VPS:
```bash
ssh <user>@<vps-host> -t "tmux new -As aeolus"
aeolus
```
OSC 52 clipboard copying works straight through SSH + `tmux` (enable `set -s set-clipboard on` in `~/.tmux.conf`), and every launch flag (`--sandbox`, `--process-per-session`, `--agent`, `--remote-agent`, etc.) can be toggled live inside the **`Config` tab (`Alt+5` → `[3] CLI/ACP`)**.

---

## 8. Remote Microphone Over SSH (`agy mic-serve`)

Use your laptop or desktop microphone directly inside a remote VPS `agy` / `aeolus` session (with local voice playback too):

```bash
# Print tailored setup commands or verify an active reverse tunnel on the VPS
aeolus remote mic --host <user>@<vps-host>
aeolus remote mic --check

# 1. On your laptop (always keep bound to loopback 127.0.0.1)
agy mic-serve --addr 127.0.0.1:4713

# 2. Forward loopback port 4713 into your VPS over SSH
ssh -N -R 127.0.0.1:4713:127.0.0.1:4713 <user>@<vps-host>

# 3. On the VPS, launch Aeolus pointing at the forwarded mic
ANTIGRAVITY_MIC=127.0.0.1:4713 aeolus
```

