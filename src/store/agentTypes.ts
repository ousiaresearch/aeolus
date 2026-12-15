import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export const MAX_IDENTITY_BYTES = 768;
export const MAX_SOUL_BYTES = 2048;
export const MAX_USER_BYTES = 1536;
export const MAX_MEMORY_BYTES = 2048;
export const MAX_BOOTSTRAP_BYTES = 2600;

export const DEFAULT_AGENT_TYPE_ID = "default";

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
  label: string;
  description: string;
  coreFiles: readonly CoreFileSpec[];
  /** Warm, in-character first-breath prompt written to BOOTSTRAP.md until hatched or skipped. */
  bootstrapTemplate: string;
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

const DEFAULT_AGENT_TYPE: AgentTypeSpec = {
  id: DEFAULT_AGENT_TYPE_ID,
  label: "Default (OpenClaw-style)",
  description: "General personal collaborator with IDENTITY.md, SOUL.md, USER.md, and MEMORY.md",
  coreFiles: DEFAULT_CORE_FILES,
  bootstrapTemplate: DEFAULT_BOOTSTRAP_TEMPLATE,
};

const agentTypeRegistry = new Map<string, AgentTypeSpec>([
  [DEFAULT_AGENT_TYPE.id, DEFAULT_AGENT_TYPE],
]);

/**
 * Registers or overrides an agent type specification so specialized agent types
 * can declare their own core file sets and first-breath bootstrap templates.
 */
export function registerAgentType(spec: AgentTypeSpec): void {
  const id = spec.id.trim().toLowerCase();
  if (!id || !/^[a-z0-9][a-z0-9._-]{0,31}$/.test(id)) {
    throw new Error(`Invalid agent type id "${spec.id}"`);
  }
  agentTypeRegistry.set(id, { ...spec, id });
}

export function getAgentTypeSpec(agentTypeId?: string | null): AgentTypeSpec {
  const normalized = agentTypeId?.trim().toLowerCase();
  if (normalized && agentTypeRegistry.has(normalized)) {
    return agentTypeRegistry.get(normalized)!;
  }
  return DEFAULT_AGENT_TYPE;
}

export function listAgentTypes(): AgentTypeSpec[] {
  return Array.from(agentTypeRegistry.values());
}

/**
 * Resolves the active agent type for an Aeolus profile directory by checking
 * `onboarding.json` first and falling back to `"default"`.
 */
export function resolveAgentTypeForDir(dir = AEOLUS_DIR): AgentTypeSpec {
  const onboardingPath = join(dir, "onboarding.json");
  if (existsSync(onboardingPath)) {
    try {
      const parsed = JSON.parse(readFileSync(onboardingPath, "utf8")) as {
        agentType?: unknown;
      };
      if (typeof parsed.agentType === "string" && parsed.agentType.trim()) {
        return getAgentTypeSpec(parsed.agentType);
      }
    } catch {
      // Malformed onboarding.json falls back cleanly to default agent type
    }
  }
  return DEFAULT_AGENT_TYPE;
}
