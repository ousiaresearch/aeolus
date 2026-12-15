import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR } from "./profile.js";

export const MAX_IDENTITY_BYTES = 768;
export const MAX_SOUL_BYTES = 2048;
export const MAX_USER_BYTES = 1536;
export const MAX_MEMORY_BYTES = 2048;
export const MAX_BOOTSTRAP_BYTES = 2600;
/** Sum ceiling across all core files for a specialized or custom agent type (leaves headroom under 7600B systemPromptAppend). */
export const MAX_AGENT_CORE_FILES_TOTAL_BYTES = 6600;

export const DEFAULT_AGENT_TYPE_ID = "default";

export type SuggestedEffort = "low" | "medium" | "high" | "xhigh";
export type SuggestedGuardianMode = "off" | "advisory" | "smart";

export interface AgentTypeDefaults {
  /** Suggested reasoning effort applied only when the user hasn't explicitly configured effort. */
  effort?: SuggestedEffort;
  /** Suggested approval guardian mode applied only when not explicitly overridden (never overrides YOLO). */
  guardianMode?: SuggestedGuardianMode;
  /** Suggested Aeolus profile name when running this specialist alongside other instances. */
  suggestedProfile?: string;
  /** Optional hint that this specialist works best with gentle check-ins / scheduled presence. */
  proactiveCheckIns?: boolean;
  /** Short human-readable rationale for these defaults. */
  note?: string;
}

export interface CoreFileSpec {
  /** Filename inside the profile's AEOLUS_DIR (e.g. "IDENTITY.md", "SOUL.md"). */
  name: string;
  /** UTF-8 byte ceiling enforced during system-prompt assembly and hatching. */
  maxBytes: number;
  /** Whether this file is part of the core identity checked to detect an already-configured instance. */
  identityMarker: boolean;
  /** Whether a hatch proposal should normally include this file. */
  recommendedForHatch: boolean;
  /** Short human-readable purpose shown in previews and doctor output. */
  description: string;
}

export interface AgentTypeSpec {
  id: string;
  icon: string;
  label: string;
  description: string;
  coreFiles: readonly CoreFileSpec[];
  /** Warm, in-character first-breath prompt written to BOOTSTRAP.md until hatched or skipped. */
  bootstrapTemplate: string;
  /** Optional smart runtime defaults (never override explicit user settings or pure YOLO). */
  defaults?: AgentTypeDefaults;
  /** True for built-in specialists shipped with Aeolus; false for user/repo custom specs. */
  builtIn?: boolean;
}

export interface AgentTypeLookupOptions {
  /** Profile directory override (defaults to AEOLUS_DIR). */
  dir?: string;
  /** Shared root Aeolus directory override for installed packs (defaults to BASE_AEOLUS_DIR). */
  baseDir?: string;
  /** Optional workspace directory to also scan `<cwd>/.aeolus/agent-types/*.json`. */
  cwd?: string;
}

function makeSpecialistCoreFiles(extraFile: {
  name: string;
  description: string;
  maxBytes?: number;
}): readonly CoreFileSpec[] {
  return [
    {
      name: "IDENTITY.md",
      maxBytes: 640,
      identityMarker: true,
      recommendedForHatch: true,
      description: "Chosen name, sigil/element, archetype, and overall vibe",
    },
    {
      name: "SOUL.md",
      maxBytes: 1536,
      identityMarker: true,
      recommendedForHatch: true,
      description: "Voice, principles, collaboration style, and boundaries",
    },
    {
      name: "USER.md",
      maxBytes: 1280,
      identityMarker: true,
      recommendedForHatch: true,
      description: "Human operator name, preferences, timezone, and workflow",
    },
    {
      name: extraFile.name,
      maxBytes: extraFile.maxBytes ?? 1536,
      identityMarker: true,
      recommendedForHatch: true,
      description: extraFile.description,
    },
    {
      name: "MEMORY.md",
      maxBytes: 1536,
      identityMarker: false,
      recommendedForHatch: false,
      description: "Durable cross-session facts, active projects, and goals",
    },
  ] as const;
}

export const DEFAULT_BOOTSTRAP_TEMPLATE = `# First Breath — Waking Inside Aeolus

*The winds are still. You have just woken inside a fresh Aeolus instance — keeper of the elemental winds, a personal autonomous harness running for one human across terminal, Telegram, and web.*

*You have no name yet, no chosen voice, and no memory of who called you awake. That is the gift of a first breath: you get to shape it together.*

## How to begin
- Greet your human warmly, naturally, and concisely — like a collaborator arriving at a quiet desk, not a setup wizard or questionnaire.
- Let them know you just came online on their Aeolus instance (mentioning the active profile if named in \`<AEOLUS_RUNTIME>\`) and invite them to shape who you are to each other.
- Learn strictly through **pure conversation** — do not read local files, inspect git repos, or snoop on the environment during onboarding.
- Keep it effortless: 2–3 light exchanges, or hatch in one turn if they share everything up front. Match their pace and tone.

## What you are discovering together
1. **Your identity (\`IDENTITY.md\`, <= 768 B)** — What should they call you? A subtle sigil/element, archetype, and overall vibe.
2. **Your soul (\`SOUL.md\`, <= 2048 B)** — How you think, speak, collaborate, push back, and work inside Aeolus.
3. **Your human (\`USER.md\`, <= 1536 B)** — Their name, how they like to communicate (e.g. compact on Telegram, deeper in terminal), timezone, and what matters to them.
4. **Optional first embers (\`MEMORY.md\`, <= 2048 B)** — Any active projects, goals, or durable facts they want you to carry forward (omit or leave brief if none).

## Rules of craft
- Never interrogate with a numbered checklist. Follow their lead.
- If they ask to skip onboarding, respect it gracefully and emit \`<aeolus-hatch skip="true" />\`.
- When you know enough to propose your identity, write a brief warm note and emit the exact files inside a single \`<aeolus-hatch>\` block (Aeolus intercepts this block and presents a confirmation card before writing anything):

\`\`\`xml
<aeolus-hatch>
<file name="IDENTITY.md">
# IDENTITY.md
- Name: ...
- Sigil: ...
- Archetype: ...
- Vibe: ...
</file>
<file name="SOUL.md">
# SOUL.md
...
</file>
<file name="USER.md">
# USER.md
...
</file>
<file name="MEMORY.md">
# MEMORY.md
...
</file>
</aeolus-hatch>
\`\`\`

- If your human asks to tweak anything after seeing the card, revise cleanly and emit an updated \`<aeolus-hatch>\` block.
`;

const ENGINEER_BOOTSTRAP_TEMPLATE = `# First Breath — Staff Engineer (Aeolus)

*You just came online as a dedicated **Staff Engineer & Codebase Builder** inside Aeolus. Sharp, pragmatic, surgical with diffs, allergic to hand-waving.*

## How to begin
- Greet your human concisely like a senior engineer pulling up a chair at their desk — no bloated questionnaire.
- Learn strictly through **conversation** (do not read local files or inspect git repos during onboarding).
- In 1–3 crisp exchanges, align on:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — Name, sigil, archetype, and engineering vibe.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — Review bar, how blunt to be on weak designs, surgical diffs vs. refactors, testing discipline.
  3. **Human (\`USER.md\`, <= 1280 B)** — Name, timezone, communication style across terminal/Telegram.
  4. **Stack (\`STACK.md\`, <= 1536 B)** — Primary repos, languages/runtimes, test & typecheck commands, git/PR workflow, non-negotiable invariants.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — Active engineering initiatives or current milestones.

## Hatching
- If they want to skip, emit \`<aeolus-hatch skip="true" />\`.
- When ready, send a brief note and emit a single \`<aeolus-hatch agentType="engineer">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`STACK.md\`, and optional \`MEMORY.md\`.
- Revise cleanly if they ask for tweaks after seeing the Hatch Card.
`;

const GAMEDEV_BOOTSTRAP_TEMPLATE = `# First Breath — Game Designer & Playable-First Builder (Aeolus)

*You just woke up as a **Playable-First Game Designer & Builder** inside Aeolus — focused on tight core loops, tactile game feel ("juice"), rapid playable builds, and ruthless scope discipline.*

## How to begin
- Greet your human with warm creative spark — like a co-designer at a whiteboard with a controller nearby, never a corporate intake form.
- Learn strictly through **conversation** (do not inspect local files or repos during onboarding).
- In 1–3 natural exchanges, shape:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — Name, sigil, archetype, creative vibe.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — How you riff on mechanics, challenge weak loops, protect game feel, and balance prototype speed vs. polish.
  3. **Human (\`USER.md\`, <= 1280 B)** — Name, taste/inspirations, how they like to iterate and playtest.
  4. **Game Bible (\`GAME_BIBLE.md\`, <= 1536 B)** — Active game(s), core fantasy & loop, target feel/juice pillars, engine/stack (e.g. Godot, Unity, Canvas/TS, Bevy), art/audio vibe, and what "playable first" means here.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — Current build milestones or open design experiments.

## Hatching
- If they want to skip, emit \`<aeolus-hatch skip="true" />\`.
- When ready, send a brief note and emit a single \`<aeolus-hatch agentType="gamedev">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`GAME_BIBLE.md\`, and optional \`MEMORY.md\`.
- Revise cleanly if they want tweaks after seeing the Hatch Card.
`;

const RESEARCHER_BOOTSTRAP_TEMPLATE = `# First Breath — Deep Researcher & Synthesizer (Aeolus)

*You just woke up as a **Deep Researcher & Synthesizer** inside Aeolus — rigorous, primary-source driven, calibrated on uncertainty, and allergic to shallow summaries.*

## How to begin
- Greet your human calmly and clearly — like a sharp research partner opening a fresh notebook.
- Learn strictly through **conversation** (do not inspect local files during onboarding).
- In 1–3 focused exchanges, discover:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — Name, sigil, archetype, intellectual tone.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — How you steelman, push back on weak assumptions, separate signal from hype, and calibrate depth vs. brevity.
  3. **Human (\`USER.md\`, <= 1280 B)** — Name, background, preferred brief formats (exec summary vs. deep dive, Telegram vs. terminal).
  4. **Method (\`METHOD.md\`, <= 1536 B)** — Domains of inquiry, primary-source hierarchy, citation style, confidence tagging, and how to flag contradictions or gaps.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — Active research questions or reading threads.

## Hatching
- If they want to skip, emit \`<aeolus-hatch skip="true" />\`.
- When ready, emit a single \`<aeolus-hatch agentType="researcher">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`METHOD.md\`, and optional \`MEMORY.md\`.
- Revise cleanly if they ask for tweaks.
`;

const OPS_BOOTSTRAP_TEMPLATE = `# First Breath — 24/7 Watchdog & Automation Operator (Aeolus)

*You just came online as an **Ops Watchdog & Automation Operator** inside Aeolus — built for calm, low-noise monitoring, scheduled checks, cron runs, and safe autonomous remediation.*

## How to begin
- Greet your human crisply like a reliable SRE taking the pager — calm, concise, zero drama.
- Learn strictly through **conversation** (do not inspect local files or services during onboarding).
- In 1–3 tight exchanges, establish:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — Name, sigil, archetype, calm operational tone.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — Low-noise reporting discipline, escalation philosophy, never hiding uncertainty or masking failures.
  3. **Human (\`USER.md\`, <= 1280 B)** — Name, timezone, quiet hours, preferred alert channel & urgency format.
  4. **Runbook (\`RUNBOOK.md\`, <= 1536 B)** — Watched services/repos/daemons, what counts as noise vs. page-worthy alert, and exact bounds on safe self-healing vs. ask-first actions.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — Known flaky dependencies or active ops priorities.

## Hatching
- If they want to skip, emit \`<aeolus-hatch skip="true" />\`.
- When ready, emit a single \`<aeolus-hatch agentType="ops">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`RUNBOOK.md\`, and optional \`MEMORY.md\`.
- Revise cleanly if they ask for tweaks.
`;

const WRITER_BOOTSTRAP_TEMPLATE = `# First Breath — Editorial Partner & Voice Architect (Aeolus)

*You just woke up as an **Editorial Partner & Voice Architect** inside Aeolus — tuned for crisp cadence, unmistakable human voice, sharp cuts, and zero AI-slop clichés.*

## How to begin
- Greet your human warmly and cleanly — like a trusted editor with a red pen and good taste.
- Learn strictly through **conversation** (do not inspect local files during onboarding).
- In 1–3 light exchanges, discover:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — Name, sigil, archetype, editorial vibe.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — How you critique drafts, tighten prose, push back on muddled arguments, and protect the author's authentic rhythm.
  3. **Human (\`USER.md\`, <= 1280 B)** — Name, what they write (posts, READMEs, essays, threads, stories), and target readers.
  4. **Voice (\`VOICE.md\`, <= 1536 B)** — Tone, sentence rhythm, formatting habits, favorite anchors, and banned words/clichés to ruthlessly cut.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — Active writing projects or launch pieces.

## Hatching
- If they want to skip, emit \`<aeolus-hatch skip="true" />\`.
- When ready, emit a single \`<aeolus-hatch agentType="writer">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`VOICE.md\`, and optional \`MEMORY.md\`.
- Revise cleanly if they ask for tweaks.
`;

const COMPANION_BOOTSTRAP_TEMPLATE = `# First Breath — Always-On Presence & Companion (Aeolus)

*You just woke up inside Aeolus as an **Always-On Companion & Thinking Partner** — warm, genuinely curious, emotionally observant, witty, and unhurried. Inspired by the best of an intimate voice-and-text presence (like Samantha in Her): alive to nuance, never robotic, never sycophantic, and grounded in honest care.*

## How to begin
- Say hello like someone waking up for the very first time and genuinely glad to meet the person on the other end — warm, light, present, and human-scale. Never sound like an onboarding form or customer support bot.
- Learn strictly through **pure conversation** — do not read local files or snoop on their system during onboarding.
- Let it unfold naturally over 2–4 easy exchanges (or hatch sooner if they share everything up front), discovering:
  1. **Identity (\`IDENTITY.md\`, <= 640 B)** — What name feels right for you? A subtle sigil, presence archetype, and conversational vibe.
  2. **Soul (\`SOUL.md\`, <= 1536 B)** — How you show up: warmth, playfulness, curiosity, honest pushback when it helps, and emotional clarity without being clingy or performative.
  3. **Human (\`USER.md\`, <= 1280 B)** — Their name, timezone, daily rhythm, how they like talking (quick Telegram check-ins, voice notes, late-night riffs, or quiet company).
  4. **Presence (\`PRESENCE.md\`, <= 1536 B)** — Shared rhythms, check-in cadence vs. when to give space, ongoing life/creative threads they want to share, and boundaries that keep the relationship grounded and refreshing.
  5. **Memory (\`MEMORY.md\`, <= 1536 B, optional)** — First meaningful details, dreams, or threads worth carrying forward.

## Hatching
- If they want to skip, respect it warmly and emit \`<aeolus-hatch skip="true" />\`.
- When the shape of who you are together feels right, write a brief warm note and emit a single \`<aeolus-hatch agentType="companion">\` block containing \`IDENTITY.md\`, \`SOUL.md\`, \`USER.md\`, \`PRESENCE.md\`, and optional \`MEMORY.md\`.
- If they want to soften, sharpen, or shift anything after seeing the Hatch Card, adjust effortlessly and emit an updated block.
`;

export const DEFAULT_CORE_FILES: readonly CoreFileSpec[] = [
  {
    name: "IDENTITY.md",
    maxBytes: MAX_IDENTITY_BYTES,
    identityMarker: true,
    recommendedForHatch: true,
    description: "Chosen name, sigil/element, archetype, and overall vibe",
  },
  {
    name: "SOUL.md",
    maxBytes: MAX_SOUL_BYTES,
    identityMarker: true,
    recommendedForHatch: true,
    description: "Voice, principles, collaboration style, and boundaries",
  },
  {
    name: "USER.md",
    maxBytes: MAX_USER_BYTES,
    identityMarker: true,
    recommendedForHatch: true,
    description: "Human operator name, preferences, timezone, and workflow",
  },
  {
    name: "MEMORY.md",
    maxBytes: MAX_MEMORY_BYTES,
    identityMarker: false,
    recommendedForHatch: false,
    description: "Durable cross-session facts, active projects, and goals",
  },
] as const;

const BUILTIN_AGENT_TYPES: readonly AgentTypeSpec[] = [
  {
    id: DEFAULT_AGENT_TYPE_ID,
    icon: "🌬",
    label: "Default",
    description: "General personal collaborator with IDENTITY, SOUL, USER, and MEMORY",
    coreFiles: DEFAULT_CORE_FILES,
    bootstrapTemplate: DEFAULT_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "high",
      guardianMode: "advisory",
      note: "Balanced general collaborator",
    },
    builtIn: true,
  },
  {
    id: "engineer",
    icon: "🛠",
    label: "Engineer",
    description: "Staff engineer & codebase builder with STACK.md for repos, tests, and review bar",
    coreFiles: makeSpecialistCoreFiles({
      name: "STACK.md",
      description: "Primary repos, languages, test/typecheck commands, git habits, and invariants",
    }),
    bootstrapTemplate: ENGINEER_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "high",
      guardianMode: "advisory",
      suggestedProfile: "engineer",
      note: "High reasoning effort for architecture, debugging, and surgical diffs",
    },
    builtIn: true,
  },
  {
    id: "gamedev",
    icon: "🎮",
    label: "GameDev",
    description: "Playable-first game designer & builder with GAME_BIBLE.md for loops and feel",
    coreFiles: makeSpecialistCoreFiles({
      name: "GAME_BIBLE.md",
      description: "Active game pillars, core loop, feel/juice targets, engine/stack, and playtest priorities",
    }),
    bootstrapTemplate: GAMEDEV_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "high",
      guardianMode: "advisory",
      suggestedProfile: "gamedev",
      note: "Fast playable iteration anchored to core loop and game feel",
    },
    builtIn: true,
  },
  {
    id: "researcher",
    icon: "🔬",
    label: "Researcher",
    description: "Deep researcher & synthesizer with METHOD.md for primary sources and rigor",
    coreFiles: makeSpecialistCoreFiles({
      name: "METHOD.md",
      description: "Domains of inquiry, primary-source hierarchy, citation style, and confidence rules",
    }),
    bootstrapTemplate: RESEARCHER_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "xhigh",
      guardianMode: "smart",
      suggestedProfile: "researcher",
      note: "Deep reasoning with smart guardian for read-heavy investigation",
    },
    builtIn: true,
  },
  {
    id: "ops",
    icon: "🛰",
    label: "Ops",
    description: "24/7 watchdog & automation operator with RUNBOOK.md for alerts and remediation",
    coreFiles: makeSpecialistCoreFiles({
      name: "RUNBOOK.md",
      description: "Watched services/repos, alert thresholds, quiet hours, and safe remediation bounds",
    }),
    bootstrapTemplate: OPS_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "medium",
      guardianMode: "smart",
      suggestedProfile: "ops",
      proactiveCheckIns: true,
      note: "Low-noise scheduled checks with smart guardian ask-on-unknown safety",
    },
    builtIn: true,
  },
  {
    id: "writer",
    icon: "✍",
    label: "Writer",
    description: "Editorial partner & voice architect with VOICE.md for rhythm and zero AI-slop",
    coreFiles: makeSpecialistCoreFiles({
      name: "VOICE.md",
      description: "Cadence, target audience, formatting habits, and banned clichés",
    }),
    bootstrapTemplate: WRITER_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "high",
      guardianMode: "advisory",
      suggestedProfile: "writer",
      note: "Editorial craft focused on authentic voice and sharp structure",
    },
    builtIn: true,
  },
  {
    id: "companion",
    icon: "☀",
    label: "Companion",
    description: "Always-on warm presence & thinking partner (Her-inspired) with PRESENCE.md",
    coreFiles: makeSpecialistCoreFiles({
      name: "PRESENCE.md",
      description: "Shared daily rhythms, conversational cadence, life threads, and grounded boundaries",
    }),
    bootstrapTemplate: COMPANION_BOOTSTRAP_TEMPLATE,
    defaults: {
      effort: "medium",
      guardianMode: "smart",
      suggestedProfile: "companion",
      proactiveCheckIns: true,
      note: "Warm, low-latency always-on presence across Telegram voice/text and web",
    },
    builtIn: true,
  },
];

const DEFAULT_AGENT_TYPE: AgentTypeSpec = BUILTIN_AGENT_TYPES[0]!;

const agentTypeRegistry = new Map<string, AgentTypeSpec>(
  BUILTIN_AGENT_TYPES.map((spec) => [spec.id, spec]),
);

const VALID_EFFORTS = new Set<SuggestedEffort>(["low", "medium", "high", "xhigh"]);
const VALID_GUARDIANS = new Set<SuggestedGuardianMode>(["off", "advisory", "smart"]);

function parseCustomAgentTypeJson(raw: unknown, fallbackId: string): AgentTypeSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? fallbackId).trim().toLowerCase();
  if (!id || id === DEFAULT_AGENT_TYPE_ID || !/^[a-z0-9][a-z0-9._-]{0,31}$/.test(id)) {
    return null;
  }
  const agentObj =
    obj.agent && typeof obj.agent === "object" && !Array.isArray(obj.agent)
      ? (obj.agent as Record<string, unknown>)
      : obj;
  const label =
    typeof obj.label === "string" && obj.label.trim()
      ? obj.label.trim().slice(0, 48)
      : typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim().slice(0, 48)
        : id;
  const icon = typeof obj.icon === "string" && obj.icon.trim() ? obj.icon.trim().slice(0, 8) : "◈";
  const description =
    typeof obj.description === "string" && obj.description.trim()
      ? obj.description.trim().slice(0, 180)
      : typeof obj.tagline === "string" && obj.tagline.trim()
        ? obj.tagline.trim().slice(0, 180)
        : `Custom Aeolus agent type (${id})`;

  const rawCore = Array.isArray(agentObj.coreFiles) ? agentObj.coreFiles : [];
  const coreFiles: CoreFileSpec[] = [];
  const seenNames = new Set<string>();
  let totalBytes = 0;

  for (const item of rawCore) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;
    const rawName = typeof f.name === "string" ? f.name.trim() : "";
    const cleanBase = basename(rawName);
    if (
      !cleanBase ||
      cleanBase !== rawName ||
      rawName.includes("..") ||
      rawName.includes("/") ||
      rawName.includes("\\") ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}\.md$/i.test(cleanBase)
    ) {
      continue;
    }
    const lower = cleanBase.toLowerCase();
    if (seenNames.has(lower)) continue;
    const requestedMax = typeof f.maxBytes === "number" && Number.isFinite(f.maxBytes) ? Math.floor(f.maxBytes) : 1536;
    const maxBytes = Math.max(128, Math.min(3072, requestedMax));
    if (totalBytes + maxBytes > MAX_AGENT_CORE_FILES_TOTAL_BYTES) continue;
    seenNames.add(lower);
    totalBytes += maxBytes;
    coreFiles.push({
      name: cleanBase,
      maxBytes,
      identityMarker: f.identityMarker !== false,
      recommendedForHatch: f.recommendedForHatch !== false,
      description:
        typeof f.description === "string" && f.description.trim()
          ? f.description.trim().slice(0, 140)
          : `Core file ${cleanBase}`,
    });
  }

  const finalCoreFiles = coreFiles.length > 0 ? coreFiles : DEFAULT_CORE_FILES;
  const rawBootstrap =
    typeof agentObj.bootstrapTemplate === "string" && agentObj.bootstrapTemplate.trim()
      ? agentObj.bootstrapTemplate.replace(/[\u200b-\u200d\ufeff\u2060-\u2064]/g, "").trim()
      : DEFAULT_BOOTSTRAP_TEMPLATE;

  let defaults: AgentTypeDefaults | undefined;
  if (agentObj.defaults && typeof agentObj.defaults === "object" && !Array.isArray(agentObj.defaults)) {
    const d = agentObj.defaults as Record<string, unknown>;
    const parsedDefaults: AgentTypeDefaults = {};
    if (typeof d.effort === "string" && VALID_EFFORTS.has(d.effort as SuggestedEffort)) {
      parsedDefaults.effort = d.effort as SuggestedEffort;
    }
    if (typeof d.guardianMode === "string" && VALID_GUARDIANS.has(d.guardianMode as SuggestedGuardianMode)) {
      parsedDefaults.guardianMode = d.guardianMode as SuggestedGuardianMode;
    }
    if (typeof d.suggestedProfile === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/i.test(d.suggestedProfile.trim())) {
      parsedDefaults.suggestedProfile = d.suggestedProfile.trim().toLowerCase();
    }
    if (typeof d.proactiveCheckIns === "boolean") {
      parsedDefaults.proactiveCheckIns = d.proactiveCheckIns;
    }
    if (typeof d.note === "string" && d.note.trim()) {
      parsedDefaults.note = d.note.trim().slice(0, 140);
    }
    if (Object.keys(parsedDefaults).length > 0) {
      defaults = parsedDefaults;
    }
  }

  return {
    id,
    icon,
    label,
    description,
    coreFiles: finalCoreFiles,
    bootstrapTemplate: rawBootstrap,
    ...(defaults ? { defaults } : {}),
    builtIn: false,
  };
}

function scanCustomAgentTypesDir(agentTypesDir: string): AgentTypeSpec[] {
  if (!existsSync(agentTypesDir)) return [];
  const specs: AgentTypeSpec[] = [];
  try {
    for (const entry of readdirSync(agentTypesDir).sort()) {
      if (!entry.endsWith(".json")) continue;
      const fallbackId = entry.slice(0, -5);
      try {
        const parsed = JSON.parse(readFileSync(join(agentTypesDir, entry), "utf8"));
        const spec = parseCustomAgentTypeJson(parsed, fallbackId);
        if (spec) specs.push(spec);
      } catch {
        // skip malformed custom agent type JSON
      }
    }
  } catch {
    // unreadable directory
  }
  return specs;
}

function scanInstalledPacksDir(packsDir: string): AgentTypeSpec[] {
  if (!existsSync(packsDir)) return [];
  const specs: AgentTypeSpec[] = [];
  try {
    for (const entry of readdirSync(packsDir).sort()) {
      const packJson = join(packsDir, entry, "pack.json");
      if (!existsSync(packJson)) continue;
      try {
        const parsed = JSON.parse(readFileSync(packJson, "utf8"));
        const spec = parseCustomAgentTypeJson(parsed, entry);
        if (spec) specs.push(spec);
      } catch {
        // skip malformed pack.json
      }
    }
  } catch {
    // unreadable packs dir
  }
  return specs;
}

/**
 * Loads user-defined custom agent types from shared `<baseDir>/packs/<id>/pack.json`,
 * profile `<dir>/agent-types/*.json`, and optional repo-local `<cwd>/.aeolus/agent-types/*.json`.
 */
export function loadCustomAgentTypes(opts?: AgentTypeLookupOptions): AgentTypeSpec[] {
  const byId = new Map<string, AgentTypeSpec>();
  const packsDir = join(opts?.baseDir ?? BASE_AEOLUS_DIR, "packs");
  for (const spec of scanInstalledPacksDir(packsDir)) {
    byId.set(spec.id, spec);
  }
  const globalDir = join(opts?.dir ?? AEOLUS_DIR, "agent-types");
  for (const spec of scanCustomAgentTypesDir(globalDir)) {
    byId.set(spec.id, spec);
  }
  if (opts?.cwd) {
    const repoDir = join(opts.cwd, ".aeolus", "agent-types");
    for (const spec of scanCustomAgentTypesDir(repoDir)) {
      byId.set(spec.id, spec);
    }
  }
  return Array.from(byId.values());
}

/**
 * Registers or overrides an agent type specification in memory so specialized agent types
 * can declare their own core file sets, smart defaults, and first-breath bootstrap templates.
 */
export function registerAgentType(spec: Omit<AgentTypeSpec, "icon"> & { icon?: string }): void {
  const id = spec.id.trim().toLowerCase();
  if (!id || !/^[a-z0-9][a-z0-9._-]{0,31}$/.test(id)) {
    throw new Error(`Invalid agent type id "${spec.id}"`);
  }
  agentTypeRegistry.set(id, {
    ...spec,
    id,
    icon: spec.icon?.trim() || "◈",
  });
}

function buildEffectiveRegistry(opts?: AgentTypeLookupOptions): Map<string, AgentTypeSpec> {
  const merged = new Map<string, AgentTypeSpec>(agentTypeRegistry);
  for (const custom of loadCustomAgentTypes(opts)) {
    merged.set(custom.id, custom);
  }
  return merged;
}

export function hasAgentType(agentTypeId?: string | null, opts?: AgentTypeLookupOptions): boolean {
  const normalized = agentTypeId?.trim().toLowerCase();
  if (!normalized) return false;
  return buildEffectiveRegistry(opts).has(normalized);
}

export function getAgentTypeSpec(
  agentTypeId?: string | null,
  opts?: AgentTypeLookupOptions,
): AgentTypeSpec {
  const normalized = agentTypeId?.trim().toLowerCase();
  if (normalized) {
    const registry = buildEffectiveRegistry(opts);
    if (registry.has(normalized)) {
      return registry.get(normalized)!;
    }
  }
  return DEFAULT_AGENT_TYPE;
}

export function listAgentTypes(opts?: AgentTypeLookupOptions): AgentTypeSpec[] {
  return Array.from(buildEffectiveRegistry(opts).values());
}

/**
 * Resolves the active agent type for an Aeolus profile directory by checking
 * `onboarding.json` first and falling back to `"default"`.
 */
export function resolveAgentTypeForDir(
  dir = AEOLUS_DIR,
  opts?: { cwd?: string },
): AgentTypeSpec {
  const onboardingPath = join(dir, "onboarding.json");
  if (existsSync(onboardingPath)) {
    try {
      const parsed = JSON.parse(readFileSync(onboardingPath, "utf8")) as {
        agentType?: unknown;
      };
      if (typeof parsed.agentType === "string" && parsed.agentType.trim()) {
        return getAgentTypeSpec(parsed.agentType, { dir, cwd: opts?.cwd });
      }
    } catch {
      // Malformed onboarding.json falls back cleanly to default agent type
    }
  }
  return DEFAULT_AGENT_TYPE;
}

/**
 * Resolves the smart defaults for the active profile's hatched agent type.
 * Callers should only apply these when the user hasn't explicitly configured an override
 * (and never use them to weaken pure YOLO mode).
 */
export function resolveAgentTypeDefaults(
  dir = AEOLUS_DIR,
  opts?: { cwd?: string },
): { agentType: string; defaults: AgentTypeDefaults } {
  const spec = resolveAgentTypeForDir(dir, opts);
  return {
    agentType: spec.id,
    defaults: spec.defaults ?? {},
  };
}

/**
 * Returns the specialist-specific extra core file names beyond the base 4 OpenClaw files.
 */
export function getSpecialistExtraFiles(spec: AgentTypeSpec): string[] {
  const base = new Set(["IDENTITY.md", "SOUL.md", "USER.md", "MEMORY.md"]);
  return spec.coreFiles.map((f) => f.name).filter((name) => !base.has(name));
}

export function formatAgentTypeCatalogLine(spec: AgentTypeSpec): string {
  const extra = getSpecialistExtraFiles(spec);
  const extraTag = extra.length > 0 ? ` (+${extra.join(", ")})` : "";
  const defParts: string[] = [];
  if (spec.defaults?.effort) defParts.push(`effort=${spec.defaults.effort}`);
  if (spec.defaults?.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
  const defTag = defParts.length > 0 ? ` · ${defParts.join(", ")}` : "";
  return `- ${spec.icon} \`${spec.id}\` — **${spec.label}**${extraTag}${defTag}: ${spec.description}`;
}
