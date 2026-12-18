---
name: docker-compose-ops
description: Inspect, diagnose, validate, and safely operate Docker containers and Compose stacks on Linux and macOS with bounded logs, OOM/health triage, secret hygiene, and volume-safe lifecycle updates. Use for Docker ops.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Docker Compose Ops — Safe Container & Stack Operations

Operational discipline for inspecting, diagnosing, validating, and safely managing **Docker containers and Docker Compose v2 stacks** across Linux and macOS—enforcing read-only-first triage, bounded logs, strict `.env`/secret hygiene, targeted service updates, and explicit confirmation before any volume-destructive or prune operation.

For full inspection templates, exit-code decoders, safe rolling-update sequences, and worked outage scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## 1. Preflight & Stack Identity Verification

Never run `docker compose` commands blindly in an unverified directory. Confirm daemon reachability, Compose v2 syntax, active context, and the exact project/file/env before inspecting or mutating anything:

```bash
docker info --format 'Context={{.Name}} Server={{.ServerVersion}} RootDir={{.DockerRootDir}}'
docker context show
docker compose version
docker compose ls
```

### Stack Identification Decision Tree
1. **Daemon unreachable (`Cannot connect to the Docker daemon`):**
   - Check whether Docker Desktop (macOS) or `docker.service` / rootless Docker (Linux) is stopped, or whether the active user lacks socket permissions. Do not auto-start or change group memberships without reporting the exact error first.
2. **Multiple Compose files or stacks on host:**
   - Run `docker compose ls` to inspect running project names (`NAME`) and their exact `CONFIG FILES` paths.
   - Always pin `-f <compose-file>` and `-p <project>` (or `cd` to the verified stack directory) and check for override files (`compose.override.yaml`, `docker-compose.prod.yml`) plus `--env-file` references so you never mutate staging when aiming for dev (or vice versa).
3. **Legacy `docker-compose` (v1) vs `docker compose` (v2):**
   - Prefer `docker compose` (v2 plugin). If only v1 exists, note version differences before running commands.

## 2. Read-Only First Triage Sequence (Mandatory)

Gather complete, bounded evidence before pulling images, restarting containers, or editing Compose YAML:

### Step 1 — Container & Stack Inventory
```bash
docker compose -f <file> ps -a
docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
```

### Step 2 — Exit Code, OOMKilled, Restart Count & Health Status
Inspect structured runtime state without dumping raw `.Config.Env` secrets:

```bash
docker inspect --format '{{.Name}} status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} started={{.State.StartedAt}}' <container>
```
- `oom=true` or `exit=137`: Kernel OOM killer terminated the container (or hard `SIGKILL` after stop timeout). Check memory limits and host RAM before restarting.
- `health=unhealthy`: Inspect only the last failing healthcheck probe output (`--format '{{json .State.Health}}'`).

### Step 3 — Bounded Container Logs & Resource Snapshot
Never run unbounded `docker logs <container>` on long-lived services—multi-gigabyte logs flood context immediately.

```bash
docker logs --tail 100 --timestamps <container>
docker compose -f <file> logs --tail 80 --timestamps --no-color <service>
docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.PIDs}}'
```

### Step 4 — Secret & Environment Hygiene (Hard Rule)
- **Never** print raw `.env` files, `docker inspect` `.Config.Env` arrays, or full interpolated `docker compose config` output into chat logs or external alerts—they routinely contain database credentials, signing keys, and third-party API secrets.
- When verifying whether an environment key is defined, inspect **key names only** (e.g., `awk -F= '/^[A-Za-z_][A-Za-z0-9_]*=/{print $1}' .env`) or validate syntax quietly via `docker compose config --quiet`.

## 3. Config Validation & Safe Lifecycle Operations

### Validate Compose YAML Before Applying
Always run quiet schema/interpolation validation before any `up` or `restart`:

```bash
docker compose -f <file> config --quiet
```
Also verify image tags and bind-mount paths (`docker compose config --images` and `--volumes` are safe, non-secret sub-views).

### Scoped Update Decision Tree (Smallest Blast Radius)
1. **Single stateless service code/image update:**
   - Pull only the target service, then recreate only that service without cascading unrelated dependencies:
     ```bash
     docker compose -f <file> pull <service>
     docker compose -f <file> up -d --no-deps <service>
     ```
2. **Container wedged but image & config unchanged:**
   - Capture bounded logs and inspect state first; then run scoped `docker compose -f <file> restart <service>`.
3. **Stateful services (Postgres, Redis, MySQL, ClickHouse, queues):**
   - Verify backup/snapshot freshness and active migration plan before upgrading major image tags. Never assume a major database version upgrade can roll back in place on the same data directory.
4. **Hard Confirmation Gate for Destructive Commands:**
   - **NEVER run** any of the following without explicit user confirmation naming the exact affected volumes, networks, or images:
     - `docker compose down -v` / `--volumes` (permanently wipes named volumes & databases!)
     - `docker volume rm` / `docker volume prune`
     - `docker system prune -a` / `docker image prune -a` (deletes cached images and stopped container data)
     - `docker rm -f` on stateful containers before capturing logs/exit codes.

## 4. Post-Change Health & Readiness Verification

Never stop at `Container ... Started`. Verify real health across four concrete checks:
1. **Container state & healthcheck:** Re-run `docker compose -f <file> ps` and `docker inspect` to confirm `status=running`, `oom=false`, `health=healthy` (or `none` if no healthcheck is defined), and expected image digest (`{{.Image}}`).
2. **Stability window:** Wait 5–10 seconds and re-check `RestartCount` to catch fast crash loops (`Restarting (1)`).
3. **Fresh bounded logs:** Run `docker logs --tail 50 --since 2m --timestamps <container>` to verify clean startup with zero fatal errors, schema-mismatch warnings, or port-bind failures.
4. **Real endpoint / network check:** Test the service's loopback port or readiness endpoint directly (without weakening firewall or binding private ports to `0.0.0.0`).
5. **Rollback readiness:** Record the previous image digest (`docker inspect --format '{{.Image}}' <container>`) **before** `pull`/`up` so rollback to the prior image is deterministic if verification fails.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Accidental volume wipe | Database lost after running `docker compose down -v` | Ban `-v`/`--volumes` and `volume prune` unless explicitly requested and confirmed with exact volume names. |
| Secret leakage via config/inspect | Raw `.env` credentials dumped into chat or logs | Use `docker compose config --quiet`; inspect `.env` key names only; never print `.Config.Env` verbatim. |
| Unbounded `docker logs` | Context blown by 50,000 log lines | Always pass `--tail 100 --timestamps` (and `--since` when diagnosing recent changes). |
| Wrong project or context | Staging/prod stack touched instead of local dev | Verify `docker context show` and `docker compose ls` before any mutating command. |
| Blind cascade recreation | Updating one app container unexpectedly restarts DB | Target explicit service with `docker compose up -d --no-deps <service>`. |
| Ignored OOM kill | Container keeps dying with exit 137 after restarts | Check `State.OOMKilled` and `docker stats --no-stream`; address memory leak or `mem_limit` instead of loop-restarting. |
| `:latest` tag rollback trap | Cannot revert broken deploy after overwriting `:latest` | Record previous image ID/digest via `docker inspect` before running `docker compose pull`. |
| Stale bind-mount / permissions | App fails with `EACCES` inside container | Compare container UID/GID (`docker inspect --format '{{.Config.User}}'`) against host mount ownership. |

## 6. Verification Checklist & Handoff Format

Before closing any Docker / Compose task, verify:
- [ ] Active `docker context`, project name, and exact Compose file(s) verified.
- [ ] Read-only triage (`ps -a`, `inspect` exit/OOM/health, bounded `logs`, `stats --no-stream`) captured before mutations.
- [ ] `docker compose config --quiet` passed with zero raw `.env` or secret dumps.
- [ ] Previous image ID recorded before image updates; zero destructive volume/prune commands run without explicit approval.
- [ ] Post-change `ps`, health status, stable `RestartCount`, fresh bounded logs, and readiness probe confirmed.

Report completion concisely with: **Context & Compose Project**, **Root Diagnosis (exit/OOM/health evidence)**, **Exact Scoped Actions Taken**, **Post-Change Verification**, and **Rollback Image/Config Pointer**.

See [Extended Playbook & Checklists](./references/playbook.md) for exit-code tables, inspection one-liners, disk/log-rotation diagnostics, and worked container scenarios.
