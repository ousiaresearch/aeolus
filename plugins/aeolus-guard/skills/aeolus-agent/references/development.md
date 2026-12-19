# Developing Aeolus

Source anchor: [ousiaresearch/aeolus-agent, 7f91f6f](https://github.com/ousiaresearch/aeolus-agent/tree/7f91f6f8755a7b9ab2d7399644f0e29ba1f4d68c). This describes that tree, not every release. The standalone banner may lag source changes. Compare the requested branch, current remote, local changes and installed artifact separately. Re-check help before changing this guide.

## Find the owning layer

| Question | Start here |
|---|---|
| Which command actually runs? | `src/index.tsx`, `src/setup/cliArgs.ts`, `src/store/slashCommands.ts`, `src/commands/dispatchSlashCommand.ts` |
| Which profile and workspace? | `src/store/profile.ts`, `src/store/appStore.ts`, `src/remote/daemon.ts` |
| Where is the ACP worker? | `src/remote/acpBridge.ts`, `src/remote/runner.ts`; compare the dedicated executor for a mission |
| Was a message routed and delivered? | `src/remote/telegram.ts`, `discord.ts`, `webServer.ts`, `mobileAppHtml.ts` under `src/remote/` |
| What starts autonomous work? | `src/hooks/useAutonomy.ts`, `src/remote/runner.ts`, `src/remote/daemon.ts`; follow the call into `src/store/orchestration.ts`, `watchProbes.ts`, `flows.ts`, `missions.ts` or `proactive.ts` |
| What is the quota decision? | `src/store/quota.ts` parses readings; `quotaAutopilot.ts` evaluates policy. Check each caller, including nested work, then the result of any model pivot. |
| Which memory was loaded or changed? | `src/store/memory.ts`, `dream.ts`, `chemistry.ts`, `proactive.ts`, `ambientGaze.ts`, `dreamSparks.ts`; inspect the stored record and every prompt consumer. |
| How is a tool or skill delivered? | `src/store/mcpToolsServer.ts`, `skillInstaller.ts`, `skillsHygiene.ts`, `plugins/aeolus-guard/`, `scripts/build_binary.ts` and the `resolveBundledPluginDir` helper. |

An interactive turn uses the official ACP interface. Scheduled prompts and mission executors can take different paths. Do not assume an interactive guard or active directory covers all paths. Follow a concrete request from trigger through ownership, execution, effects, persistence and delivery.

## Make one change safely

1. Resolve the checkout with `pwd -P`, `git --no-optional-locks status -sb` and `git rev-parse HEAD`. A convenient project path can point into a running gateway's workspace. Never switch, install dependencies, test or build in that live tree. Work in an independent clone at the selected SHA. Preserve dirty files; do not silently substitute a remote tree for local WIP.
2. Use a fresh private home and temporary directory. Pass an environment allowlist with only the required build tools, ordinary system binaries and isolated paths. Do not inherit provider credentials, live profile variables or messaging tokens. Keep a refusal wrapper named `agy` first on the test PATH. To exercise the real guard validator, allow only the exact `plugin validate --strict` invocation against the resolved test plugin directory and reject everything else. Do not use real prompts or account quota to run tests.
3. Review package scripts and install the pinned lockfile with `bun install --frozen-lockfile`. Add the smallest failing Bun test before modifying logic. Exercise a real handler against a temporary store and a counting fake executor. Check the failure reason, implement the narrow change and re-run it.
4. For commands, share the store handler rather than copying policy. Wire parser, help, registry, dispatch and applicable channel or MCP adapters. Check who consumes follow-up signals such as `needsStep`. Test wrong owner, busy/paused state, failed delivery and duplicate requests, not just a formatted success string. For unsupported surfaces return a clear limitation.
5. Run `bunx tsc --noEmit`, `bun run build:binary`, `dist/aeolus --version`, `agy plugin validate --strict ./plugins/aeolus-guard` and `bun test --timeout 20000` inside that isolated environment. Include the new `dist` directory on PATH **after** the validator wrapper so the validator can resolve the MCP executable. A blanket refusal wrapper is not a successful validation. Record any skipped platform or network tests.
6. For a bundled skill, verify matching directory and frontmatter names, working relative links and the harness's lint and audit. Check `dist/aeolus plugin path` from outside the repo with an empty test home; compare each extracted file to its source. The compiled payload, a locally installed plugin and a running session are three different things. Do not install, restart or publish merely to validate a build.

## Regression fixtures worth keeping

- Quota: omitted fraction, explicit zero, just below and exactly at the floor, tight weekly with ample short-window balance, stale/reset reading, pivot rejection. Separate display rounding from admission.
- Scheduling: race two callers for one logical slot. Count real runner calls, not just final state. A skipped action must not count as completed. Check the identity used after a retry.
- Memory: write memory alone then Chemistry alone, inspect undo selection and both files. Count UTF-8 bytes after serialization and protect explicit user content. Replay failure, recovery and the same failure again.
- Remote work: assert selected owner, workspace, session route and delivery target before and after a reconnect. Use synthetic IDs and no production endpoints.

Keep experimental policy examples separate from executable product tests. For a new capability, update this guide only after a real command or tool exists, document which surfaces support it, and verify the shipped artifact.
