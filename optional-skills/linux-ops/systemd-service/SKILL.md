---
name: systemd-service
description: Diagnose, inspect, validate, and safely manage Linux user (--user) and system systemd units and journald logs with stale-binary inode checks, self-termination guards, and rollback discipline. Use for Linux service ops.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Systemd Service — Safe Linux Unit & Journald Operations

Operational guide for inspecting, diagnosing, validating, and safely managing **Linux `systemd` user (`--user`) and system services, timers, and `journald` logs** with strict read-only-first triage, stale-binary `(deleted)` inode detection, self-termination protection for live Aeolus daemons, and clean post-change verification.

For full diagnostic command matrices, drop-in override patterns, rollback procedures, and worked outage scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## 1. Scope & Self-Termination Preflight

Before running any `systemctl` command, establish **scope** (user vs system bus) and **self-identity** (whether the target unit owns your own running session or Aeolus gateway):

```bash
uname -s
command -v systemctl journalctl systemd-analyze
id -un
```

### User (`--user`) vs System Scope Decision Tree
1. **User-scoped services** (e.g., `aeolus-remote.service`, personal bots, user timers under `~/.config/systemd/user/`):
   - Always pass `--user` to `systemctl`, `journalctl`, and `systemd-analyze`.
   - Confirm user lingering if services must survive logout: `loginctl show-user "$USER" -p Linger`.
2. **System-scoped services** (e.g., `nginx.service`, `postgresql.service`, `/etc/systemd/system/`):
   - Read-only queries (`status`, `show`, `cat`, `is-active`, `list-timers`) usually work without root.
   - Mutating commands (`daemon-reload`, `reload`, `restart`, `enable`) require explicit privilege (`sudo`) and explicit operator approval.

### Critical Self-Termination Guard (Aeolus Daemon / Telegram Gateway)
- Before restarting **any** unit, inspect whether your current process sits inside that unit's cgroup (`cat /proc/self/cgroup` and `aeolus daemon status`).
- **Never run raw `systemctl --user restart aeolus-remote.service` (or restart your own active gateway/SSH daemon) from inside a tool call owned by that unit!** Killing the parent daemon mid-turn severs the active conversation, drops post-restart verification, and can leave orphan child processes or lost responses.
- For Aeolus Telegram remote sessions: remind the user to issue the built-in **`/restart`** command (which performs a clean, acknowledged restart handshake) or schedule an external detached restart only if explicitly requested and safe.

## 2. Read-Only First Triage Sequence (Mandatory)

Never restart a failing unit before capturing its current state, unit definition, running binary identity, and bounded journal tail.

### Step 1 — Unit State, Exit Code & Effective Config
```bash
systemctl --user status <unit> --no-pager -l
systemctl --user show <unit> -p LoadState -p ActiveState -p SubState -p MainPID -p ExecMainStatus -p NRestarts -p FragmentPath -p DropInPaths
systemctl --user cat <unit> --no-pager
```
*(Omit `--user` for system units.)*

### Step 2 — Running Binary Inode vs On-Disk Binary Check
A classic silent bug after rebuilding or upgrading a binary is an old executable still resident in memory while disk shows the new build:

```bash
PID=$(systemctl --user show -p MainPID --value <unit>)
ls -l "/proc/${PID}/exe"
readlink "/proc/${PID}/exe"
```
- If `readlink` ends with **` (deleted)`** or points to a different path/version than the expected on-disk binary (`which <bin>` / `ExecStart`), the running service is executing a **stale unlinked binary** and requires a planned restart to pick up the new executable.
- Compare `ActiveEnterTimestamp` against the binary's `stat -c '%y' <bin_path>` to confirm whether the unit started before or after the latest build.

### Step 3 — Bounded Journald Logs (Never Unbounded)
Always bound `journalctl` by unit, line count, time window, and `--no-pager` so logs never flood context or hang on a pager:

```bash
journalctl --user -u <unit> -n 80 --no-pager --since "2 hours ago"
```
- For crash loops or boot failures, narrow by priority: `-p warning..emerg -n 60 --no-pager`.
- Never dump `Environment=` or `EnvironmentFile=` secret contents into chat logs; inspect key names only when diagnosing missing variables.

### Step 4 — Timers & Sockets (When Scheduled Work Misses)
```bash
systemctl --user list-timers --all --no-pager
systemctl --user list-units --state=failed --no-pager
```

## 3. Safe Unit Edits, Validation & Reload Semantics

### Drop-In Overrides Over Editing Vendor Units
- Never edit vendor unit files under `/usr/lib/systemd/system/` directly—package upgrades silently overwrite them.
- Use drop-in override directories (`/etc/systemd/system/<unit>.d/override.conf` or `~/.config/systemd/user/<unit>.d/override.conf`), and always save a clean backup diff of existing files before editing.

### Mandatory Pre-Apply Validation
Validate unit syntax and dependency graphs **before** reloading or restarting:

```bash
systemd-analyze --user verify ~/.config/systemd/user/<unit>
```
*(Or `systemd-analyze verify /etc/systemd/system/<unit>` for system units.)* Fix any unknown keys, invalid paths, or circular ordering errors reported by `verify` before proceeding.

### `daemon-reload` vs `reload` vs `restart` Decision Matrix

| Operation | What It Actually Does | Drops Connections? | When to Use |
|---|---|---|---|
| `systemctl [--user] daemon-reload` | Re-reads unit/drop-in files on disk into `systemd` manager memory. Does **not** restart or signal running services. | No | Mandatory immediately after editing any `.service`, `.timer`, or drop-in file. |
| `systemctl [--user] reload <unit>` | Sends `ExecReload=` (typically `SIGHUP`) so the daemon re-reads app config in place. | No (graceful) | Unit defines `ExecReload=` and only app config changed (e.g., nginx, caddy). |
| `systemctl [--user] restart <unit>` | Stops and starts the unit cleanly, spawning a fresh `MainPID` from the on-disk binary. | Yes (brief) | Binary changed (`(deleted)` exe), env/unit settings changed, or service is wedged/failed. |
| `systemctl [--user] reload-or-restart <unit>` | Reloads if supported, otherwise restarts. | Depends | When automating config reloads safely across mixed services. |

- Always pause for explicit operator approval before restarting production/system units, editing `ExecStart`/`EnvironmentFile`, or running `disable`/`mask`/`stop` on an active service.

## 4. Post-Change Verification & Clean Rollback

After any authorized `daemon-reload`, `reload`, or `restart`:
1. **Confirm active state & fresh PID:**
   ```bash
   systemctl --user is-active <unit>
   systemctl --user show <unit> -p ActiveState -p SubState -p MainPID -p ActiveEnterTimestamp -p NRestarts
   ```
2. **Re-verify binary inode:** Confirm `readlink /proc/<new_pid>/exe` resolves to the intended path with **no `(deleted)` suffix**.
3. **Wait & check stability:** Wait 3–5 seconds and re-check `NRestarts` plus `journalctl --user -u <unit> -n 40 --no-pager --since "1 minute ago"` to rule out delayed startup crashes or bind-port conflicts.
4. **Verify real workload readiness:** Hit the local loopback health endpoint or check listening socket (`ss -tlnp`) rather than trusting `active (running)` alone.
5. **Rollback path:** If the unit enters `activating (auto-restart)` or `failed`, immediately restore the backed-up unit/drop-in file, run `daemon-reload`, restart the last known-good config, and capture the failing journal lines before trying again.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Self-terminating live daemon | Running `restart` on own gateway kills session mid-turn | Check `/proc/self/cgroup` and `aeolus daemon status`; use `/restart` in Telegram for Aeolus gateway. |
| Stale `(deleted)` binary | Code fix deployed to disk, bug still reproduces live | Check `readlink /proc/<pid>/exe` and compare `ActiveEnterTimestamp` vs binary mtime. |
| Missing `daemon-reload` | `systemctl status` warns unit file changed on disk; edits ignored | Always run `daemon-reload` after unit/drop-in changes before `restart`. |
| Unbounded `journalctl` | Thousands of lines swamp context or block on `less` pager | Always pass `-u <unit> -n 80 --no-pager --since "<window>"`. |
| Blind restart hiding crash cause | Service loops `failed` every 5s after restart | Capture `ExecMainStatus`, `NRestarts`, and bounded journal tail before touching service state. |
| User service dies on SSH logout | `--user` daemon stops when terminal closes | Check `loginctl show-user "$USER" -p Linger` and enable lingering if 24/7 persistence is intended. |
| Broken unit syntax applied live | Service fails to load after edit | Run `systemd-analyze [--user] verify <unit>` before `daemon-reload` and `restart`. |
| Secret exposure via `show`/`cat` | Raw env tokens printed to chat logs | Never dump `EnvironmentFile` contents or `-p Environment` verbatim into reports. |

## 6. Verification Checklist & Handoff Format

Before closing any `systemd` task, verify:
- [ ] Scope (`--user` vs system) and self-termination safety verified (`cat /proc/self/cgroup` / `aeolus daemon status`).
- [ ] Read-only state, exit code, binary inode (`readlink /proc/<pid>/exe`), and bounded logs captured before mutation.
- [ ] Unit/drop-in edits validated with `systemd-analyze verify` and backed up for rollback.
- [ ] Post-change `is-active`, fresh `MainPID`, clean `/proc/<pid>/exe`, stable `NRestarts`, and fresh bounded logs confirmed.

Report completion with: **Unit & Scope**, **Root Finding (with evidence)**, **Exact Actions Taken**, **Post-Change Verification (PID, exe path, active state, health check)**, and **Rollback Reference**.

See [Extended Playbook & Checklists](./references/playbook.md) for drop-in templates, exit-code tables, cgroup self-checks, and worked incident scenarios.
