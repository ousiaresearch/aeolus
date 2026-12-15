import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { scanPromptSecurity } from "./memory.js";
import { listAgentTypes } from "./agentTypes.js";
import { BUILTIN_STARTER_PACKS } from "./builtinPacks.js";
import { AEOLUS_DIR } from "./discovery.js";
import { listFleetProfiles } from "./fleet.js";
import {
  appendRelayAuditRecord,
  defaultFleetRelayExecutor,
  runFleetRelay,
  type FleetRelayExecutor,
} from "./fleetRelay.js";
import { getActiveProfile, resolveProfilePaths } from "./profile.js";
import { redactSecrets } from "./redact.js";

export const MIN_COUNCIL_SEATS = 2;
export const MAX_COUNCIL_SEATS = 4;
export const DEFAULT_COUNCIL_SEATS = 3;
const DEFAULT_COUNCIL_TIMEOUT_MS = 90_000;

export type CouncilSeatKind = "fleet" | "lens";

export interface CouncilSeatSpec {
  id: string;
  kind: CouncilSeatKind;
  label: string;
  icon: string;
  agentType: string;
  roleGuidance: string;
}

export interface CouncilSeatResponse {
  seat: CouncilSeatSpec;
  ok: boolean;
  durationMs: number;
  verdict: string;
  risks: string[];
  move: string;
  rawReply: string;
  error?: string;
}

export interface CouncilSynthesis {
  consensus: string;
  disagreements: string;
  recommendedMove: string;
  synthesizedByLlm: boolean;
}

export interface FleetCouncilOptions {
  question: string;
  seats?: string[];
  context?: string;
  fromProfile?: string;
  cwd?: string;
  homeDir?: string;
  dir?: string;
  timeoutMs?: number;
  skipSynthesis?: boolean;
  execFn?: FleetRelayExecutor;
}

export interface FleetCouncilResult {
  ok: boolean;
  councilId: string;
  question: string;
  seats: CouncilSeatResponse[];
  synthesis?: CouncilSynthesis;
  durationMs: number;
  message: string;
  error?: string;
}

export interface ParsedCouncilArgs {
  question: string;
  seats: string[];
  skipSynthesis: boolean;
  help: boolean;
}

export function formatCouncilUsage(): string {
  return [
    "🏛 **Multi-Specialist Council** (independent parallel lenses on first-party `agy` quota)",
    "- `/fleet council <question>` — auto-picks 3 complementary specialists/lenses",
    "- `/fleet council --with code-reviewer,incident-sre,chief-of-staff <question>` — choose 2–4 fleet profiles or starter packs",
    "- `/fleet council --no-synth <question>` — skip the synthesis pass and show independent briefs only",
  ].join("\n");
}

export function parseCouncilArgs(rawArgs: string): ParsedCouncilArgs {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const seats: string[] = [];
  const questionParts: string[] = [];
  let skipSynthesis = false;
  let help = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const lower = tok.toLowerCase();
    if (lower === "--help" || lower === "-h" || (i === 0 && lower === "help")) {
      help = true;
      continue;
    }
    if (lower === "--no-synth" || lower === "--raw") {
      skipSynthesis = true;
      continue;
    }
    if ((lower === "--with" || lower === "--seats" || lower === "-w") && tokens[i + 1]) {
      const next = tokens[++i]!;
      for (const s of next.split(",")) {
        const clean = s.trim().toLowerCase();
        if (clean && !seats.includes(clean)) seats.push(clean);
      }
      continue;
    }
    if (lower.startsWith("--with=") || lower.startsWith("--seats=")) {
      const val = tok.slice(tok.indexOf("=") + 1);
      for (const s of val.split(",")) {
        const clean = s.trim().toLowerCase();
        if (clean && !seats.includes(clean)) seats.push(clean);
      }
      continue;
    }
    questionParts.push(tok);
  }

  return {
    question: questionParts.join(" ").trim(),
    seats,
    skipSynthesis,
    help,
  };
}

function pickAutoLensIds(question: string): string[] {
  const q = question.toLowerCase();
  if (/(game|playtest|combat|level|mechanic|gameplay|juice|fps|rpg|steam)/i.test(q)) {
    return ["game-playtester", "gamedev", "indie-launch"];
  }
  if (/(outage|incident|deploy|downtime|alert|vps|daemon|latency|crash|sre|infra|docker)/i.test(q)) {
    return ["incident-sre", "code-reviewer", "ops"];
  }
  if (/(launch|reddit|pricing|marketing|users|growth|product|pitch|positioning|release|roadmap)/i.test(q)) {
    return ["indie-launch", "chief-of-staff", "code-reviewer"];
  }
  if (/(code|refactor|architect|api|schema|security|bug|auth|pr|test|typescript|rust|database)/i.test(q)) {
    return ["code-reviewer", "incident-sre", "engineer"];
  }
  return ["chief-of-staff", "code-reviewer", "indie-launch"];
}

function resolveLensById(id: string, cwd?: string): CouncilSeatSpec | null {
  const norm = id.trim().toLowerCase();
  const pack = BUILTIN_STARTER_PACKS.find((p) => p.id.toLowerCase() === norm);
  if (pack) {
    return {
      id: pack.id,
      kind: "lens",
      label: pack.name,
      icon: pack.icon,
      agentType: pack.id,
      roleGuidance: pack.tagline,
    };
  }
  const builtIn = listAgentTypes({ cwd }).find((t) => t.id.toLowerCase() === norm);
  if (builtIn) {
    return {
      id: builtIn.id,
      kind: "lens",
      label: builtIn.label,
      icon: builtIn.icon,
      agentType: builtIn.id,
      roleGuidance: builtIn.description,
    };
  }
  return null;
}

/**
 * Resolves 2–4 council seats: prefers real non-paused spawned fleet profiles
 * and seamlessly complements with built-in agent types / starter pack lenses
 * so councils work immediately even on a single-profile install.
 */
export function selectCouncilSeats(opts: {
  question: string;
  requestedSeats?: string[];
  fromProfile?: string;
  cwd?: string;
  homeDir?: string;
}): { ok: true; seats: CouncilSeatSpec[] } | { ok: false; error: string } {
  const caller = (opts.fromProfile ?? getActiveProfile() ?? "default").trim().toLowerCase();
  const fleet = listFleetProfiles({ cwd: opts.cwd, homeDir: opts.homeDir });
  const fleetByName = new Map(fleet.map((p) => [p.profile.toLowerCase(), p]));
  const selected: CouncilSeatSpec[] = [];
  const seen = new Set<string>();

  const addFleetSeat = (profileName: string): boolean => {
    const p = fleetByName.get(profileName.toLowerCase());
    if (!p) return false;
    if (seen.has(p.profile.toLowerCase())) return true;
    // Avoid self-relay cycle if caller explicitly included their own profile: run as lens instead
    if (p.profile.toLowerCase() === caller) {
      const lensFallback = resolveLensById(p.agentType, opts.cwd);
      selected.push({
        id: p.profile,
        kind: "lens",
        label: p.identityName ? `${p.identityName} (${p.profile})` : p.profile,
        icon: p.identitySigil || p.agentTypeIcon || "🌬",
        agentType: p.agentType,
        roleGuidance:
          lensFallback?.roleGuidance ??
          `Act as the ${p.agentTypeLabel} specialist perspective for profile ${p.profile}.`,
      });
      seen.add(p.profile.toLowerCase());
      return true;
    }
    if (p.estopActive) return false;
    selected.push({
      id: p.profile,
      kind: "fleet",
      label: p.identityName ? `${p.identityName} (${p.profile})` : p.profile,
      icon: p.identitySigil || p.agentTypeIcon || "🛰",
      agentType: p.agentType,
      roleGuidance: p.agentTypeLabel,
    });
    seen.add(p.profile.toLowerCase());
    return true;
  };

  const requested = (opts.requestedSeats ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (requested.length > 0) {
    if (requested.length < MIN_COUNCIL_SEATS) {
      return {
        ok: false,
        error: `A council requires at least ${MIN_COUNCIL_SEATS} specialists (got ${requested.length}). Use \`/fleet ask\` for a single specialist.`,
      };
    }
    if (requested.length > MAX_COUNCIL_SEATS) {
      return {
        ok: false,
        error: `A council accepts at most ${MAX_COUNCIL_SEATS} specialists to stay sharp and fast (got ${requested.length}).`,
      };
    }

    const unknown: string[] = [];
    for (const reqId of requested) {
      if (addFleetSeat(reqId)) continue;
      const lens = resolveLensById(reqId, opts.cwd);
      if (lens && !seen.has(lens.id.toLowerCase())) {
        selected.push(lens);
        seen.add(lens.id.toLowerCase());
        continue;
      }
      unknown.push(reqId);
    }

    if (unknown.length > 0) {
      const availableFleet = fleet.map((f) => f.profile);
      const availablePacks = BUILTIN_STARTER_PACKS.map((p) => p.id);
      return {
        ok: false,
        error: `Unknown or paused council seat(s): ${unknown.join(", ")}. Available fleet: [${availableFleet.join(", ") || "none"}] · starter packs: [${availablePacks.join(", ")}].`,
      };
    }
    return { ok: true, seats: selected };
  }

  // Auto-selection: active non-caller fleet profiles first, topped up to 3 with complementary starter lenses
  for (const agent of fleet) {
    if (selected.length >= DEFAULT_COUNCIL_SEATS) break;
    if (agent.profile.toLowerCase() === caller || agent.estopActive) continue;
    addFleetSeat(agent.profile);
  }

  const autoLenses = pickAutoLensIds(opts.question);
  for (const lensId of autoLenses) {
    if (selected.length >= DEFAULT_COUNCIL_SEATS) break;
    const lens = resolveLensById(lensId, opts.cwd);
    if (!lens) continue;
    if (seen.has(lens.id.toLowerCase()) || selected.some((s) => s.agentType === lens.agentType)) {
      continue;
    }
    selected.push(lens);
    seen.add(lens.id.toLowerCase());
  }

  // Final safety backfill if fewer than MIN_COUNCIL_SEATS
  for (const pack of BUILTIN_STARTER_PACKS) {
    if (selected.length >= MIN_COUNCIL_SEATS) break;
    const lens = resolveLensById(pack.id, opts.cwd);
    if (lens && !seen.has(lens.id.toLowerCase())) {
      selected.push(lens);
      seen.add(lens.id.toLowerCase());
    }
  }

  return { ok: true, seats: selected.slice(0, MAX_COUNCIL_SEATS) };
}

function buildSeatRubricTask(question: string, context?: string): string {
  const parts = [
    "You are participating in an independent Aeolus Specialist Council.",
    "Do NOT hedge or write a long essay. Give your sharpest domain-specific judgment strictly in this 3-part format:",
    "",
    "VERDICT: <1 crisp sentence with your clear stance>",
    "RISKS:",
    "- <sharpest blind spot or failure mode #1>",
    "- <sharpest blind spot or failure mode #2>",
    "MOVE: <1 concrete recommended next action>",
    "",
    `Question:\n${question}`,
  ];
  if (context?.trim()) {
    parts.push("", `Context:\n${context.trim()}`);
  }
  return parts.join("\n");
}

function buildVirtualLensPrompt(seat: CouncilSeatSpec, question: string, context?: string): string {
  return [
    `[AEOLUS SPECIALIST LENS: ${seat.label} (${seat.agentType})]`,
    `Role focus: ${seat.roleGuidance}`,
    "",
    buildSeatRubricTask(question, context),
  ].join("\n");
}

export function parseCouncilSeatReply(raw: string): {
  verdict: string;
  risks: string[];
  move: string;
} {
  const cleaned = redactSecrets(raw).trim();
  const verdictMatch = cleaned.match(/VERDICT\s*:\s*(.+)/i);
  const moveMatch = cleaned.match(/MOVE\s*:\s*(.+)/i);

  const risks: string[] = [];
  const risksSectionMatch = cleaned.match(/RISKS\s*:\s*([\s\S]*?)(?:\n\s*MOVE\s*:|$)/i);
  if (risksSectionMatch?.[1]) {
    for (const line of risksSectionMatch[1].split(/\r?\n/)) {
      const item = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
      if (item && !/^MOVE\s*:/i.test(item)) {
        risks.push(item.slice(0, 180));
      }
    }
  }

  const fallbackLines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const verdict = (verdictMatch?.[1] ?? fallbackLines[0] ?? "(no verdict)").trim().slice(0, 220);
  const move = (moveMatch?.[1] ?? fallbackLines[fallbackLines.length - 1] ?? "").trim().slice(0, 220);

  return {
    verdict,
    risks: risks.slice(0, 3),
    move: move === verdict ? "" : move,
  };
}

function parseSynthesisReply(raw: string): CouncilSynthesis | null {
  const cleaned = redactSecrets(raw).trim();
  const consensus = cleaned.match(/CONSENSUS\s*:\s*(.+)/i)?.[1]?.trim();
  const disagreements = cleaned.match(/DISAGREEMENTS\s*:\s*(.+)/i)?.[1]?.trim();
  const recommendedMove = cleaned.match(/NEXT_MOVE\s*:\s*(.+)/i)?.[1]?.trim();
  if (!consensus && !disagreements && !recommendedMove) return null;
  return {
    consensus: (consensus ?? "Specialists aligned on moving deliberately.").slice(0, 280),
    disagreements: (disagreements ?? "No major contradictions surfaced.").slice(0, 280),
    recommendedMove: (recommendedMove ?? "Execute the highest-leverage next step.").slice(0, 280),
    synthesizedByLlm: true,
  };
}

function buildDeterministicSynthesis(responses: CouncilSeatResponse[]): CouncilSynthesis {
  const okOnes = responses.filter((r) => r.ok);
  const verdicts = okOnes.map((r) => `${r.seat.label}: ${r.verdict}`);
  const allRisks = okOnes.flatMap((r) => r.risks.slice(0, 1).map((rk) => `${r.seat.label}: ${rk}`));
  const topMove = okOnes.find((r) => r.move)?.move ?? okOnes[0]?.verdict ?? "Review specialist briefs above.";
  return {
    consensus: verdicts.slice(0, 2).join(" | ").slice(0, 280) || "See individual briefs below.",
    disagreements:
      allRisks.length > 0
        ? `Key tension / risks flagged — ${allRisks.slice(0, 2).join(" ; ").slice(0, 240)}`
        : "Each specialist emphasized different priorities; review individual stances below.",
    recommendedMove: topMove.slice(0, 240),
    synthesizedByLlm: false,
  };
}

/**
 * Formats a compact, high-signal Multi-Specialist Council report for Telegram, CLI, TUI & PWA.
 */
export function formatFleetCouncilReport(result: Omit<FleetCouncilResult, "message">): string {
  const secs = (result.durationMs / 1000).toFixed(1);
  const okCount = result.seats.filter((s) => s.ok).length;
  const lines: string[] = [
    `🏛 **Specialist Council** (${okCount}/${result.seats.length} seats · ${secs}s · first-party \`agy\`)`,
    `> ${redactSecrets(result.question).slice(0, 180)}`,
  ];

  if (result.synthesis) {
    lines.push(
      "",
      "**🧭 Council Synthesis**",
      `- **🤝 Consensus:** ${result.synthesis.consensus}`,
      `- **⚡ Sharpest Disagreements:** ${result.synthesis.disagreements}`,
      `- **🎯 Recommended Move:** ${result.synthesis.recommendedMove}`,
    );
  }

  lines.push("", "**🪑 Independent Briefs**");
  for (const r of result.seats) {
    const tag = r.seat.kind === "fleet" ? "fleet" : "lens";
    if (!r.ok) {
      lines.push(`- ${r.seat.icon} **${r.seat.label}** \`[${tag}]\` — ⚠ ${r.error ?? "failed"}`);
      continue;
    }
    lines.push(`- ${r.seat.icon} **${r.seat.label}** \`[${tag}]\`: ${r.verdict}`);
    if (r.risks.length > 0) {
      lines.push(`  · ⚠ ${r.risks[0]}`);
    }
    if (r.move) {
      lines.push(`  · → ${r.move}`);
    }
  }

  return lines.join("\n");
}

/**
 * Runs a structured 2-phase Multi-Specialist Council on first-party `agy` quota:
 * Phase 1: Independent parallel briefs (zero groupthink).
 * Phase 2: Crisp synthesis of Consensus vs. Sharpest Disagreements + Recommended Move.
 */
export async function runFleetCouncil(
  opts: FleetCouncilOptions,
): Promise<FleetCouncilResult> {
  const startedAt = Date.now();
  const councilId = `council-${randomBytes(4).toString("hex")}`;
  const question = opts.question.trim();

  if (!question) {
    const err = "Council question cannot be empty.";
    return {
      ok: false,
      councilId,
      question,
      seats: [],
      durationMs: 0,
      error: err,
      message: `${err}\n\n${formatCouncilUsage()}`,
    };
  }

  const sec = scanPromptSecurity(question);
  if (!sec.safe) {
    const err = `Blocked by prompt security scanner: ${sec.findings.join(", ") || "suspicious content"}`;
    return {
      ok: false,
      councilId,
      question,
      seats: [],
      durationMs: Date.now() - startedAt,
      error: err,
      message: `🛡 Council blocked: ${err}`,
    };
  }
  if (opts.context?.trim()) {
    const ctxSec = scanPromptSecurity(opts.context);
    if (!ctxSec.safe) {
      const err = `Blocked by prompt security scanner (context): ${ctxSec.findings.join(", ") || "suspicious content"}`;
      return {
        ok: false,
        councilId,
        question,
        seats: [],
        durationMs: Date.now() - startedAt,
        error: err,
        message: `🛡 Council blocked: ${err}`,
      };
    }
  }

  const cwd = resolve(opts.cwd ?? process.cwd());
  const fromProfile = (opts.fromProfile ?? getActiveProfile() ?? "default").trim().toLowerCase();
  const seatPick = selectCouncilSeats({
    question,
    requestedSeats: opts.seats,
    fromProfile,
    cwd,
    homeDir: opts.homeDir,
  });

  if (!seatPick.ok) {
    return {
      ok: false,
      councilId,
      question,
      seats: [],
      durationMs: Date.now() - startedAt,
      error: seatPick.error,
      message: `⚠ ${seatPick.error}`,
    };
  }

  const execFn = opts.execFn ?? defaultFleetRelayExecutor;
  const timeoutMs = Math.max(5_000, Math.min(240_000, opts.timeoutMs ?? DEFAULT_COUNCIL_TIMEOUT_MS));
  const rubricTask = buildSeatRubricTask(question, opts.context);

  // Phase 1: Independent parallel specialist deliberation (no cross-seat leakage)
  const seatResponses = await Promise.all(
    seatPick.seats.map(async (seat): Promise<CouncilSeatResponse> => {
      const seatStart = Date.now();
      if (seat.kind === "fleet") {
        const res = await runFleetRelay({
          targetProfile: seat.id,
          task: rubricTask,
          fromProfile,
          cwd,
          homeDir: opts.homeDir,
          timeoutMs,
          execFn,
        });
        if (!res.ok || !res.reply) {
          return {
            seat,
            ok: false,
            durationMs: Date.now() - seatStart,
            verdict: "",
            risks: [],
            move: "",
            rawReply: "",
            error: res.error ?? res.message,
          };
        }
        const parsed = parseCouncilSeatReply(res.reply);
        return {
          seat,
          ok: true,
          durationMs: Date.now() - seatStart,
          ...parsed,
          rawReply: redactSecrets(res.reply),
        };
      }

      // Virtual starter-pack / built-in lens on first-party agy quota
      const prompt = buildVirtualLensPrompt(seat, question, opts.context);
      const execRes = await execFn({
        cmd: ["agy", "-p", "--disable-slash-commands", "--effort", "low", prompt],
        cwd,
        env: { ...process.env },
        timeoutMs,
      });
      const rawOut = redactSecrets((execRes.stdout || execRes.stderr || "").trim());
      if (execRes.exitCode !== 0 || !rawOut) {
        return {
          seat,
          ok: false,
          durationMs: Date.now() - seatStart,
          verdict: "",
          risks: [],
          move: "",
          rawReply: rawOut,
          error: rawOut.slice(0, 140) || `exit ${execRes.exitCode}`,
        };
      }
      const parsed = parseCouncilSeatReply(rawOut);
      return {
        seat,
        ok: true,
        durationMs: Date.now() - seatStart,
        ...parsed,
        rawReply: rawOut,
      };
    }),
  );

  const succeeded = seatResponses.filter((r) => r.ok);
  if (succeeded.length === 0) {
    const durationMs = Date.now() - startedAt;
    const base = {
      ok: false,
      councilId,
      question,
      seats: seatResponses,
      durationMs,
      error: "All council seats failed to respond.",
    };
    return {
      ...base,
      message: formatFleetCouncilReport(base),
    };
  }

  // Phase 2: Crisp synthesis (Consensus vs. Sharpest Disagreements + Recommended Move)
  let synthesis: CouncilSynthesis | undefined;
  if (!opts.skipSynthesis && succeeded.length >= 2) {
    const briefDigest = succeeded
      .map(
        (r) =>
          `[${r.seat.label} (${r.seat.agentType})]\nVERDICT: ${r.verdict}\nRISKS: ${r.risks.join(" | ") || "none"}\nMOVE: ${r.move || "n/a"}`,
      )
      .join("\n\n");
    const synthPrompt = [
      "You are the Moderator synthesizing an independent Aeolus Specialist Council.",
      "Do NOT repeat every brief. Highlight the real signal in exactly 3 single-line fields:",
      "",
      "CONSENSUS: <where specialists agree, 1 crisp sentence>",
      "DISAGREEMENTS: <sharpest tension or trade-off between specialists, 1 crisp sentence>",
      "NEXT_MOVE: <decisive recommended action, 1 crisp sentence>",
      "",
      `Question: ${question}`,
      "",
      `Independent Specialist Briefs:\n${briefDigest}`,
    ].join("\n");

    try {
      const synthRes = await execFn({
        cmd: ["agy", "-p", "--disable-slash-commands", "--effort", "low", synthPrompt],
        cwd,
        env: { ...process.env },
        timeoutMs: Math.min(timeoutMs, 45_000),
      });
      if (synthRes.exitCode === 0 && synthRes.stdout.trim()) {
        synthesis = parseSynthesisReply(synthRes.stdout) ?? buildDeterministicSynthesis(succeeded);
      } else {
        synthesis = buildDeterministicSynthesis(succeeded);
      }
    } catch {
      synthesis = buildDeterministicSynthesis(succeeded);
    }
  } else if (!opts.skipSynthesis) {
    synthesis = buildDeterministicSynthesis(succeeded);
  }

  const durationMs = Date.now() - startedAt;
  const auditDir =
    opts.dir ??
    (opts.homeDir
      ? resolveProfilePaths({
          profile: fromProfile === "default" ? undefined : fromProfile,
          homeDir: opts.homeDir,
        }).aeolusDir
      : AEOLUS_DIR);

  appendRelayAuditRecord(auditDir, {
    id: councilId,
    timestamp: new Date().toISOString(),
    from: fromProfile,
    to: `council(${seatPick.seats.map((s) => s.id).join(",")})`,
    toAgentType: "council",
    hop: 1,
    maxHops: 1,
    chain: [fromProfile],
    cwd,
    status: "ok",
    durationMs,
    taskPreview: redactSecrets(question).slice(0, 140),
    replyPreview: synthesis?.recommendedMove.slice(0, 160) ?? succeeded[0]?.verdict.slice(0, 160),
  });

  const base = {
    ok: true,
    councilId,
    question,
    seats: seatResponses,
    synthesis,
    durationMs,
  };
  return {
    ...base,
    message: formatFleetCouncilReport(base),
  };
}
