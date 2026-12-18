# Docker Compose Ops — Extended Playbook & Checklists

Companion reference for [`SKILL.md`](../SKILL.md). Contains safe inspection one-liners, container exit-code decoders, secret-free `.env` auditing, scoped update/rollback recipes, disk diagnostics, and worked scenarios.

## 1. Read-Only Diagnostic Command Matrix

| Goal | Bounded Read-Only Command | Why It Is Safe |
|---|---|---|
| Active context & daemon info | `docker context show && docker info --format '{{.ServerVersion}} ({{.OSType}}/{{.Architecture}})'` | Confirms target host (local vs remote SSH context) before running anything. |
| Discover all Compose stacks | `docker compose ls --all` | Shows exact project names and config file paths on host. |
| Stack status overview | `docker compose -f <file> ps -a` | Surfaces exited/unhealthy containers hidden by plain `docker ps`. |
| Health, OOM, exit code, restarts | `docker inspect --format '{{.Name}} state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' <container>` | Captures critical failure signals without printing `.Config.Env` secrets. |
| Last healthcheck probe log | `docker inspect --format '{{if .State.Health}}{{range .State.Health.Log}}exit={{.ExitCode}} out={{.Output}}{{end}}{{else}}no healthcheck{{end}}' <container> \| tail -n 20` | Shows exact reason a container turned `unhealthy`. |
| Bounded container logs | `docker logs --tail 100 --timestamps --since 30m <container>` | Prevents multi-megabyte log floods. |
| Point-in-time CPU/RAM snapshot | `docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.PIDs}}'` | Avoids streaming TTY lockup; reveals memory pressure fast. |
| Disk & build-cache usage | `docker system df` | Read-only breakdown of images, containers, volumes, and build cache before discussing cleanup. |
| Validate Compose YAML quietly | `docker compose -f <file> config --quiet` | Validates syntax and variable syntax without echoing interpolated secret values. |
| Inspect defined `.env` keys only | `awk -F= '/^[A-Za-z_][A-Za-z0-9_]*=/{print $1}' .env \| sort` | Verifies missing env var names without exposing secret values. |

## 2. Container Exit Code & Failure Decoder

| Exit Code / Signal | Technical Meaning | Common Cause & Next Diagnostic Step |
|---|---|---|
| `0` | Clean normal exit | One-shot init/migration container finished, or daemonized process backgrounded itself instead of running in foreground. |
| `1` | Generic application error | Uncaught exception, invalid config, missing env var, or DB connection refused. Check `docker logs --tail 100 --timestamps <c>`. |
| `125` | `docker run` / daemon failed | Invalid flag, port already bound on host (`ss -tlnp`), or missing image. |
| `126` | Command cannot be invoked | Entrypoint script lacks `+x` permission or wrong CPU architecture (`exec format error`). |
| `127` | Command not found | Typo in `command:` / `entrypoint:` or missing binary in minimal Alpine/distroless image. |
| `137` (`128+9`) | `SIGKILL` (OOM or timeout) | Check `State.OOMKilled`. If `true`, inspect `docker stats --no-stream` and `mem_limit`; if `false`, process ignored `SIGTERM` during `stop_grace_period`. |
| `139` (`128+11`) | `SIGSEGV` segmentation fault | Native binary crash, bad shared library, or corrupted cache/mmap file. |
| `143` (`128+15`) | Graceful `SIGTERM` | Normal stop/restart signal; unexpected if triggered by external host shutdown or orchestrator. |

## 3. Safe Targeted Update & Rollback Playbook

Follow this exact order whenever updating a single service in an active Compose stack:

### Step 1 — Pre-Update Snapshot (Record Rollback Pointer)
```bash
docker compose -f <file> config --quiet
PREV_IMAGE=$(docker inspect --format '{{.Image}}' <container>)
echo "Rollback image ID: ${PREV_IMAGE}"
```

### Step 2 — Pull & Recreate Only the Target Service
```bash
docker compose -f <file> pull <service>
docker compose -f <file> up -d --no-deps <service>
```
*(Avoid `--force-recreate` across the whole stack unless explicitly required; `--no-deps` guarantees dependent databases/caches are not restarted needlessly.)*

### Step 3 — Verify Health, Stability & Fresh Logs
```bash
sleep 5
docker compose -f <file> ps <service>
docker inspect --format '{{.Name}} status={{.State.Status}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} image={{.Image}}' <container>
docker logs --tail 60 --since 2m --timestamps <container>
```

### Step 4 — Deterministic Rollback If Verification Fails
If the new container crashes, turns `unhealthy`, or fails functional readiness:
1. Pin the service image in Compose (or re-tag the recorded `${PREV_IMAGE}` locally only if needed) back to the prior known-good tag/digest.
2. Run `docker compose -f <file> config --quiet`.
3. Recreate only that service: `docker compose -f <file> up -d --no-deps <service>`.
4. Re-verify `ps`, healthcheck, and bounded logs before declaring rollback complete.

## 4. Volume, Network & Disk Hygiene Guardrails

| Operation | Risk Level | Mandatory Guardrail |
|---|---|---|
| `docker compose down` (without `-v`) | Medium | Stops and removes containers + default network; preserves named volumes. Still requires confirmation on live stacks. |
| `docker compose down -v` | **Critical** | **Destroys named volumes** (databases, uploads, state). Never run without explicit user confirmation naming the exact volumes being erased. |
| `docker volume prune` / `docker volume rm` | **Critical** | Irreversible data loss. List exact unattached volumes (`docker volume ls -f dangling=true`) and confirm each name first. |
| `docker system prune -a` | **High** | Removes all unused images and build caches, breaking offline rollback and slowing rebuilds. Inspect `docker system df` first and prefer targeted cleanup (e.g., `docker builder prune --filter until=168h`) with approval. |
| Host disk full from container JSON logs | Medium | Check log file sizes read-only before clearing; recommend configuring `logging: { driver: json-file, options: { max-size: "20m", max-file: "3" } }` in Compose YAML so logs rotate automatically. |

## 5. Worked Operational Scenarios

### Scenario 1: Container Restart-Looping Every 10 Seconds
- **Triage:**
  1. `docker compose ps -a` shows `worker` in `Restarting (137)`.
  2. `docker inspect` reports `exit=137 oom=true restarts=14`.
  3. `docker logs --tail 60 --timestamps worker` shows bulk batch job loading full dataset into RAM before dying silently.
- **Root Cause:** Container hit its Compose memory cap (`mem_limit: 512m`) during batch processing.
- **Action:** Present OOM evidence and options (stream/chunk the batch job or raise memory limit with host RAM headroom verified via `free -m`). Wait for approval before editing Compose YAML, validating with `docker compose config --quiet`, and applying `docker compose up -d --no-deps worker`.

### Scenario 2: Updating Web App Without Touching Postgres
- **User asks:** "Pull the new `web` image and update it without restarting the database."
- **Procedure:**
  1. Confirm stack path via `docker compose ls` and validate YAML via `docker compose config --quiet`.
  2. Record current `web` image ID via `docker inspect --format '{{.Image}}' <web_container>`.
  3. Run `docker compose pull web` followed by `docker compose up -d --no-deps web`.
  4. Verify `postgres` uptime/StartTime did **not** change, while `web` shows new image ID, `status=running`, `health=healthy`, `restarts=0`, and clean fresh logs.

### Scenario 3: Diagnosing Missing Env Var Without Leaking `.env`
- **Triage:** `docker logs --tail 50 api` reports `Missing required configuration key: STRIPE_WEBHOOK_SIGNING`.
- **Safe Check:** Run `awk -F= '/^[A-Za-z_][A-Za-z0-9_]*=/{print $1}' .env | grep -i stripe || echo "NOT_FOUND"` (prints key names only, never values) and confirm whether the service block in `compose.yaml` passes that variable via `env_file:` or `environment:`.

## 6. Verification Checklist

- [ ] Verified `docker context show`, `docker compose ls`, and exact Compose file(s) before acting.
- [ ] Captured read-only `ps -a`, `inspect` (exit/OOM/health/restarts), bounded `logs --tail`, and `stats --no-stream`.
- [ ] Zero raw `.env` values or `.Config.Env` blocks printed to logs or chat.
- [ ] Validated Compose YAML with `docker compose config --quiet`.
- [ ] Recorded previous image ID before pulling/updating; targeted explicit service with `--no-deps`.
- [ ] Zero volume-destructive (`down -v`, `volume rm/prune`) or broad prune commands executed without explicit approval.
- [ ] Verified post-change health, stability window, fresh logs, and real endpoint readiness.
