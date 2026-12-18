import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "./discovery.js";
import { isContainedInDir, scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const CHEMISTRY_FILE_NAME = "CHEMISTRY.md";
export const MAX_CHEMISTRY_BYTES = 2048;

export type ChemistrySection = "rhythms" | "taste" | "boundaries" | "dream";

const SECTION_HEADINGS: Record<ChemistrySection, string> = {
  rhythms: "## Rhythms & Surfaces",
  taste: "## Sparring & Taste",
  boundaries: "## Explicit Boundaries",
  dream: "## Learned Lessons (Dream)",
};

const CHEMISTRY_HEADER =
  "# CHEMISTRY.md — Working Chemistry & Boundaries (Keep Under 2 KB)";

export function getChemistryPath(dir = AEOLUS_DIR): string {
  return join(dir, CHEMISTRY_FILE_NAME);
}

export function readChemistryText(dir = AEOLUS_DIR): string {
  const filePath = getChemistryPath(dir);
  if (!existsSync(filePath)) return "";
  const containment = isContainedInDir(filePath, dir);
  if (!containment.ok) return "";
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

interface ParsedChemistry {
  headerLines: string[];
  sections: Record<ChemistrySection, string[]>;
  extraLines: string[];
}

function parseChemistryMarkdown(raw: string): ParsedChemistry {
  const sections: Record<ChemistrySection, string[]> = {
    rhythms: [],
    taste: [],
    boundaries: [],
    dream: [],
  };
  const headerLines: string[] = [];
  const extraLines: string[] = [];
  let current: ChemistrySection | "header" | "extra" = "header";

  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+Rhythms\b/i.test(trimmed)) {
      current = "rhythms";
      continue;
    }
    if (/^##\s+Sparring\b/i.test(trimmed) || /^##\s+Taste\b/i.test(trimmed)) {
      current = "taste";
      continue;
    }
    if (/^##\s+Explicit Boundaries\b/i.test(trimmed) || /^##\s+Boundaries\b/i.test(trimmed)) {
      current = "boundaries";
      continue;
    }
    if (/^##\s+Learned Lessons\b/i.test(trimmed)) {
      current = "dream";
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      current = "extra";
      extraLines.push(line);
      continue;
    }

    if (current === "header") {
      if (trimmed) headerLines.push(line);
    } else if (current === "extra") {
      extraLines.push(line);
    } else if (trimmed.startsWith("- ")) {
      sections[current].push(trimmed);
    }
  }

  return { headerLines, sections, extraLines };
}

function serializeChemistry(parsed: ParsedChemistry): string {
  const blocks: string[] = [];
  const header = parsed.headerLines.length > 0 ? parsed.headerLines.join("\n").trim() : CHEMISTRY_HEADER;
  blocks.push(header);

  const order: ChemistrySection[] = ["rhythms", "taste", "boundaries", "dream"];
  for (const sec of order) {
    const items = parsed.sections[sec];
    if (items.length > 0) {
      blocks.push(`${SECTION_HEADINGS[sec]}\n${items.join("\n")}`);
    }
  }

  const extra = parsed.extraLines.join("\n").trim();
  if (extra) blocks.push(extra);

  return `${blocks.join("\n\n").trimEnd()}\n`;
}

function normalizeEntry(text: string): string {
  return text
    .toLowerCase()
    .replace(/^-\s*/, "")
    .replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/g, "")
    .replace(/^\(dream\)\s*/i, "")
    .replace(/[^a-z0-9\s/._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isDuplicateEntry(candidate: string, existing: string[]): boolean {
  const norm = normalizeEntry(candidate);
  if (!norm) return true;
  return existing.some((line) => {
    const en = normalizeEntry(line);
    if (!en) return false;
    if (en === norm) return true;
    if (en.length >= 14 && norm.length >= 14 && (en.includes(norm) || norm.includes(en))) {
      return true;
    }
    return false;
  });
}

export interface AppendChemistryResult {
  ok: boolean;
  added: boolean;
  duplicate?: boolean;
  blocked?: string;
  bytes: number;
  maxBytes: number;
  trimmedDreamCount: number;
  backupPath: string | null;
  message: string;
}

/**
 * Atomically appends a relational/craft preference or boundary to CHEMISTRY.md
 * with secret redaction, prompt-injection scanning, and a hard 2 KB budget
 * (trims oldest dream lessons first; never trims user-entered explicit boundaries).
 */
export function appendChemistryEntry(
  rawText: string,
  opts?: {
    section?: ChemistrySection;
    source?: "user" | "dream";
    dir?: string;
    backupsDir?: string;
    now?: Date;
    maxBytes?: number;
  },
): AppendChemistryResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const maxBytes = opts?.maxBytes ?? MAX_CHEMISTRY_BYTES;
  const now = opts?.now ?? new Date();
  const section: ChemistrySection = opts?.section ?? (opts?.source === "dream" ? "dream" : "taste");
  const source = opts?.source ?? (section === "dream" ? "dream" : "user");

  const cleaned = redactSecrets(rawText.replace(/\s+/g, " ").trim()).slice(0, 220);
  if (!cleaned || cleaned.length < 4) {
    return {
      ok: false,
      added: false,
      bytes: 0,
      maxBytes,
      trimmedDreamCount: 0,
      backupPath: null,
      message: "Chemistry note is empty or too short.",
    };
  }

  const scan = scanPromptSecurity(cleaned);
  if (!scan.safe) {
    return {
      ok: false,
      added: false,
      blocked: scan.findings.join(", "),
      bytes: 0,
      maxBytes,
      trimmedDreamCount: 0,
      backupPath: null,
      message: `Blocked chemistry note by security scanner (${scan.findings.join(", ")}).`,
    };
  }

  const safeText = scan.cleanedText.trim();
  const existingRaw = readChemistryText(dir);
  const parsed = parseChemistryMarkdown(existingRaw);
  const allExisting = [
    ...parsed.sections.rhythms,
    ...parsed.sections.taste,
    ...parsed.sections.boundaries,
    ...parsed.sections.dream,
  ];

  if (isDuplicateEntry(safeText, allExisting)) {
    const bytes = Buffer.byteLength(existingRaw, "utf8");
    return {
      ok: true,
      added: false,
      duplicate: true,
      bytes,
      maxBytes,
      trimmedDreamCount: 0,
      backupPath: null,
      message: `Already captured in CHEMISTRY.md (${bytes}B / ${maxBytes}B).`,
    };
  }

  const dateTag = now.toISOString().slice(0, 10);
  const bullet =
    source === "dream"
      ? `- [${dateTag}] (dream) ${safeText}`
      : `- [${dateTag}] ${safeText}`;
  parsed.sections[section].push(bullet);

  // Enforce hard byte ceiling: trim oldest dream entries first, then oldest taste/rhythms (never user boundaries)
  let trimmedDreamCount = 0;
  let nextContent = serializeChemistry(parsed);
  while (Buffer.byteLength(nextContent, "utf8") > maxBytes) {
    if (parsed.sections.dream.length > (section === "dream" ? 1 : 0)) {
      parsed.sections.dream.shift();
      trimmedDreamCount++;
    } else if (parsed.sections.taste.length > (section === "taste" ? 1 : 0)) {
      parsed.sections.taste.shift();
    } else if (parsed.sections.rhythms.length > (section === "rhythms" ? 1 : 0)) {
      parsed.sections.rhythms.shift();
    } else {
      break;
    }
    nextContent = serializeChemistry(parsed);
  }

  mkdirSync(dir, { recursive: true });
  const filePath = getChemistryPath(dir);
  const writeRes = writeTextAtomic(filePath, nextContent, {
    backupReason: source === "dream" ? "pre-dream-chemistry" : "chemistry-edit",
    backupsDir: opts?.backupsDir,
    now,
  });
  const bytes = Buffer.byteLength(nextContent, "utf8");
  return {
    ok: true,
    added: true,
    bytes,
    maxBytes,
    trimmedDreamCount,
    backupPath: writeRes.backupPath,
    message: `Saved to CHEMISTRY.md (${SECTION_HEADINGS[section].replace(/^##\s+/, "")} · ${bytes}B / ${maxBytes}B).`,
  };
}

export function clearDreamChemistryLessons(
  dir = AEOLUS_DIR,
  opts?: { backupsDir?: string; now?: Date },
): { ok: boolean; removed: number; message: string } {
  const existingRaw = readChemistryText(dir);
  if (!existingRaw.trim()) {
    return { ok: true, removed: 0, message: "CHEMISTRY.md is empty." };
  }
  const parsed = parseChemistryMarkdown(existingRaw);
  const removed = parsed.sections.dream.length;
  if (removed === 0) {
    return { ok: true, removed: 0, message: "No dream-added lessons found in CHEMISTRY.md." };
  }
  parsed.sections.dream = [];
  const nextContent = serializeChemistry(parsed);
  writeTextAtomic(getChemistryPath(dir), nextContent, {
    backupReason: "chemistry-clear-dream",
    backupsDir: opts?.backupsDir,
    now: opts?.now,
  });
  return {
    ok: true,
    removed,
    message: `Cleared ${removed} dream-added lesson(s) from CHEMISTRY.md (manual entries preserved).`,
  };
}

/**
 * Extracts up to `maxItems` compact cues (explicit boundaries first, then taste/dream lessons)
 * for proactive companion check-in prompts.
 */
export function readChemistryCues(dir = AEOLUS_DIR, maxItems = 5): string[] {
  const raw = readChemistryText(dir);
  if (!raw.trim()) return [];
  const parsed = parseChemistryMarkdown(raw);
  const ordered = [
    ...parsed.sections.boundaries,
    ...parsed.sections.rhythms,
    ...parsed.sections.taste,
    ...parsed.sections.dream.slice(-3),
  ];
  return ordered
    .map((line) => line.replace(/^-\s*/, "").trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

export function applyChemistryCommand(
  argsText: string,
  opts?: { dir?: string; now?: Date },
): { ok: boolean; message: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = argsText.trim();
  if (!trimmed || trimmed.toLowerCase() === "show" || trimmed.toLowerCase() === "status") {
    const content = readChemistryText(dir).trim();
    if (!content) {
      return {
        ok: true,
        message: [
          "◈ **CHEMISTRY.md** — empty _(working chemistry, rhythms, taste & explicit boundaries live here separately from MEMORY.md)_.",
          "Try `/chemistry boundary <rule>`, `/chemistry taste <pref>`, `/chemistry rhythm <habit>`, or `/chemistry add <note>`.",
        ].join("\n"),
      };
    }
    const bytes = Buffer.byteLength(content, "utf8");
    return {
      ok: true,
      message: `${content}\n\n_${bytes}B / ${MAX_CHEMISTRY_BYTES}B · \`/chemistry boundary <rule>\` · \`/chemistry taste <pref>\` · \`/chemistry clear-dream\`_`,
    };
  }

  const match = trimmed.match(/^(\S+)(?:\s+([\s\S]+))?$/);
  const sub = (match?.[1] ?? "").toLowerCase();
  const rest = (match?.[2] ?? "").trim();

  if (sub === "clear-dream" || sub === "cleardream") {
    const res = clearDreamChemistryLessons(dir, { now: opts?.now });
    return { ok: res.ok, message: res.message };
  }
  if (sub === "boundary" || sub === "boundaries" || sub === "rule") {
    if (!rest) return { ok: false, message: "Usage: /chemistry boundary <explicit rule or boundary>" };
    const res = appendChemistryEntry(rest, { section: "boundaries", source: "user", dir, now: opts?.now });
    return { ok: res.ok, message: res.message };
  }
  if (sub === "rhythm" || sub === "rhythms") {
    if (!rest) return { ok: false, message: "Usage: /chemistry rhythm <schedule or surface rhythm>" };
    const res = appendChemistryEntry(rest, { section: "rhythms", source: "user", dir, now: opts?.now });
    return { ok: res.ok, message: res.message };
  }
  if (sub === "taste" || sub === "sparring" || sub === "add") {
    const body = rest || (sub === "add" ? "" : trimmed);
    if (!body) return { ok: false, message: "Usage: /chemistry add <working preference or sparring note>" };
    const res = appendChemistryEntry(body, { section: "taste", source: "user", dir, now: opts?.now });
    return { ok: res.ok, message: res.message };
  }

  // Shorthand: `/chemistry Don't mirror my active projects as surprises`
  const res = appendChemistryEntry(trimmed, { section: "taste", source: "user", dir, now: opts?.now });
  return { ok: res.ok, message: res.message };
}
