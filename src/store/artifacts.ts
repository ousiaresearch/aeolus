import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export type ArtifactReviewStatus = "pending" | "approved" | "changes_requested";

export interface ArtifactComment {
  id: string;
  /** 1-based inclusive line number; 0 means a general / whole-artifact comment. */
  startLine: number;
  /** 1-based inclusive end line number; 0 means general comment. */
  endLine: number;
  text: string;
  createdAt: number;
}

export interface ArtifactMetadataFile {
  summary?: string;
  updatedAt?: string;
  userFacing?: boolean;
  requestFeedback?: boolean;
  artifactType?: string;
}

export interface ArtifactSummary {
  name: string;
  title: string;
  path: string;
  summary: string;
  updatedAtMs: number;
  lineCount: number;
  sizeBytes: number;
  userFacing: boolean;
  requestFeedback: boolean;
  artifactType?: string;
  status: ArtifactReviewStatus;
  commentCount: number;
}

export interface ArtifactDocument extends ArtifactSummary {
  content: string;
  lines: string[];
  comments: ArtifactComment[];
}

export interface ArtifactStoreOptions {
  brainDir?: string;
  reviewsDir?: string;
}

interface PersistedArtifactReviewEntry {
  status: ArtifactReviewStatus;
  updatedAt: number;
  comments: ArtifactComment[];
}

type PersistedSessionReviews = Record<string, PersistedArtifactReviewEntry>;

export function resolveBrainDir(override?: string): string {
  if (override && override.trim()) return override.trim();
  if (process.env.AEOLUS_BRAIN_DIR?.trim()) return process.env.AEOLUS_BRAIN_DIR.trim();
  return join(homedir(), ".gemini", "antigravity-cli", "brain");
}

function resolveReviewsDir(override?: string): string {
  if (override && override.trim()) return override.trim();
  if (process.env.AEOLUS_ARTIFACT_REVIEWS_DIR?.trim()) {
    return process.env.AEOLUS_ARTIFACT_REVIEWS_DIR.trim();
  }
  return join(AEOLUS_DIR, "artifact-reviews");
}

function sanitizeSessionId(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128);
}

function isSafeArtifactFilename(name: string): boolean {
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) return false;
  if (name.startsWith(".")) return false;
  return basename(name) === name;
}

function reviewsPathForSession(sessionId: string, opts?: ArtifactStoreOptions): string {
  return join(resolveReviewsDir(opts?.reviewsDir), `${sanitizeSessionId(sessionId)}.json`);
}

function loadSessionReviews(sessionId: string, opts?: ArtifactStoreOptions): PersistedSessionReviews {
  if (!sessionId) return {};
  const filePath = reviewsPathForSession(sessionId, opts);
  try {
    if (!existsSync(filePath)) return {};
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as PersistedSessionReviews;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveSessionReviews(
  sessionId: string,
  reviews: PersistedSessionReviews,
  opts?: ArtifactStoreOptions,
): void {
  if (!sessionId) return;
  const dir = resolveReviewsDir(opts?.reviewsDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(reviewsPathForSession(sessionId, opts), JSON.stringify(reviews, null, 2), "utf8");
}

function parseArtifactMetadata(mdPath: string): ArtifactMetadataFile {
  const metaPath = `${mdPath}.metadata.json`;
  try {
    if (!existsSync(metaPath)) return {};
    const raw = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
    return {
      summary:
        typeof raw.summary === "string"
          ? raw.summary
          : typeof raw.Summary === "string"
            ? raw.Summary
            : undefined,
      updatedAt:
        typeof raw.updatedAt === "string"
          ? raw.updatedAt
          : typeof raw.UpdatedAt === "string"
            ? raw.UpdatedAt
            : undefined,
      userFacing:
        typeof raw.userFacing === "boolean"
          ? raw.userFacing
          : typeof raw.UserFacing === "boolean"
            ? raw.UserFacing
            : undefined,
      requestFeedback:
        typeof raw.requestFeedback === "boolean"
          ? raw.requestFeedback
          : typeof raw.RequestFeedback === "boolean"
            ? raw.RequestFeedback
            : undefined,
      artifactType:
        typeof raw.artifactType === "string"
          ? raw.artifactType
          : typeof raw.ArtifactType === "string"
            ? raw.ArtifactType
            : undefined,
    };
  } catch {
    return {};
  }
}

function extractTitle(content: string, fallbackName: string): string {
  for (const line of content.split("\n").slice(0, 20)) {
    const m = line.match(/^\s*#\s+(.+?)\s*$/);
    if (m?.[1]) return m[1].trim().slice(0, 120);
  }
  return fallbackName.replace(/\.md$/i, "").replace(/[_-]+/g, " ");
}

function extractFallbackSummary(content: string): string {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("```") && !l.startsWith("---"));
  return (lines[0] ?? "").slice(0, 180);
}

/**
 * Lists markdown artifacts created inside `<brainDir>/<sessionId>/` (newest first),
 * enriched with `.metadata.json` sidecars and persisted Aeolus review comments/status.
 */
export function listSessionArtifacts(
  sessionId: string | null | undefined,
  opts?: ArtifactStoreOptions,
): ArtifactSummary[] {
  if (!sessionId || !sessionId.trim()) return [];
  const safeSid = sessionId.trim();
  if (safeSid.includes("..") || safeSid.includes("/") || safeSid.includes("\\")) return [];
  const dir = join(resolveBrainDir(opts?.brainDir), safeSid);
  if (!existsSync(dir)) return [];

  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }

  const reviews = loadSessionReviews(safeSid, opts);
  const out: ArtifactSummary[] = [];

  for (const entry of entries) {
    if (!isSafeArtifactFilename(entry)) continue;
    if (!entry.toLowerCase().endsWith(".md")) continue;
    const fullPath = join(dir, entry);
    try {
      const st = statSync(fullPath);
      if (!st.isFile()) continue;
      const content = readFileSync(fullPath, "utf8");
      const meta = parseArtifactMetadata(fullPath);
      const parsedTs = meta.updatedAt ? Date.parse(meta.updatedAt) : Number.NaN;
      const updatedAtMs = Number.isFinite(parsedTs) ? parsedTs : st.mtimeMs;
      const rev = reviews[entry];
      out.push({
        name: entry,
        title: extractTitle(content, entry),
        path: fullPath,
        summary: (meta.summary?.trim() || extractFallbackSummary(content)).slice(0, 260),
        updatedAtMs,
        lineCount: content.length === 0 ? 0 : content.split("\n").length,
        sizeBytes: st.size,
        userFacing: meta.userFacing ?? true,
        requestFeedback: meta.requestFeedback ?? false,
        artifactType: meta.artifactType,
        status: rev?.status ?? "pending",
        commentCount: rev?.comments?.length ?? 0,
      });
    } catch {
      // skip unreadable entry
    }
  }

  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.name.localeCompare(b.name));
  return out;
}

/**
 * Reads a specific artifact by filename (or matches by title/stem prefix) with full content and comments.
 */
export function readSessionArtifact(
  sessionId: string | null | undefined,
  nameOrQuery: string,
  opts?: ArtifactStoreOptions,
): ArtifactDocument | null {
  if (!sessionId || !sessionId.trim()) return null;
  const list = listSessionArtifacts(sessionId, opts);
  if (list.length === 0) return null;

  const q = nameOrQuery.trim().toLowerCase();
  const match =
    list.find((a) => a.name.toLowerCase() === q) ??
    list.find((a) => a.name.toLowerCase() === `${q}.md`) ??
    list.find((a) => a.name.toLowerCase().includes(q) || a.title.toLowerCase().includes(q));
  if (!match) return null;

  try {
    const content = readFileSync(match.path, "utf8");
    const reviews = loadSessionReviews(sessionId.trim(), opts);
    const rev = reviews[match.name];
    return {
      ...match,
      content,
      lines: content.split("\n"),
      status: rev?.status ?? "pending",
      comments: rev?.comments ? [...rev.comments] : [],
      commentCount: rev?.comments?.length ?? 0,
    };
  } catch {
    return null;
  }
}

export function addArtifactComment(
  sessionId: string,
  artifactName: string,
  input: { startLine?: number; endLine?: number; text: string },
  opts?: ArtifactStoreOptions,
): ArtifactComment | null {
  const cleanText = input.text.trim();
  if (!sessionId.trim() || !isSafeArtifactFilename(artifactName) || !cleanText) return null;

  const rawStart = Math.max(0, Math.floor(input.startLine ?? 0));
  const rawEnd = Math.max(0, Math.floor(input.endLine ?? rawStart));
  const startLine = rawStart === 0 ? 0 : Math.min(rawStart, rawEnd || rawStart);
  const endLine = rawStart === 0 ? 0 : Math.max(rawStart, rawEnd || rawStart);

  const reviews = loadSessionReviews(sessionId.trim(), opts);
  const entry: PersistedArtifactReviewEntry = reviews[artifactName] ?? {
    status: "pending",
    updatedAt: Date.now(),
    comments: [],
  };
  const comment: ArtifactComment = {
    id: `c_${randomBytes(4).toString("hex")}`,
    startLine,
    endLine,
    text: cleanText,
    createdAt: Date.now(),
  };
  entry.comments = [...entry.comments, comment];
  entry.updatedAt = Date.now();
  reviews[artifactName] = entry;
  saveSessionReviews(sessionId.trim(), reviews, opts);
  return comment;
}

export function removeArtifactComment(
  sessionId: string,
  artifactName: string,
  commentId: string,
  opts?: ArtifactStoreOptions,
): boolean {
  if (!sessionId.trim() || !isSafeArtifactFilename(artifactName)) return false;
  const reviews = loadSessionReviews(sessionId.trim(), opts);
  const entry = reviews[artifactName];
  if (!entry) return false;
  const before = entry.comments.length;
  entry.comments = entry.comments.filter((c) => c.id !== commentId);
  if (entry.comments.length === before) return false;
  entry.updatedAt = Date.now();
  reviews[artifactName] = entry;
  saveSessionReviews(sessionId.trim(), reviews, opts);
  return true;
}

export function clearArtifactComments(
  sessionId: string,
  artifactName: string,
  opts?: ArtifactStoreOptions,
): number {
  if (!sessionId.trim() || !isSafeArtifactFilename(artifactName)) return 0;
  const reviews = loadSessionReviews(sessionId.trim(), opts);
  const entry = reviews[artifactName];
  if (!entry || entry.comments.length === 0) return 0;
  const count = entry.comments.length;
  entry.comments = [];
  entry.updatedAt = Date.now();
  reviews[artifactName] = entry;
  saveSessionReviews(sessionId.trim(), reviews, opts);
  return count;
}

export function markArtifactReviewStatus(
  sessionId: string,
  artifactName: string,
  status: ArtifactReviewStatus,
  opts?: ArtifactStoreOptions,
): void {
  if (!sessionId.trim() || !isSafeArtifactFilename(artifactName)) return;
  const reviews = loadSessionReviews(sessionId.trim(), opts);
  const entry: PersistedArtifactReviewEntry = reviews[artifactName] ?? {
    status,
    updatedAt: Date.now(),
    comments: [],
  };
  entry.status = status;
  entry.updatedAt = Date.now();
  reviews[artifactName] = entry;
  saveSessionReviews(sessionId.trim(), reviews, opts);
}

export function formatArtifactLineRef(startLine: number, endLine: number): string {
  if (startLine <= 0) return "General";
  if (endLine <= startLine) return `L${startLine}`;
  return `L${startLine}-L${endLine}`;
}

export function formatArtifactApprovalPrompt(
  artifact: Pick<ArtifactSummary, "name" | "title" | "path">,
  note?: string,
): string {
  const lines = [
    `[Artifact Review — APPROVED] ${artifact.name} (${artifact.title})`,
    `Artifact path: ${artifact.path}`,
    "Status: Approved. Please proceed with executing this artifact/plan.",
  ];
  if (note && note.trim()) {
    lines.push(`Additional note: ${note.trim()}`);
  }
  return lines.join("\n");
}

export function formatArtifactCommentsPrompt(
  artifact: Pick<ArtifactDocument, "name" | "title" | "path" | "lines">,
  comments: ArtifactComment[],
  overallNote?: string,
): string {
  const header = [
    `[Artifact Review — CHANGES REQUESTED] ${artifact.name} (${artifact.title})`,
    `Artifact path: ${artifact.path}`,
    "Please address the following review comments and update the artifact before proceeding:",
  ];
  const sorted = [...comments].sort(
    (a, b) => a.startLine - b.startLine || a.createdAt - b.createdAt,
  );
  for (const c of sorted) {
    const ref = formatArtifactLineRef(c.startLine, c.endLine);
    let excerpt = "";
    if (c.startLine > 0 && artifact.lines[c.startLine - 1] !== undefined) {
      const raw = artifact.lines[c.startLine - 1]!.trim();
      if (raw) {
        excerpt = ` (\`${raw.slice(0, 72)}${raw.length > 72 ? "…" : ""}\`)`;
      }
    }
    header.push(`- ${ref}${excerpt}: ${c.text}`);
  }
  if (overallNote && overallNote.trim()) {
    header.push(`- Overall: ${overallNote.trim()}`);
  }
  return header.join("\n");
}

export interface DiffReviewComment {
  id: string;
  filePath: string;
  text: string;
  createdAt: number;
}

export function formatDiffCommentsPrompt(
  baseLabel: string,
  comments: DiffReviewComment[],
): string {
  const lines = [
    `[Diff Review — CHANGES REQUESTED] (base: ${baseLabel})`,
    "Please address the following diff review comments:",
  ];
  for (const c of comments) {
    lines.push(`- \`${c.filePath}\`: ${c.text}`);
  }
  return lines.join("\n");
}
