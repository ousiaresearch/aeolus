import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const PEOPLE_FILENAME = "people.json";

export type CommitmentDirection = "owed_by_me" | "owed_to_me";
export type CommitmentStatus = "open" | "done" | "dropped";

export interface PersonCard {
  id: string;
  name: string;
  aliases: string[];
  relationship?: string;
  notes: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  lastMentionedAt: string;
}

export interface CommitmentRecord {
  id: string;
  personId: string;
  personName: string;
  text: string;
  direction: CommitmentDirection;
  dueDate?: string; // YYYY-MM-DD or freeform short label
  status: CommitmentStatus;
  createdAt: string;
  completedAt?: string;
}

export interface PeopleStoreFile {
  version: 1;
  people: PersonCard[];
  commitments: CommitmentRecord[];
  updatedAt: string;
}

export interface PeopleCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
}

export function getPeoplePath(dir = AEOLUS_DIR): string {
  return join(dir, PEOPLE_FILENAME);
}

export function loadPeopleStore(dir = AEOLUS_DIR): PeopleStoreFile {
  const path = getPeoplePath(dir);
  if (!existsSync(path)) {
    return { version: 1, people: [], commitments: [], updatedAt: new Date(0).toISOString() };
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PeopleStoreFile>;
    return {
      version: 1,
      people: Array.isArray(raw.people) ? raw.people : [],
      commitments: Array.isArray(raw.commitments) ? raw.commitments : [],
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    return { version: 1, people: [], commitments: [], updatedAt: new Date(0).toISOString() };
  }
}

export function savePeopleStore(store: PeopleStoreFile, dir = AEOLUS_DIR): void {
  const path = getPeoplePath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const payload: PeopleStoreFile = {
    version: 1,
    people: store.people,
    commitments: store.commitments,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

function cleanTextField(raw: string, maxLen = 240): { ok: true; text: string } | { ok: false; error: string } {
  const redacted = redactSecrets(raw.trim()).slice(0, maxLen);
  const sec = scanPromptSecurity(redacted);
  if (!sec.safe) {
    return { ok: false, error: `Blocked unsafe content (${sec.findings.slice(0, 2).join(", ")}).` };
  }
  const cleaned = sec.cleanedText.replace(/\s+/g, " ").trim();
  if (!cleaned) return { ok: false, error: "Text cannot be empty." };
  return { ok: true, text: cleaned };
}

export function findPerson(query: string, store: PeopleStoreFile): PersonCard | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    store.people.find((p) => p.id.toLowerCase() === q) ??
    store.people.find((p) => p.name.toLowerCase() === q) ??
    store.people.find((p) => p.aliases.some((a) => a.toLowerCase() === q)) ??
    store.people.find((p) => p.name.toLowerCase().includes(q)) ??
    null
  );
}

export function upsertPerson(
  input: {
    name: string;
    relationship?: string;
    note?: string;
    aliases?: string[];
    tags?: string[];
  },
  dir = AEOLUS_DIR,
): { ok: true; person: PersonCard; created: boolean } | { ok: false; error: string } {
  const cleanName = cleanTextField(input.name, 64);
  if (!cleanName.ok) return cleanName;

  const store = loadPeopleStore(dir);
  const nowIso = new Date().toISOString();
  const existing = findPerson(cleanName.text, store);

  let cleanRel: string | undefined;
  if (input.relationship?.trim()) {
    const r = cleanTextField(input.relationship, 80);
    if (!r.ok) return r;
    cleanRel = r.text;
  }

  let cleanNote: string | undefined;
  if (input.note?.trim()) {
    const n = cleanTextField(input.note, 280);
    if (!n.ok) return n;
    cleanNote = n.text;
  }

  if (existing) {
    if (cleanRel) existing.relationship = cleanRel;
    if (cleanNote) existing.notes = [...existing.notes, cleanNote].slice(-20);
    if (input.aliases?.length) {
      existing.aliases = Array.from(new Set([...existing.aliases, ...input.aliases.map((a) => a.trim()).filter(Boolean)]));
    }
    if (input.tags?.length) {
      existing.tags = Array.from(new Set([...existing.tags, ...input.tags.map((t) => t.toLowerCase().trim()).filter(Boolean)]));
    }
    existing.updatedAt = nowIso;
    existing.lastMentionedAt = nowIso;
    savePeopleStore(store, dir);
    return { ok: true, person: existing, created: false };
  }

  const person: PersonCard = {
    id: `ppl_${randomBytes(3).toString("hex")}`,
    name: cleanName.text,
    aliases: (input.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    ...(cleanRel ? { relationship: cleanRel } : {}),
    notes: cleanNote ? [cleanNote] : [],
    tags: (input.tags ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean),
    createdAt: nowIso,
    updatedAt: nowIso,
    lastMentionedAt: nowIso,
  };
  store.people.push(person);
  savePeopleStore(store, dir);
  return { ok: true, person, created: true };
}

export function addCommitment(
  input: {
    personQuery: string;
    text: string;
    direction?: CommitmentDirection;
    dueDate?: string;
  },
  dir = AEOLUS_DIR,
): { ok: true; commitment: CommitmentRecord } | { ok: false; error: string } {
  const cleanTxt = cleanTextField(input.text, 240);
  if (!cleanTxt.ok) return cleanTxt;

  const store = loadPeopleStore(dir);
  let person = findPerson(input.personQuery, store);
  const nowIso = new Date().toISOString();
  if (!person) {
    const created = upsertPerson({ name: input.personQuery }, dir);
    if (!created.ok) return created;
    const reloaded = loadPeopleStore(dir);
    person = findPerson(created.person.id, reloaded)!;
    store.people = reloaded.people;
  } else {
    person.lastMentionedAt = nowIso;
    person.updatedAt = nowIso;
  }

  const commitment: CommitmentRecord = {
    id: `cm_${randomBytes(3).toString("hex")}`,
    personId: person.id,
    personName: person.name,
    text: cleanTxt.text,
    direction: input.direction ?? "owed_by_me",
    ...(input.dueDate?.trim() ? { dueDate: input.dueDate.trim().slice(0, 32) } : {}),
    status: "open",
    createdAt: nowIso,
  };
  store.commitments.unshift(commitment);
  store.commitments = store.commitments.slice(0, 100);
  savePeopleStore(store, dir);
  return { ok: true, commitment };
}

export function completeCommitment(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
): { ok: true; commitment: CommitmentRecord } | { ok: false; error: string } {
  const key = idOrPrefix.trim().toLowerCase();
  const store = loadPeopleStore(dir);
  const found =
    store.commitments.find((c) => c.id.toLowerCase() === key) ??
    store.commitments.find((c) => c.id.toLowerCase().startsWith(key));
  if (!found) return { ok: false, error: `Commitment "${idOrPrefix}" not found.` };
  found.status = "done";
  found.completedAt = new Date().toISOString();
  savePeopleStore(store, dir);
  return { ok: true, commitment: found };
}

export function removePerson(query: string, dir = AEOLUS_DIR): boolean {
  const store = loadPeopleStore(dir);
  const target = findPerson(query, store);
  if (!target) return false;
  store.people = store.people.filter((p) => p.id !== target.id);
  store.commitments = store.commitments.filter((c) => c.personId !== target.id);
  savePeopleStore(store, dir);
  return true;
}

export function listOpenCommitments(dir = AEOLUS_DIR): CommitmentRecord[] {
  return loadPeopleStore(dir).commitments.filter((c) => c.status === "open");
}

/**
 * Formats all people & open commitments as clean markdown so Deep Recall can index them cleanly.
 */
export function renderPeopleGraphForRecall(dir = AEOLUS_DIR): string | null {
  const store = loadPeopleStore(dir);
  if (store.people.length === 0 && store.commitments.length === 0) return null;

  const lines = ["# People & Commitments Continuity Graph"];
  for (const p of store.people) {
    const rel = p.relationship ? ` (${p.relationship})` : "";
    const aliases = p.aliases.length > 0 ? ` [aka ${p.aliases.join(", ")}]` : "";
    lines.push(`\n## ${p.name}${rel}${aliases}`);
    for (const n of p.notes) {
      lines.push(`- Note: ${n}`);
    }
    const open = store.commitments.filter((c) => c.personId === p.id && c.status === "open");
    for (const c of open) {
      const dirLabel = c.direction === "owed_by_me" ? "I promised" : "Waiting on them";
      const due = c.dueDate ? ` (by ${c.dueDate})` : "";
      lines.push(`- Open commitment (${dirLabel}${due}): ${c.text}`);
    }
  }
  return lines.join("\n");
}

export function formatPeopleOverview(dir = AEOLUS_DIR): string {
  const store = loadPeopleStore(dir);
  const open = store.commitments.filter((c) => c.status === "open");
  if (store.people.length === 0 && open.length === 0) {
    return [
      "👥 **People & Commitments Continuity Graph**",
      "No people or commitments tracked yet.",
      "",
      "Examples:",
      "• `/people add Sarah --rel Playtester --note Prefers controller feel notes`",
      "• `/people promise Sarah Send Godot demo build --by Friday`",
      "• `/people waiting Alex Feedback on shader pass`",
      "• `/people done <id>` | `/people show <name>`",
    ].join("\n");
  }

  const lines = [`👥 **People & Commitments (${store.people.length} people · ${open.length} open)**`];
  if (open.length > 0) {
    lines.push("", "**Open Commitments:**");
    for (const c of open.slice(0, 8)) {
      const arrow = c.direction === "owed_by_me" ? "→" : "←";
      const due = c.dueDate ? ` _(by ${c.dueDate})_` : "";
      lines.push(`• [\`${c.id}\`] ${arrow} **${c.personName}**: ${c.text}${due}`);
    }
  }
  if (store.people.length > 0) {
    lines.push("", "**People Cards:**");
    for (const p of store.people.slice(0, 10)) {
      const rel = p.relationship ? ` · ${p.relationship}` : "";
      const lastNote = p.notes[p.notes.length - 1];
      lines.push(`• **${p.name}**${rel}${lastNote ? ` — ${lastNote.slice(0, 80)}` : ""}`);
    }
  }
  return lines.join("\n");
}

export function applyPeopleCommand(
  rawArg: string,
  opts?: { dir?: string },
): PeopleCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArg.trim();

  if (!trimmed || trimmed === "list" || trimmed === "ls" || trimmed === "help") {
    return { ok: true, message: formatPeopleOverview(dir) };
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (sub === "add" || sub === "upsert") {
    if (!rest) {
      return { ok: false, message: "Usage: `/people add <Name> [--rel <role>] [--note <context>]`" };
    }
    let work = rest;
    let relationship: string | undefined;
    let note: string | undefined;
    const relMatch = work.match(/\s--rel(?:=|\s+)([^\n]+?)(?=\s--note|\s*$)/i);
    if (relMatch) {
      relationship = relMatch[1]?.trim();
      work = work.replace(relMatch[0], "");
    }
    const noteMatch = work.match(/\s--note(?:=|\s+)([\s\S]+)$/i);
    if (noteMatch) {
      note = noteMatch[1]?.trim();
      work = work.replace(noteMatch[0], "");
    }
    const res = upsertPerson({ name: work.trim(), relationship, note }, dir);
    return res.ok
      ? {
          ok: true,
          mutated: true,
          message: `👥 ${res.created ? "Added" : "Updated"} **${res.person.name}** [\`${res.person.id}\`]${res.person.relationship ? ` (${res.person.relationship})` : ""}.`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "note") {
    const sp = rest.indexOf(" ");
    if (sp === -1) return { ok: false, message: "Usage: `/people note <Name> <context note>`" };
    const name = rest.slice(0, sp).trim();
    const note = rest.slice(sp + 1).trim();
    const res = upsertPerson({ name, note }, dir);
    return res.ok
      ? { ok: true, mutated: true, message: `📝 Added note to **${res.person.name}**.` }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "promise" || sub === "owed" || sub === "waiting") {
    const sp = rest.indexOf(" ");
    if (sp === -1) {
      return { ok: false, message: `Usage: \`/people ${sub} <Name> <commitment text> [--by <date>]\`` };
    }
    const personQuery = rest.slice(0, sp).trim();
    let body = rest.slice(sp + 1).trim();
    let dueDate: string | undefined;
    const byMatch = body.match(/\s--by(?:=|\s+)([^\n]+)$/i);
    if (byMatch) {
      dueDate = byMatch[1]?.trim();
      body = body.replace(byMatch[0], "").trim();
    }
    const direction: CommitmentDirection = sub === "waiting" ? "owed_to_me" : "owed_by_me";
    const res = addCommitment({ personQuery, text: body, direction, dueDate }, dir);
    return res.ok
      ? {
          ok: true,
          mutated: true,
          message: `🤝 Logged commitment [\`${res.commitment.id}\`] ${direction === "owed_by_me" ? "to" : "from"} **${res.commitment.personName}**: ${res.commitment.text}${res.commitment.dueDate ? ` (by ${res.commitment.dueDate})` : ""}.`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "done" || sub === "complete") {
    if (!rest) return { ok: false, message: "Usage: `/people done <commitment-id>`" };
    const res = completeCommitment(rest, dir);
    return res.ok
      ? { ok: true, mutated: true, message: `✅ Completed commitment [\`${res.commitment.id}\`] (${res.commitment.personName}).` }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "rm" || sub === "delete") {
    if (!rest) return { ok: false, message: "Usage: `/people rm <Name|id>`" };
    const removed = removePerson(rest, dir);
    return removed
      ? { ok: true, mutated: true, message: `🗑 Removed "${rest}" and associated commitments.` }
      : { ok: false, message: `No person found matching "${rest}".` };
  }

  const query = sub === "show" || sub === "inspect" ? rest : trimmed;
  const store = loadPeopleStore(dir);
  const person = findPerson(query, store);
  if (!person) {
    return { ok: false, message: `No person found matching "${query}". Use \`/people add ${query}\` to create a card.` };
  }
  const open = store.commitments.filter((c) => c.personId === person.id && c.status === "open");
  const lines = [
    `👥 **${person.name}** [\`${person.id}\`]${person.relationship ? ` — ${person.relationship}` : ""}`,
  ];
  if (person.notes.length > 0) {
    lines.push("", "**Notes:**", ...person.notes.slice(-6).map((n) => `• ${n}`));
  }
  if (open.length > 0) {
    lines.push(
      "",
      "**Open Commitments:**",
      ...open.map(
        (c) =>
          `• [\`${c.id}\`] ${c.direction === "owed_by_me" ? "→" : "←"} ${c.text}${c.dueDate ? ` (by ${c.dueDate})` : ""}`,
      ),
    );
  }
  return { ok: true, message: lines.join("\n") };
}
