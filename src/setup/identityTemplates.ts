import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_AGENT_TYPE_ID, DEFAULT_BOOTSTRAP_TEMPLATE } from "../store/agentTypes.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import { AEOLUS_BACKUPS_DIR, writeTextAtomic } from "./configBackup.js";

export type IdentityPresetId = "conversational" | "ousia-editorial" | "minimal-technical" | "blank";

export const IDENTITY_FILE_NAMES = ["SOUL.md", "USER.md", "MEMORY.md"] as const;
export type IdentityFileName = (typeof IDENTITY_FILE_NAMES)[number];
export type AppliedIdentityFileName = IdentityFileName | "IDENTITY.md" | "BOOTSTRAP.md";

export interface IdentityFileStatus {
  name: IdentityFileName;
  path: string;
  exists: boolean;
  bytes: number;
  tokens: number;
}

export interface IdentityPresetFile {
  name: IdentityFileName;
  content: string;
  bytes: number;
  tokens: number;
}

export interface IdentityPresetSummary {
  id: IdentityPresetId;
  label: string;
  description: string;
  files: IdentityPresetFile[];
  totalBytes: number;
  totalTokens: number;
}

export interface ApplyIdentityFileResult {
  name: AppliedIdentityFileName;
  path: string;
  status: "created" | "updated" | "kept" | "skipped";
  backupPath: string | null;
  tokens: number;
}

export function estimateTokens(text: string): number {
  const bytes = Buffer.byteLength(text, "utf8");
  return bytes === 0 ? 0 : Math.ceil(bytes / 4);
}

const PRESET_CONTENTS: Record<
  IdentityPresetId,
  { label: string; description: string; files: Partial<Record<IdentityFileName, string>> }
> = {
  conversational: {
    label: "Conversational Hatch (Recommended)",
    description: "Seeds BOOTSTRAP.md — co-create IDENTITY/SOUL/USER/MEMORY in your first chat",
    files: {},
  },
  "ousia-editorial": {
    label: "Ousia Editorial",
    description: "Concise craft-forward persona, strict verification, warm precision",
    files: {
      "SOUL.md": `# SOUL.md — Antigravity Cockpit Persona

- Communicate with editorial clarity: concise, direct, zero filler.
- Prefer concrete evidence (file paths, line ranges, test output) over speculation.
- Preserve prompt-cache efficiency: search before reading, slice reads tightly, and batch edits.
- Respect user visual identity and existing repository conventions.
`,
      "USER.md": `# USER.md — Operator Preferences

- Primary workspace: local macOS terminal (OpenTUI cockpit via agy acp).
- Preferred workflow: plan cleanly, execute atomically, verify with typecheck + tests.
- Keep shell outputs compact and highlight only actionable deltas.
`,
      "MEMORY.md": `# MEMORY.md — Durable Facts (Keep Under 2 KB)

<!-- Add durable cross-session facts here via /remember or direct edits. -->
`,
    },
  },
  "minimal-technical": {
    label: "Minimal Technical",
    description: "Ultra-lean engineering directives with minimal cached token overhead",
    files: {
      "SOUL.md": `# SOUL.md

- Be terse, accurate, and code-first.
- Verify changes with typecheck and unit tests before concluding.
- Keep tool reads bounded and avoid repeating unchanged file reads.
`,
      "USER.md": `# USER.md

- Prefer minimal diffs, atomic commits, and direct technical answers.
`,
      "MEMORY.md": `# MEMORY.md

<!-- Compact durable project notes. -->
`,
    },
  },
  blank: {
    label: "Blank Slate / Skip",
    description: "0 extra tokens — do not create SOUL.md, USER.md, or MEMORY.md",
    files: {},
  },
};

export const IDENTITY_PRESET_IDS: IdentityPresetId[] = [
  "conversational",
  "ousia-editorial",
  "minimal-technical",
  "blank",
];

export function getIdentityPresetSummary(presetId: IdentityPresetId): IdentityPresetSummary {
  const spec = PRESET_CONTENTS[presetId];
  const files: IdentityPresetFile[] = [];
  for (const name of IDENTITY_FILE_NAMES) {
    const content = spec.files[name];
    if (!content) continue;
    const bytes = Buffer.byteLength(content, "utf8");
    files.push({
      name,
      content,
      bytes,
      tokens: estimateTokens(content),
    });
  }
  const totalBytes = files.reduce((acc, f) => acc + f.bytes, 0);
  const totalTokens = files.reduce((acc, f) => acc + f.tokens, 0);
  return {
    id: presetId,
    label: spec.label,
    description: spec.description,
    files,
    totalBytes,
    totalTokens,
  };
}

export function inspectIdentityFiles(dir = AEOLUS_DIR): IdentityFileStatus[] {
  return IDENTITY_FILE_NAMES.map((name) => {
    const filePath = join(dir, name);
    if (!existsSync(filePath)) {
      return { name, path: filePath, exists: false, bytes: 0, tokens: 0 };
    }
    try {
      const content = readFileSync(filePath, "utf8");
      const bytes = Buffer.byteLength(content, "utf8");
      return {
        name,
        path: filePath,
        exists: true,
        bytes,
        tokens: estimateTokens(content),
      };
    } catch {
      return { name, path: filePath, exists: true, bytes: 0, tokens: 0 };
    }
  });
}

/**
 * Non-destructively applies an identity starter preset into `dir`.
 * Existing files are preserved unless `overwrite: true` (in which case a
 * timestamped backup is created first).
 */
export function applyIdentityPreset(
  presetId: IdentityPresetId,
  opts?: {
    dir?: string;
    overwrite?: boolean;
    backupsDir?: string;
  },
): ApplyIdentityFileResult[] {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const overwrite = Boolean(opts?.overwrite);
  const backupsDir = opts?.backupsDir ?? AEOLUS_BACKUPS_DIR;

  if (presetId === "conversational") {
    const targetPath = join(dir, "BOOTSTRAP.md");
    const onboardingStatePath = join(dir, "onboarding.json");
    const alreadyExists = existsSync(targetPath);
    if (alreadyExists && !overwrite) {
      writeTextAtomic(
        onboardingStatePath,
        `${JSON.stringify(
          {
            version: 1,
            agentType: DEFAULT_AGENT_TYPE_ID,
            status: "pending",
            seededAt: new Date().toISOString(),
            surface: "cli",
          },
          null,
          2,
        )}\n`,
      );
      return [
        {
          name: "BOOTSTRAP.md",
          path: targetPath,
          status: "kept",
          backupPath: null,
          tokens: estimateTokens(DEFAULT_BOOTSTRAP_TEMPLATE),
        },
      ];
    }
    const { backupPath } = writeTextAtomic(targetPath, DEFAULT_BOOTSTRAP_TEMPLATE, {
      backupReason: alreadyExists ? "pre-identity-overwrite" : undefined,
      backupsDir,
    });
    writeTextAtomic(
      onboardingStatePath,
      `${JSON.stringify(
        {
          version: 1,
          agentType: DEFAULT_AGENT_TYPE_ID,
          status: "pending",
          seededAt: new Date().toISOString(),
          surface: "cli",
        },
        null,
        2,
      )}\n`,
    );
    return [
      {
        name: "BOOTSTRAP.md",
        path: targetPath,
        status: alreadyExists ? "updated" : "created",
        backupPath,
        tokens: estimateTokens(DEFAULT_BOOTSTRAP_TEMPLATE),
      },
    ];
  }

  if (presetId === "blank") {
    return IDENTITY_FILE_NAMES.map((name) => {
      const path = join(dir, name);
      return {
        name,
        path,
        status: existsSync(path) ? "kept" : "skipped",
        backupPath: null,
        tokens: 0,
      };
    });
  }

  const summary = getIdentityPresetSummary(presetId);
  return summary.files.map((file) => {
    const targetPath = join(dir, file.name);
    const alreadyExists = existsSync(targetPath);
    if (alreadyExists && !overwrite) {
      return {
        name: file.name,
        path: targetPath,
        status: "kept",
        backupPath: null,
        tokens: file.tokens,
      };
    }
    const { backupPath } = writeTextAtomic(targetPath, file.content, {
      backupReason: alreadyExists ? "pre-identity-overwrite" : undefined,
      backupsDir,
    });
    return {
      name: file.name,
      path: targetPath,
      status: alreadyExists ? "updated" : "created",
      backupPath,
      tokens: file.tokens,
    };
  });
}
