# Systemd Service — Extended Playbook & Checklists

Companion reference for [`SKILL.md`](../SKILL.md). Provides full diagnostic command tables, exit-code interpretation, safe drop-in override workflows, stale-binary detection recipes, and worked Linux triage scenarios.

## 1. Read-Only Triage Command Matrix

| Goal | User Service (`--user`) | System Service |
|---|---|---|
| Quick status & recent log lines | `systemctl --user status <unit> --no-pager -l` | `systemctl status <unit> --no-pager -l` |
| Machine-readable health fields | `systemctl --user show <unit> -p ActiveState -p SubState -p MainPID -p ExecMainStatus -p NRestarts -p ActiveEnterTimestamp` | `systemctl show <unit> -p ActiveState -p SubState -p MainPID -p ExecMainStatus -p NRestarts -p ActiveEnterTimestamp` |
| Effective merged unit + drop-ins | `systemctl --user cat <unit> --no-pager` | `systemctl cat <unit> --no-pager` |
| Bounded recent logs | `journalctl --user -u <unit> -n 80 --no-pager --since "2 hours ago"` | `journalctl -u <unit> -n 80 --no-pager --since "2 hours ago"` |
| Error-only log slice | `journalctl --user -u <unit> -p err..emerg -n 50 --no-pager` | `journalctl -u <unit> -p err..emerg -n 50 --no-pager` |
| Failed units overview | `systemctl --user list-units --state=failed --no-pager` | `systemctl list-units --state=failed --no-pager` |
| Timers schedule check | `systemctl --user list-timers --all --no-pager` | `systemctl list-timers --all --no-pager` |
| Verify unit syntax | `systemd-analyze --user verify <unit-path>` | `systemd-analyze verify <unit-path>` |

## 2. Checking Self-Ownership & Stale Executables

### A. Self-Termination Check (Always Run Before Restarting Daemons)
Verify whether the current shell or agent is executing inside the cgroup of the unit you are considering restarting:

```bash
cat /proc/self/cgroup
aeolus daemon status 2>/dev/null || true
```
- If `/proc/self/cgroup` shows `aeolus-remote.service` (or whichever unit you plan to restart), **do not invoke `systemctl [--user] restart` on that unit directly**.
- Instead, report the diagnosis and ask the operator to run `/restart` (for Telegram Aeolus sessions) or run the restart from an independent terminal/SSH session.

### B. Running Binary Inode vs Disk Binary Check
Detect when an upgrade replaced a binary on disk while `systemd` is still running the old unlinked inode:

```bash
UNIT="myapp.service"
PID=$(systemctl --user show -p MainPID --value "$UNIT")
STARTED=$(systemctl --user show -p ActiveEnterTimestamp --value "$UNIT")
EXE_LINK=$(readlink "/proc/${PID}/exe" 2>/dev/null || echo "unreadable")
echo "PID=${PID} STARTED=${STARTED} EXE=${EXE_LINK}"
```
- **`EXE=/usr/local/bin/myapp (deleted)`** -> Process is running an unlinked older executable. A planned restart is required for the new binary to take effect.
- **Permission note:** On system services owned by another user, `readlink /proc/<pid>/exe` requires matching UID or `sudo`; if unreadable, compare `ActiveEnterTimestamp` against `stat -c '%y' <binary>` as a read-only proxy.

## 3. Common `systemd` Failure & Exit Code Decoder

| `ExecMainStatus` / `Result` | Meaning | Typical Root Cause & Next Check |
|---|---|---|
| `203/EXEC` | `execve()` failed to start `ExecStart` | Missing binary, wrong path, non-executable permissions, bad shebang, or `noexec` mount. Check `ls -l <binary>` and `head -n 1 <script>`. |
| `200/CHDIR` | Failed to change to `WorkingDirectory=` | Directory does not exist or service user lacks execute/traverse bit. |
| `217/USER` | Failed to resolve `User=` | Configured system user does not exist on host. |
| `137` / `SIGKILL` (`oom-kill`) | Killed forcefully by kernel OOM killer or `TimeoutStopSec` | Check `journalctl -k -n 40 --no-pager \| grep -i oom` and `systemctl show <unit> -p MemoryCurrent -p MemoryMax`. |
| `143` / `SIGTERM` | Terminated cleanly by stop signal | Expected during stop/restart; unexpected if triggered by external watchdog or user session teardown (`Linger=no`). |
| `status=1/FAILURE` (looping) | App exited non-zero on startup | Check bounded `journalctl -u <unit> -n 80 --no-pager` for missing config, port already in use (`EADDRINUSE`), or bad permissions. |
| `start-limit-hit` | Restart burst exceeded `StartLimitBurst` | Fix underlying crash first; only then clear with `systemctl [--user] reset-failed <unit>` and start. |

## 4. Safe Drop-In Override & Rollback Workflow

When adjusting environment, restart policy, or resource caps without touching vendor unit files:

### Step 1 — Inspect Current Effective Unit & Backup Existing Drop-In
```bash
systemctl --user cat <unit> --no-pager
DROPIN_DIR="$HOME/.config/systemd/user/<unit>.d"
mkdir -p "$DROPIN_DIR"
[ -f "$DROPIN_DIR/override.conf" ] && cp -a "$DROPIN_DIR/override.conf" "$DROPIN_DIR/override.conf.bak.$(date +%Y%m%d%H%M%S)"
```

### Step 2 — Write Minimal Drop-In Override
Example adding safe restart backoff and memory ceiling (note: to override `ExecStart=`, first reset it with an empty `ExecStart=` line):

```ini
[Service]
Restart=on-failure
RestartSec=5s
MemoryMax=1G
```

### Step 3 — Validate, Reload Manager, Apply & Verify
```bash
systemd-analyze --user verify "$HOME/.config/systemd/user/<unit>"
systemctl --user daemon-reload
systemctl --user restart <unit>
sleep 3
systemctl --user is-active <unit>
systemctl --user show <unit> -p MainPID -p ActiveState -p SubState -p NRestarts
journalctl --user -u <unit> -n 40 --no-pager --since "1 minute ago"
```

### Step 4 — Instant Rollback Procedure
If the service fails verification or enters a restart loop:
```bash
mv "$DROPIN_DIR/override.conf.bak.<timestamp>" "$DROPIN_DIR/override.conf"
# Or remove newly created override.conf if none existed prior
systemctl --user daemon-reload
systemctl --user restart <unit>
systemctl --user status <unit> --no-pager -l
```

## 5. Worked Operational Scenarios

### Scenario 1: "I Deployed the New Build, Why Is the Old Bug Still Live?"
- **Triage:**
  1. `systemctl --user show api.service -p MainPID -p ActiveEnterTimestamp` -> `MainPID=4182`, started 3 days ago.
  2. `readlink /proc/4182/exe` -> `/home/ubuntu/.local/bin/api (deleted)`.
  3. `stat -c '%y' /home/ubuntu/.local/bin/api` -> modified 4 minutes ago.
- **Root Cause:** Build replaced the binary on disk, but `api.service` was never restarted and still runs the unlinked inode.
- **Fix & Verify:** Confirm not self-owned -> run authorized `systemctl --user restart api.service` -> verify new `MainPID`, clean `readlink /proc/<new_pid>/exe` (no `(deleted)`), `is-active` = `active`, and loopback `/health` returns `200`.

### Scenario 2: User Daemon Dies Every Time SSH Disconnects
- **Triage:**
  1. `journalctl --user -u worker.service -n 50 --no-pager` shows `SIGTERM` aligning with SSH session close.
  2. `loginctl show-user "$USER" -p Linger` returns `Linger=no`.
- **Root Cause:** Without `systemd-logind` lingering, the user manager shuts down when the last interactive login session exits.
- **Fix & Verify:** With operator approval, run `loginctl enable-linger "$USER"`, confirm `Linger=yes`, start unit, and verify persistence.

### Scenario 3: Aeolus Telegram Gateway Needs a Restart After Config Change
- **Triage:** `cat /proc/self/cgroup` confirms the active agent runs inside `aeolus-remote.service`.
- **Action:** Do **not** execute `systemctl --user restart aeolus-remote.service`. Validate config/unit syntax read-only (`systemd-analyze --user verify`), confirm `daemon-reload` if only unit metadata changed (safe, non-terminating), and instruct the user: *"Unit metadata is validated and reloaded. Send `/restart` in Telegram (or run `systemctl --user restart aeolus-remote.service` from an external SSH shell) so the gateway restarts cleanly without dropping this reply."*

## 6. Verification Checklist

- [ ] Confirmed `--user` vs system scope and checked `/proc/self/cgroup` to avoid self-termination.
- [ ] Captured `status`, `show`, `cat`, `readlink /proc/<pid>/exe`, and bounded `journalctl` before mutating.
- [ ] Ran `systemd-analyze verify` before applying edited unit/drop-in files.
- [ ] Used `daemon-reload` after unit file edits; chose `reload` vs `restart` intentionally.
- [ ] Verified post-change `is-active`, fresh `MainPID`, non-deleted exe link, stable `NRestarts`, and real workload readiness.
