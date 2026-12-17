import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { AEOLUS_DIR, saveTuiConfig } from "../store/discovery.js";
import { DEFAULT_TOKEN_GUARD_CONFIG, saveTokenGuardConfig } from "../store/tokenGuardConfig.js";
import { CURRENT_CONFIG_VERSION } from "./configBackup.js";
import { BUILTIN_STARTER_PACKS } from "../store/builtinPacks.js";
import { applySpecialistPackToProfile } from "../store/packs.js";
import { hasExistingIdentityFiles, startConversationalOnboarding } from "../store/onboarding.js";
import {
  addProjectBookmark,
  inspectProjectWorkspace,
  normalizeProjectName,
} from "../store/projects.js";
import { syncRecallSources } from "../store/deepRecall.js";
import { setToolSecret } from "../store/toolVault.js";
import {
  ensureWebBearerToken,
  loadDiscordBotToken,
  loadRemoteConfig,
  loadTelegramBotToken,
  saveDiscordBotToken,
  saveRemoteConfig,
  saveTelegramBotToken,
} from "../remote/remoteConfig.js";
import { verifyDiscordBotToken } from "../remote/discord.js";
import {
  installBundledTokenGuard,
  runSetupPreflight,
  type PreflightReport,
} from "./preflight.js";

export interface InitWizardArgs {
  nonInteractive: boolean;
  checkOnly: boolean;
  packId?: string;
  skipTelegram: boolean;
  skipDiscord: boolean;
  skipKeys: boolean;
  skipProject: boolean;
  telegramToken?: string;
  discordToken?: string;
  allowUser?: string;
  allowDiscordUser?: string;
  importPlugins?: "claude" | "gemini";
}

export interface InitWizardIO {
  ask: (prompt: string) => Promise<string>;
  print: (line: string) => void;
  close?: () => void;
}

export interface TelegramBotIdentity {
  id: number;
  username: string;
  firstName: string;
}

export interface InitWizardResult {
  ok: boolean;
  exitCode: number;
  checkOnly: boolean;
  agyFound: boolean;
  authenticated: boolean;
  pluginInstalled: boolean;
  appliedPackId?: string;
  startedFreshHatch?: boolean;
  telegramConfigured: boolean;
  telegramBotUsername?: string;
  discordConfigured?: boolean;
  discordBotUsername?: string;
  configuredSecretKeys: string[];
  bookmarkedProject?: string;
  recallIndexed: number;
  warnings: string[];
}

export interface RunInitWizardOptions {
  subArgs?: string[];
  dir?: string;
  cwd?: string;
  profile?: string;
  io?: InitWizardIO;
  stdinIsTTY?: boolean;
  fetchFn?: typeof fetch;
  preflightFn?: () => Promise<PreflightReport>;
  installPluginFn?: () => Promise<{ ok: boolean; message: string }>;
  importPluginsFn?: (source: "claude" | "gemini") => Promise<{ ok: boolean; message: string }>;
}

/**
 * Invokes `agy plugin import <claude|gemini>` to pull existing Claude Code or
 * Gemini CLI plugins cleanly into Antigravity.
 */
export async function importExternalAgyPlugins(
  source: "claude" | "gemini",
  execFn?: (args: string[]) => { ok: boolean; stdout: string; stderr: string },
): Promise<{ ok: boolean; message: string }> {
  const res = execFn
    ? execFn(["plugin", "import", source])
    : (() => {
        const p = spawnSync("agy", ["plugin", "import", source], {
          encoding: "utf8",
          timeout: 30_000,
        });
        return {
          ok: p.status === 0 && !p.error,
          stdout: p.stdout ?? "",
          stderr: p.stderr ?? (p.error ? String(p.error) : ""),
        };
      })();
  const detail = (res.stdout || res.stderr).trim().split("\n")[0] || (res.ok ? `Imported ${source} plugins` : `Import failed`);
  return { ok: res.ok, message: detail.slice(0, 180) };
}

export function parseInitWizardArgs(subArgs: string[]): InitWizardArgs {
  let nonInteractive = false;
  let checkOnly = false;
  let packId: string | undefined;
  let skipTelegram = false;
  let skipDiscord = false;
  let skipKeys = false;
  let skipProject = false;
  let telegramToken: string | undefined;
  let discordToken: string | undefined;
  let allowUser: string | undefined;
  let allowDiscordUser: string | undefined;
  let importPlugins: "claude" | "gemini" | undefined;

  for (let i = 0; i < subArgs.length; i++) {
    const a = subArgs[i]!;
    if (a === "--yes" || a === "-y" || a === "--non-interactive" || a === "--ci") {
      nonInteractive = true;
    } else if (a === "--check" || a === "--dry-run") {
      checkOnly = true;
    } else if (a === "--skip-telegram") {
      skipTelegram = true;
    } else if (a === "--skip-discord") {
      skipDiscord = true;
    } else if (a === "--skip-keys") {
      skipKeys = true;
    } else if (a === "--skip-project") {
      skipProject = true;
    } else if (a === "--pack" && subArgs[i + 1]) {
      packId = subArgs[++i]!.trim().toLowerCase();
    } else if (a.startsWith("--pack=")) {
      packId = a.slice("--pack=".length).trim().toLowerCase();
    } else if (a === "--telegram-token" && subArgs[i + 1]) {
      telegramToken = subArgs[++i]!.trim();
    } else if (a.startsWith("--telegram-token=")) {
      telegramToken = a.slice("--telegram-token=".length).trim();
    } else if (a === "--discord-token" && subArgs[i + 1]) {
      discordToken = subArgs[++i]!.trim();
    } else if (a.startsWith("--discord-token=")) {
      discordToken = a.slice("--discord-token=".length).trim();
    } else if (a === "--allow-user" && subArgs[i + 1]) {
      allowUser = subArgs[++i]!.trim();
    } else if (a.startsWith("--allow-user=")) {
      allowUser = a.slice("--allow-user=".length).trim();
    } else if (a === "--allow-discord-user" && subArgs[i + 1]) {
      allowDiscordUser = subArgs[++i]!.trim();
    } else if (a.startsWith("--allow-discord-user=")) {
      allowDiscordUser = a.slice("--allow-discord-user=".length).trim();
    } else if (a === "--import-plugins" && subArgs[i + 1]) {
      const v = subArgs[++i]!.trim().toLowerCase();
      if (v === "claude" || v === "gemini") importPlugins = v;
    } else if (a.startsWith("--import-plugins=")) {
      const v = a.slice("--import-plugins=".length).trim().toLowerCase();
      if (v === "claude" || v === "gemini") importPlugins = v;
    }
  }

  return {
    nonInteractive,
    checkOnly,
    packId,
    skipTelegram,
    skipDiscord,
    skipKeys,
    skipProject,
    telegramToken,
    discordToken,
    allowUser,
    allowDiscordUser,
    importPlugins,
  };
}

export async function verifyTelegramBotToken(
  rawToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; bot: TelegramBotIdentity } | { ok: false; error: string }> {
  const token = rawToken.trim();
  if (!/^\d{5,16}:[A-Za-z0-9_-]{20,}$/.test(token)) {
    return { ok: false, error: "Invalid Telegram token format (expected 123456789:ABCdef...)." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/getMe`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `Telegram rejected token (HTTP ${res.status}).` };
    }
    const json = (await res.json()) as {
      ok?: boolean;
      result?: { id?: number; username?: string; first_name?: string };
      description?: string;
    };
    if (!json.ok || !json.result?.id) {
      return { ok: false, error: json.description || "Telegram getMe returned not-ok." };
    }
    return {
      ok: true,
      bot: {
        id: json.result.id,
        username: json.result.username || "bot",
        firstName: json.result.first_name || "Aeolus Bot",
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Could not reach Telegram API (${err instanceof Error ? err.message : String(err)}).`,
    };
  } finally {
    clearTimeout(timer);
  }
}

function createTerminalIO(): InitWizardIO {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return {
    ask: async (prompt: string) => {
      try {
        return await rl.question(prompt);
      } catch {
        return "";
      }
    },
    print: (line: string) => {
      console.log(line);
    },
    close: () => {
      rl.close();
    },
  };
}

function isYes(answer: string, defaultYes: boolean): boolean {
  const clean = answer.trim().toLowerCase();
  if (!clean) return defaultYes;
  return clean === "y" || clean === "yes" || clean === "1" || clean === "true";
}

export async function runInitWizard(opts: RunInitWizardOptions = {}): Promise<InitWizardResult> {
  const args = parseInitWizardArgs(opts.subArgs ?? []);
  const dir = opts.dir ?? AEOLUS_DIR;
  const cwd = resolve(opts.cwd ?? process.cwd());
  const stdinIsTTY = opts.stdinIsTTY ?? Boolean(process.stdin.isTTY);
  const interactive = !args.nonInteractive && !args.checkOnly && (Boolean(opts.io) || stdinIsTTY);
  const io = opts.io ?? (interactive ? createTerminalIO() : { ask: async () => "", print: (l) => console.log(l) });
  const fetchFn = opts.fetchFn ?? fetch;

  const warnings: string[] = [];
  const configuredSecretKeys: string[] = [];
  let appliedPackId: string | undefined;
  let startedFreshHatch = false;
  let telegramBotUsername: string | undefined;
  let bookmarkedProject: string | undefined;

  const tokenPath = join(dir, "telegram.token");
  const discordTokenPath = join(dir, "discord.token");
  const remoteConfigPath = join(dir, "remote.json");
  let discordConfigured = Boolean(loadDiscordBotToken(discordTokenPath));
  let discordBotUsername: string | undefined;

  try {
    io.print("");
    io.print("Aeolus — Guided Setup");
    io.print("Built by Ousia Research · ousiaresearch.xyz");
    io.print("────────────────────────────────────────────────────────────");
    if (opts.profile && opts.profile !== "default") {
      io.print(`  Profile: ${opts.profile} (${dir})`);
    }

    // ── Step 1 / 5: Preflight & First-Party agy Check ────────────────────────
    io.print("\n[1/5] Checking first-party Antigravity (agy) runtime…");
    const report = opts.preflightFn ? await opts.preflightFn() : await runSetupPreflight({ cwd });

    if (report.agyBinary.found) {
      io.print(`  ✓ agy binary      ${report.agyBinary.version ?? "found"} (${report.agyBinary.path ?? "PATH"})`);
    } else {
      io.print("  ✖ agy binary      not found on PATH");
      io.print("    → Install Antigravity CLI (https://antigravity.google), then re-run `aeolus init`.");
      warnings.push("agy binary not found on PATH");
    }

    if (!report.agyBinary.found) {
      io.print("  ○ First-party auth skipped until `agy` is installed.");
    } else if (report.authenticated) {
      io.print("  ✓ First-party auth active (100% agy quota — zero LLM API keys needed)");
    } else {
      io.print(`  ⚠ First-party auth not verified (${report.quota.error ?? "not signed in"})`);
      io.print("    → Run `agy login` to sign in, then verify with `aeolus doctor`.");
      warnings.push("First-party agy auth not yet verified (run `agy login`)");
    }

    let pluginInstalled = Boolean(report.plugin.installed && report.plugin.enabled);
    if (pluginInstalled) {
      io.print(`  ✓ aeolus-guard    installed${report.plugin.version ? ` v${report.plugin.version}` : ""}`);
    } else if (report.agyBinary.found && !args.checkOnly) {
      const doInstall = interactive
        ? isYes(await io.ask("  Install bundled aeolus-guard plugin (token & cache protection)? [Y/n]: "), true)
        : true;
      if (doInstall) {
        const inst = opts.installPluginFn
          ? await opts.installPluginFn()
          : await installBundledTokenGuard();
        if (inst.ok) {
          pluginInstalled = true;
          io.print(`  ✓ aeolus-guard    ${inst.message}`);
        } else {
          io.print(`  ⚠ aeolus-guard    ${inst.message}`);
          warnings.push(`aeolus-guard install skipped: ${inst.message}`);
        }
      }
    } else {
      io.print("  ⚠ aeolus-guard    not installed (run `aeolus plugin install`)");
    }

    if (args.importPlugins && !args.checkOnly) {
      const imp = opts.importPluginsFn
        ? await opts.importPluginsFn(args.importPlugins)
        : await importExternalAgyPlugins(args.importPlugins);
      io.print(imp.ok ? `  ✓ plugin import   ${imp.message}` : `  ⚠ plugin import   ${imp.message}`);
      if (!imp.ok) warnings.push(`plugin import (${args.importPlugins}): ${imp.message}`);
    }

    if (args.checkOnly) {
      const ok = report.agyBinary.found && report.authenticated;
      io.print("────────────────────────────────────────────────────────────");
      io.print(ok ? "✓ Readiness check passed. Run `aeolus init` to configure." : "⚠ Readiness check found items to fix above.");
      return {
        ok,
        exitCode: ok ? 0 : 1,
        checkOnly: true,
        agyFound: report.agyBinary.found,
        authenticated: report.authenticated,
        pluginInstalled,
        telegramConfigured: Boolean(loadTelegramBotToken(tokenPath)),
        configuredSecretKeys,
        recallIndexed: 0,
        warnings,
      };
    }

    // ── Step 2 / 5: Persona / Starter Pack ───────────────────────────────────
    io.print("\n[2/5] Choose your persona or Starter Pack");
    const hasIdentity = hasExistingIdentityFiles(dir);
    let chosenPackKey = args.packId;

    if (!chosenPackKey) {
      if (interactive) {
        if (hasIdentity) {
          io.print("  k) Keep existing identity files (default)");
        }
        io.print("  0) Fresh First-Breath conversational hatch (build your own companion/dev persona)");
        BUILTIN_STARTER_PACKS.forEach((p, idx) => {
          io.print(`  ${idx + 1}) ${p.icon} ${p.name} [${p.id}] — ${p.tagline}`);
        });
        const defHint = hasIdentity ? "k" : "0";
        const ans = (await io.ask(`  Pick [0-${BUILTIN_STARTER_PACKS.length}${hasIdentity ? "/k" : ""}] (default ${defHint}): `))
          .trim()
          .toLowerCase();
        if (!ans) {
          chosenPackKey = hasIdentity ? "keep" : "fresh";
        } else if (ans === "k" || ans === "keep") {
          chosenPackKey = "keep";
        } else if (ans === "0" || ans === "fresh") {
          chosenPackKey = "fresh";
        } else {
          const num = Number.parseInt(ans, 10);
          if (Number.isFinite(num) && num >= 1 && num <= BUILTIN_STARTER_PACKS.length) {
            chosenPackKey = BUILTIN_STARTER_PACKS[num - 1]!.id;
          } else {
            chosenPackKey = ans;
          }
        }
      } else {
        chosenPackKey = hasIdentity ? "keep" : "fresh";
      }
    }

    if (chosenPackKey === "keep") {
      io.print("  ✓ Keeping existing identity files untouched.");
    } else if (chosenPackKey === "fresh") {
      startConversationalOnboarding(dir, { surface: "cli" });
      startedFreshHatch = true;
      io.print("  ✓ Seeded First-Breath conversational onboarding (launches on your first chat).");
    } else {
      const pack = BUILTIN_STARTER_PACKS.find((p) => p.id === chosenPackKey);
      if (pack) {
        const applied = applySpecialistPackToProfile(pack, {
          profileDir: dir,
          cwd,
          surface: "cli",
        });
        appliedPackId = pack.id;
        io.print(
          `  ✓ Applied Starter Pack ${pack.icon} ${pack.name} (${applied.seeded.skillsInstalled.length} skills, presence & voice defaults).`,
        );
      } else {
        warnings.push(`Unknown Starter Pack "${chosenPackKey}" — skipped.`);
        io.print(`  ⚠ Unknown Starter Pack "${chosenPackKey}" — keeping default profile.`);
      }
    }

    // ── Step 3 / 5: Optional Mobile Telegram Bot (with Live getMe Ping) ──────
    io.print("\n[3/5] Mobile Telegram Control (optional — DM pure YOLO, voice, reminders & missions)");
    let telegramConfigured = Boolean(loadTelegramBotToken(tokenPath));

    if (args.skipTelegram) {
      io.print("  ○ Skipped (--skip-telegram). Configure later with `aeolus daemon install`.");
    } else if (args.telegramToken) {
      const verified = await verifyTelegramBotToken(args.telegramToken, fetchFn);
      if (verified.ok) {
        saveTelegramBotToken(args.telegramToken, tokenPath);
        telegramConfigured = true;
        telegramBotUsername = verified.bot.username;
        const prevCfg = loadRemoteConfig(remoteConfigPath);
        const allowList = args.allowUser
          ? Array.from(new Set([...(prevCfg.telegramAllowedUsers ?? []), args.allowUser]))
          : prevCfg.telegramAllowedUsers ?? [];
        saveRemoteConfig(
          {
            telegramAllowedUsers: allowList,
            ...(allowList.length === 0 ? { telegramUnauthorizedDmBehavior: "pair" } : {}),
          },
          remoteConfigPath,
        );
        ensureWebBearerToken(remoteConfigPath);
        io.print(`  ✓ Verified & saved Telegram bot @${verified.bot.username} (${verified.bot.firstName}).`);
      } else {
        warnings.push(`Telegram verification failed: ${verified.error}`);
        io.print(`  ⚠ ${verified.error}`);
      }
    } else if (telegramConfigured) {
      io.print("  ✓ Telegram bot token already configured in this profile.");
    } else if (interactive) {
      const wantTg = isYes(await io.ask("  Connect a Telegram bot from @BotFather now? [y/N]: "), false);
      if (wantTg) {
        const rawTok = (await io.ask("  Paste @BotFather token (stored 0o600 locally): ")).trim();
        if (rawTok) {
          io.print("  … Pinging Telegram getMe API…");
          const verified = await verifyTelegramBotToken(rawTok, fetchFn);
          if (verified.ok) {
            saveTelegramBotToken(rawTok, tokenPath);
            telegramConfigured = true;
            telegramBotUsername = verified.bot.username;
            const uid = (
              await io.ask("  Your numeric Telegram user ID for DM allowlist (optional, Enter to pair via code): ")
            ).trim();
            const prevCfg = loadRemoteConfig(remoteConfigPath);
            const allowList =
              uid && /^\d+$/.test(uid)
                ? Array.from(new Set([...(prevCfg.telegramAllowedUsers ?? []), uid]))
                : prevCfg.telegramAllowedUsers ?? [];
            saveRemoteConfig(
              {
                telegramAllowedUsers: allowList,
                ...(allowList.length === 0 ? { telegramUnauthorizedDmBehavior: "pair" } : {}),
              },
              remoteConfigPath,
            );
            ensureWebBearerToken(remoteConfigPath);
            io.print(`  ✓ Connected @${verified.bot.username} (${verified.bot.firstName})!`);
          } else {
            warnings.push(`Telegram verification failed: ${verified.error}`);
            io.print(`  ⚠ ${verified.error} (Skipped — run \`aeolus init\` anytime to retry.)`);
          }
        }
      } else {
        io.print("  ○ Skipped — you can wire Telegram anytime via `aeolus init` or `aeolus daemon install`.");
      }
    } else {
      io.print("  ○ Telegram not configured (pass `--telegram-token <tok>` or run interactively).");
    }

    if (!args.skipDiscord && args.discordToken) {
      const dcVerified = await verifyDiscordBotToken(args.discordToken, fetchFn);
      if (dcVerified.ok) {
        saveDiscordBotToken(args.discordToken, discordTokenPath);
        discordConfigured = true;
        discordBotUsername = dcVerified.bot.username;
        const prevCfg = loadRemoteConfig(remoteConfigPath);
        const dcUser = args.allowDiscordUser;
        const allowList = dcUser
          ? Array.from(new Set([...(prevCfg.discordAllowedUsers ?? []), dcUser]))
          : prevCfg.discordAllowedUsers ?? [];
        saveRemoteConfig(
          {
            discordAllowedUsers: allowList,
            ...(allowList.length === 0 ? { discordUnauthorizedDmBehavior: "pair" } : {}),
          },
          remoteConfigPath,
        );
        io.print(`  ✓ Verified & saved Discord bot @${dcVerified.bot.username}.`);
      } else {
        warnings.push(`Discord verification failed: ${dcVerified.error}`);
        io.print(`  ⚠ ${dcVerified.error}`);
      }
    } else if (discordConfigured) {
      io.print("  ✓ Discord bot token already configured in this profile.");
    }

    // ── Step 4 / 5: Optional Tool Vault Keys (Composio / Voice) ──────────────
    io.print("\n[4/5] Optional Tool Vault Keys (stored 0o600 — never required for agy brain)");
    if (args.skipKeys || !interactive) {
      io.print("  ○ Skipped (add anytime via `/tools set composio <key>` or `/tools set elevenlabs <key>`).");
    } else {
      const compKey = (
        await io.ask("  Composio API key for 250+ OAuth apps via /connect (Enter to skip): ")
      ).trim();
      if (compKey) {
        const res = setToolSecret("composio", compKey, { dir });
        if (res.ok) {
          configuredSecretKeys.push(res.key);
          io.print(`  ✓ Saved ${res.key} (${res.masked})`);
        } else {
          warnings.push(res.error);
          io.print(`  ⚠ ${res.error}`);
        }
      }

      const voiceKey = (
        await io.ask("  ElevenLabs or OpenAI key for Voice Presence TTS (Enter to skip): ")
      ).trim();
      if (voiceKey) {
        const alias = voiceKey.startsWith("sk-") ? "openai" : "elevenlabs";
        const res = setToolSecret(alias, voiceKey, { dir });
        if (res.ok) {
          configuredSecretKeys.push(res.key);
          io.print(`  ✓ Saved ${res.key} (${res.masked})`);
        } else {
          warnings.push(res.error);
          io.print(`  ⚠ ${res.error}`);
        }
      }

      if (configuredSecretKeys.length === 0) {
        io.print("  ○ Zero external keys added — 100% first-party agy tools, Deep Recall, Missions & Briefing are ready.");
      }
    }

    // ── Step 5 / 5: Workspace Bookmark & Deep Recall Sync ────────────────────
    io.print("\n[5/5] Workspace & Deep Recall Vault");
    const home = resolve(homedir());
    const canBookmarkCwd = !args.skipProject && cwd !== "/" && cwd !== home;
    if (canBookmarkCwd) {
      const insp = inspectProjectWorkspace(cwd);
      const suggestedName = normalizeProjectName(basename(cwd)) || "workspace";
      const stackLabel = insp.stack.length > 0 ? ` (${insp.stack.join("/")})` : "";
      const doBookmark = interactive
        ? isYes(
            await io.ask(`  Bookmark current directory as /project "${suggestedName}"${stackLabel}? [Y/n]: `),
            true,
          )
        : true;
      if (doBookmark) {
        const bm = addProjectBookmark({ name: suggestedName, path: cwd, dir });
        if (bm.ok) {
          bookmarkedProject = bm.bookmark.name;
          io.print(`  ✓ Bookmarked project "${bm.bookmark.name}" → ${bm.bookmark.path}`);
        }
      }
    } else {
      io.print("  ○ Skipped workspace bookmark (run `/project add <name>` inside any repo).");
    }

    const syncRes = syncRecallSources({ dir, cwd });
    io.print(
      `  ✓ Deep Recall vault ready (${syncRes.totalItems} items / ${syncRes.totalChunks} chunks indexed locally).`,
    );

    // Stamp config.json & default token-guard.json so launching `aeolus` enters the cockpit directly
    try {
      const cfgPath = join(dir, "config.json");
      saveTuiConfig(
        {
          configVersion: CURRENT_CONFIG_VERSION,
          setupCompletedAt: new Date().toISOString(),
        },
        cfgPath,
      );
      const tgCfgPath = join(dir, "token-guard.json");
      if (!existsSync(tgCfgPath)) {
        saveTokenGuardConfig(DEFAULT_TOKEN_GUARD_CONFIG, tgCfgPath);
      }
    } catch {
      // non-fatal config stamp
    }

    // ── Launch Summary ───────────────────────────────────────────────────────
    io.print("\n────────────────────────────────────────────────────────────");
    io.print("Aeolus is ready. First actions to verify:");
    io.print("  1. Verify runtime & hooks:          aeolus doctor");
    io.print("  2. Launch interactive cockpit:      aeolus");
    if (telegramConfigured) {
      io.print(
        `  3. Start background mobile daemon:  aeolus daemon install${telegramBotUsername ? `  (then DM @${telegramBotUsername})` : ""}`,
      );
    } else {
      io.print("  3. Run a zero-token watch probe:    aeolus watch add api https://example.com --threshold 2");
    }
    io.print("  4. Try a local briefing or mission: aeolus briefing  |  /mission start <goal>");
    if (warnings.length > 0) {
      io.print(`\n⚠ Notes (${warnings.length}): ${warnings.join(" · ")}`);
    }
    io.print("Built by Ousia Research · ousiaresearch.xyz\n");

    return {
      ok: report.agyBinary.found,
      exitCode: report.agyBinary.found ? 0 : 1,
      checkOnly: false,
      agyFound: report.agyBinary.found,
      authenticated: report.authenticated,
      pluginInstalled,
      appliedPackId,
      startedFreshHatch,
      telegramConfigured,
      telegramBotUsername,
      discordConfigured,
      discordBotUsername,
      configuredSecretKeys,
      bookmarkedProject,
      recallIndexed: syncRes.indexed,
      warnings,
    };
  } finally {
    io.close?.();
  }
}
