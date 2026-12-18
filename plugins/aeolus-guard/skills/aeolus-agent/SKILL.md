---
name: aeolus-agent
description: Use when operating or developing Aeolus, the agy harness.
version: 1.0.0
author: Ousia Research
license: MIT
metadata:
  hermes:
    tags: [aeolus, antigravity, agy, agent-harness]
    related_skills: [ousia-research, github, systematic-debugging]
---

# Aeolus Agent

## When to Use

Use for Ousia Research's **Aeolus** (`ousiaresearch/aeolus`), the terminal cockpit and remote companion for Google's **Antigravity CLI** (`agy`). Aeolus owns the UI, profiles, workspaces, local memory and orchestration. `agy` owns sign-in, model execution, provider permissions and subscription quota. Do not substitute Hermes commands, a separate model API or another account.

## Start with the right instance

1. Establish the user's task, interface (terminal, Telegram, Discord, web or MCP), intended profile, owner, workspace and whether this is a source checkout or an installed binary. For a code question, inspect the checkout. For a runtime problem, identify the executable and service actually running. A matching version string is not proof of matching code.
2. Check `command -v aeolus`, `command -v agy`, `aeolus --version`, `agy --version` and `aeolus --help` as needed. No executable? Use the checked-out README and `src/index.tsx`; do not launch the TUI merely to inspect it. `aeolus doctor` is a diagnostic on an authorized installation; `--fix`, setup and installation change state. Never print credentials, raw account data or private transcripts.
3. Put global options **before** the command: `aeolus --profile work --cwd /path/to/repo mission list`. Omit `--profile` only after checking the active profile. Default state is `~/.gemini/aeolus`; a named profile has `profiles/<name>` under that root. A working directory is not a profile, and profiles need not have separate quota.
4. Choose the least expensive mechanism that completes the request. Inspect before running. In an Aeolus session, prefer a matching, already exposed `aeolus_*` tool for a single action. Check its schema and scope first. Do not recursively invoke an agent for status, polling or local arithmetic.

## Pick the mechanism

| Need | First check | What it does |
|---|---|---|
| Interactive work | `aeolus --help` | Start the cockpit in the selected workspace; `--resume <id>` uses an Antigravity session ID. |
| One reminder or a brief | `aeolus remind list` or `aeolus briefing` | Use reminders and the local brief before proposing a recurring model prompt. |
| Monitor a condition | `aeolus watch list` | A probe checks a signal. A command probe still executes code; any later inference is separate. |
| React to an event | `aeolus flow list` | Inspect the trigger and actions; a triggered prompt may spend quota. |
| Repeat a prompt | `aeolus schedule list` | Check the runner, clock, destination and cost. `run` and `tick` execute work. |
| Complete a multi-step goal | `aeolus mission list` | Inspect checkpoints with `mission status <id>` before stepping or retrying. |
| Background budget | `aeolus quota status` | Shows Autopilot settings, not a guarantee of provider headroom. |
| Personalization | `aeolus memory audit` | Inspect recorded writes before changing or undoing anything. |
| Remote connection | `aeolus daemon status` | Identify the actual gateway and profile. Check transport, identity and delivery separately. |
| Bundled capabilities | `aeolus plugin path`, `aeolus plugin validate` | Inspect the bundled guard. `aeolus skill list` is a separate installer inventory. |

## Drill down only as needed

- [Operations](references/operations.md) — setup, sessions, channels, automation, quota, memory, skill installation and troubleshooting.
- [Development](references/development.md) — code map, safe test boundary, adding a command, plugin packaging and release checks.

If the host offers `skill_view`, use the skill name `aeolus-agent` and the relative reference path. Otherwise read the linked file beside this guide. For companion artwork use the separate `embody` skill.

## Verify the result

Check the actual target after any change: same profile, workspace, job ID, user and delivery destination. Distinguish **configured**, **admitted**, **ran**, **effect confirmed** and **delivered**. A busy skip, a sent request, or a lost acknowledgment does not prove completion. Reconcile external effects before retrying. Report what changed, what you verified and anything still unknown.

Treat the installed help, current source and observed behavior as authoritative over this guide. Never turn roadmap items into imaginary commands: a timed session reserve and a unified Work view are proposals at the source baseline in the development notes.
