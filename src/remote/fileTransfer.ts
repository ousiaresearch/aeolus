import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { readSessionArtifact } from "../store/artifacts.js";

export const MAX_OUTBOUND_FILE_BYTES = 20 * 1024 * 1024; // 20 MB (safely below Telegram 50 MB Bot API cap)

export interface SendFileDirective {
  path: string;
  caption?: string;
}

export interface ParsedSendFileResult {
  cleanText: string;
  files: SendFileDirective[];
}

export type ResolvedOutboundFile =
  | {
      ok: true;
      absPath: string;
      filename: string;
      mimeType: string;
      bytes: Uint8Array;
      sizeBytes: number;
    }
  | {
      ok: false;
      error: string;
    };

const MIME_BY_EXT: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".yaml": "application/yaml; charset=utf-8",
  ".yml": "application/yaml; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".ts": "text/typescript; charset=utf-8",
  ".tsx": "text/typescript; charset=utf-8",
  ".py": "text/x-python; charset=utf-8",
  ".sh": "text/x-shellscript; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
};

export function guessMimeType(filename: string): string {
  const ext = extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

const BLOCKED_SECRET_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)\.env(?:\.[^/]+)?$/i,
  /(?:^|\/)telegram\.token$/i,
  /(?:^|\/)discord\.token$/i,
  /(?:^|\/)remote\.json$/i,
  /(?:^|\/)webhooks\.json$/i,
  /(?:^|\/)auth\.json$/i,
  /(?:^|\/)credentials(?:\.[^/]+|\/|$)/i,
  /(?:^|\/)\.ssh(?:\/|$)/i,
  /(?:^|\/)\.aws(?:\/|$)/i,
  /(?:^|\/)\.gnupg(?:\/|$)/i,
  /(?:^|\/)\.kube(?:\/|$)/i,
  /(?:^|\/)\.netrc$/i,
  /(?:^|\/)\.npmrc$/i,
  /(?:^|\/)\.pypirc$/i,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/i,
];

/**
 * Fail-closed guard preventing accidental outbound transfer of private keys,
 * `.env` files, auth tokens, or credential directories over Telegram/PWA.
 */
export function isBlockedOutboundSecretPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return BLOCKED_SECRET_PATTERNS.some((re) => re.test(normalized));
}

function unescapeAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

/**
 * Extracts `<aeolus-send-file path="..." caption="..." />` (or paired tags) from
 * assistant text and strips the directives cleanly from the visible reply.
 */
export function parseSendFileDirectives(text: string): ParsedSendFileResult {
  if (!text || !text.includes("<aeolus-send-file")) {
    return { cleanText: text, files: [] };
  }
  const files: SendFileDirective[] = [];
  const tagRe =
    /<aeolus-send-file\b([^>]*?)(?:\/>|>([\s\S]*?)<\/aeolus-send-file>)/gi;

  const cleanText = text
    .replace(tagRe, (_full, rawAttrs: string, innerBody?: string) => {
      const pathMatch =
        rawAttrs.match(/\bpath\s*=\s*"([^"]+)"/i) ??
        rawAttrs.match(/\bpath\s*=\s*'([^']+)'/i);
      const captionMatch =
        rawAttrs.match(/\bcaption\s*=\s*"([^"]*)"/i) ??
        rawAttrs.match(/\bcaption\s*=\s*'([^']*)'/i);
      const rawPath = pathMatch ? unescapeAttr(pathMatch[1]!) : "";
      if (rawPath) {
        const caption =
          (captionMatch ? unescapeAttr(captionMatch[1]!) : "") ||
          (innerBody ? innerBody.trim() : "") ||
          undefined;
        files.push({ path: rawPath, caption });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { cleanText, files };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Resolves and validates a local or session-artifact file for safe outbound transfer.
 */
export function resolveSafeOutboundFile(
  rawInput: string,
  opts: {
    cwd: string;
    sessionId?: string | null;
    maxBytes?: number;
  },
): ResolvedOutboundFile {
  const maxBytes = opts.maxBytes ?? MAX_OUTBOUND_FILE_BYTES;
  let cleaned = rawInput.trim().replace(/^['"`]|['"`]$/g, "");
  if (!cleaned) {
    return { ok: false, error: "File path is required." };
  }
  if (cleaned.startsWith("file://")) {
    try {
      cleaned = decodeURIComponent(new URL(cleaned).pathname);
    } catch {
      cleaned = cleaned.replace(/^file:\/\//, "");
    }
  }
  if (cleaned.startsWith("~/")) {
    cleaned = join(homedir(), cleaned.slice(2));
  }

  let candidatePath: string;
  if (!isAbsolute(cleaned) && opts.sessionId) {
    const art = readSessionArtifact(opts.sessionId, cleaned);
    if (art && existsSync(art.path)) {
      candidatePath = art.path;
    } else {
      candidatePath = resolve(opts.cwd, cleaned);
    }
  } else {
    candidatePath = isAbsolute(cleaned) ? resolve(cleaned) : resolve(opts.cwd, cleaned);
  }

  if (isBlockedOutboundSecretPath(candidatePath)) {
    return { ok: false, error: `Blocked credential/secret path: ${basename(candidatePath)}` };
  }
  if (!existsSync(candidatePath)) {
    return { ok: false, error: `File not found: ${cleaned}` };
  }

  let realPath: string;
  try {
    realPath = realpathSync(candidatePath);
  } catch {
    return { ok: false, error: `Cannot resolve file: ${cleaned}` };
  }

  if (isBlockedOutboundSecretPath(realPath)) {
    return { ok: false, error: `Blocked credential/secret target: ${basename(realPath)}` };
  }

  let st;
  try {
    st = statSync(realPath);
  } catch {
    return { ok: false, error: `Cannot stat file: ${cleaned}` };
  }
  if (!st.isFile()) {
    return { ok: false, error: `Path is not a regular file: ${cleaned}` };
  }
  if (st.size > maxBytes) {
    return {
      ok: false,
      error: `File too large (${formatFileSize(st.size)} > ${formatFileSize(maxBytes)} limit).`,
    };
  }

  try {
    const buf = readFileSync(realPath);
    const filename = basename(realPath);
    return {
      ok: true,
      absPath: realPath,
      filename,
      mimeType: guessMimeType(filename),
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      sizeBytes: buf.byteLength,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
