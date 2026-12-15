import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

const MAX_EXTRACT_FILE_BYTES = 8 * 1024 * 1024; // 8 MiB max for PDF/DOCX
const MAX_FOLDER_FILES = 200;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".godot",
  "Library",
  "Temp",
]);

const INDEXABLE_TEXT_EXTS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".rst",
  ".adoc",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".gd",
  ".cs",
  ".rs",
  ".go",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".java",
  ".kt",
  ".swift",
  ".rb",
  ".php",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".css",
  ".scss",
  ".html",
  ".xml",
  ".csv",
  ".pdf",
  ".docx",
]);

const SENSITIVE_BASENAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  "tool-secrets.json",
  "telegram.token",
  "discord.token",
  "remote.json",
  "webhooks.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "credentials.json",
  "secrets.json",
]);

const SENSITIVE_EXTS = new Set([".pem", ".key", ".p12", ".pfx", ".jks", ".kdbx"]);

export interface DocExtractionResult {
  ok: boolean;
  text?: string;
  format?: "text" | "docx" | "pdf";
  error?: string;
}

/**
 * Pure-TS ZIP entry reader (supports Stored method=0 and Deflate method=8 via Bun.inflateSync).
 * Handles standard ZIP files including .docx archives with zero external binaries or npm deps.
 */
export function extractZipEntryBuffer(zipBuf: Uint8Array, targetEntryName: string): Uint8Array | null {
  const view = new DataView(zipBuf.buffer, zipBuf.byteOffset, zipBuf.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const targetNorm = targetEntryName.replace(/^\/+/, "").toLowerCase();

  // Prefer End-of-Central-Directory (EOCD) for accurate sizes even when data descriptors (bit 3) are used
  let eocdOffset = -1;
  const minEocd = Math.max(0, zipBuf.byteLength - 65557);
  for (let i = zipBuf.byteLength - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    let pos = cdOffset;
    const cdEnd = Math.min(zipBuf.byteLength, cdOffset + cdSize);

    while (pos + 46 <= cdEnd) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localHeaderOffset = view.getUint32(pos + 42, true);

      const entryName = decoder.decode(zipBuf.subarray(pos + 46, pos + 46 + nameLen));
      if (entryName.replace(/^\/+/, "").toLowerCase() === targetNorm) {
        if (localHeaderOffset + 30 > zipBuf.byteLength) return null;
        if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;
        const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > zipBuf.byteLength) return null;
        const raw = zipBuf.subarray(dataStart, dataEnd);
        if (method === 0) return raw;
        if (method === 8) {
          try {
            return Bun.inflateSync(new Uint8Array(raw));
          } catch {
            return null;
          }
        }
        return null;
      }
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  }

  // Fallback: scan local file headers sequentially
  let offset = 0;
  while (offset + 30 <= zipBuf.byteLength) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zipBuf.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuf.byteLength) break;
    if (name.replace(/^\/+/, "").toLowerCase() === targetNorm) {
      const raw = zipBuf.subarray(dataStart, dataEnd);
      if (method === 0) return raw;
      if (method === 8) {
        try {
          return Bun.inflateSync(new Uint8Array(raw));
        } catch {
          return null;
        }
      }
      return null;
    }
    offset = dataEnd;
  }
  return null;
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = Number.parseInt(dec, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    });
}

/**
 * Extracts clean paragraph text from a .docx buffer with zero external dependencies.
 */
export function extractDocxTextFromBuffer(buf: Uint8Array): DocExtractionResult {
  const docXmlBuf = extractZipEntryBuffer(buf, "word/document.xml");
  if (!docXmlBuf) {
    return { ok: false, error: "Invalid .docx archive (missing word/document.xml)." };
  }
  const xml = new TextDecoder("utf-8", { fatal: false }).decode(docXmlBuf);
  const text = decodeXmlEntities(
    xml
      .replace(/<w:tab[^>]*\/>/gi, "\t")
      .replace(/<w:br[^>]*\/>/gi, "\n")
      .replace(/<\/w:p>/gi, "\n\n")
      .replace(/<\/w:tr>/gi, "\n")
      .replace(/<\/w:tc>/gi, " | ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!text) {
    return { ok: false, error: ".docx contained no extractable text." };
  }
  return { ok: true, format: "docx", text };
}

function unescapePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractPdfOperatorsText(content: string): string[] {
  const parts: string[] = [];
  // Extract text inside BT ... ET blocks
  const btBlocks = content.match(/BT[\s\S]*?ET/g) ?? [content];
  for (const block of btBlocks) {
    // Handle TJ arrays: [(Hello) -20 ( world)] TJ
    const tjArrays = block.match(/\[[^\]]*\]\s*TJ/g) ?? [];
    for (const arr of tjArrays) {
      const lits = arr.match(/\((?:\\.|[^\\)])*\)/g) ?? [];
      if (lits.length > 0) {
        parts.push(lits.map((l) => unescapePdfLiteral(l.slice(1, -1))).join(""));
      }
    }
    // Handle simple Tj strings: (Hello world) Tj
    const tjSingles = block.match(/\((?:\\.|[^\\)])*\)\s*Tj/g) ?? [];
    for (const single of tjSingles) {
      const m = single.match(/^\(([\s\S]*)\)\s*Tj$/);
      if (m?.[1]) {
        parts.push(unescapePdfLiteral(m[1]));
      }
    }
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Pure-TS fallback PDF text extractor supporting uncompressed & FlateDecode streams.
 */
export function extractPdfTextPureTs(buf: Uint8Array): string {
  const latin = Buffer.from(buf).toString("latin1");
  const pieces: string[] = [];

  // 1. Scan raw content (uncompressed text streams)
  pieces.push(...extractPdfOperatorsText(latin));

  // 2. Scan FlateDecode streams via Bun.inflateSync
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let scanned = 0;
  while ((match = streamRe.exec(latin)) !== null && scanned < 120) {
    scanned++;
    const rawStr = match[1];
    if (!rawStr || rawStr.length < 4 || rawStr.length > 1024 * 1024) continue;
    const streamBytes = Uint8Array.from(Buffer.from(rawStr, "latin1"));
    let inflated: Uint8Array | null = null;
    try {
      // Standard zlib header (0x78) starts after 2 bytes for raw deflate; try raw & strip-2
      if (streamBytes.length > 6 && streamBytes[0] === 0x78) {
        inflated = Bun.inflateSync(streamBytes.subarray(2, streamBytes.length - 4));
      } else {
        inflated = Bun.inflateSync(streamBytes);
      }
    } catch {
      inflated = null;
    }
    if (inflated) {
      const decoded = Buffer.from(inflated).toString("latin1");
      pieces.push(...extractPdfOperatorsText(decoded));
    }
  }

  return Array.from(new Set(pieces))
    .join("\n")
    .replace(/[^\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 3-tier zero-npm-dep PDF text extraction:
 * 1. `pdftotext` CLI if installed
 * 2. `python3` (pypdf / pypdf2 / fitz) if installed
 * 3. Pure-TS FlateDecode + BT..ET operator extractor
 */
export function extractPdfTextFromFile(absPath: string, buf?: Uint8Array): DocExtractionResult {
  // Tier 1: pdftotext
  try {
    const r = spawnSync("pdftotext", ["-q", absPath, "-"], {
      encoding: "utf8",
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (r.status === 0 && r.stdout.trim().length > 0) {
      return { ok: true, format: "pdf", text: r.stdout.trim() };
    }
  } catch {
    // fall through
  }

  // Tier 2: python3 with pypdf / fitz if present
  try {
    const pyScript = [
      "import sys",
      "p = sys.argv[1]",
      "out = []",
      "try:",
      "  import pypdf",
      "  r = pypdf.PdfReader(p)",
      "  out = [pg.extract_text() or '' for pg in r.pages]",
      "except Exception:",
      "  try:",
      "    import fitz",
      "    d = fitz.open(p)",
      "    out = [pg.get_text() for pg in d]",
      "  except Exception:",
      "    sys.exit(2)",
      "print('\\n\\n'.join(x.strip() for x in out if x and x.strip()))",
    ].join("\n");
    const r = spawnSync("python3", ["-c", pyScript, absPath], {
      encoding: "utf8",
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (r.status === 0 && r.stdout.trim().length > 0) {
      return { ok: true, format: "pdf", text: r.stdout.trim() };
    }
  } catch {
    // fall through
  }

  // Tier 3: pure-TS fallback
  const bytes = buf ?? readFileSync(absPath);
  const pure = extractPdfTextPureTs(bytes);
  if (pure.length > 0) {
    return { ok: true, format: "pdf", text: pure };
  }
  return {
    ok: false,
    error: "Could not extract text from PDF (scanned image PDF or unsupported encoding).",
  };
}

export function extractDocumentText(absPath: string): DocExtractionResult {
  if (!existsSync(absPath)) {
    return { ok: false, error: `File not found: ${absPath}` };
  }
  const stat = statSync(absPath);
  if (!stat.isFile()) {
    return { ok: false, error: `Not a regular file: ${absPath}` };
  }

  const base = basename(absPath).toLowerCase();
  const ext = extname(absPath).toLowerCase();
  if (SENSITIVE_BASENAMES.has(base) || base.startsWith(".env.") || SENSITIVE_EXTS.has(ext)) {
    return { ok: false, error: `Refused to index sensitive file: ${basename(absPath)}` };
  }

  if (ext === ".docx") {
    if (stat.size > MAX_EXTRACT_FILE_BYTES) {
      return { ok: false, error: `.docx exceeds ${MAX_EXTRACT_FILE_BYTES / (1024 * 1024)}MB limit.` };
    }
    return extractDocxTextFromBuffer(readFileSync(absPath));
  }

  if (ext === ".pdf") {
    if (stat.size > MAX_EXTRACT_FILE_BYTES) {
      return { ok: false, error: `.pdf exceeds ${MAX_EXTRACT_FILE_BYTES / (1024 * 1024)}MB limit.` };
    }
    return extractPdfTextFromFile(absPath);
  }

  if (stat.size > 512 * 1024) {
    return {
      ok: false,
      error: `File too large (${Math.round(stat.size / 1024)}KB > 512KB text limit).`,
    };
  }

  const buf = readFileSync(absPath);
  const probeLen = Math.min(buf.length, 4096);
  for (let i = 0; i < probeLen; i++) {
    if (buf[i] === 0) {
      return {
        ok: false,
        error: `Binary file not supported for direct text indexing: ${basename(absPath)}`,
      };
    }
  }
  return { ok: true, format: "text", text: buf.toString("utf8") };
}

function loadGitignoreMatchers(rootDir: string): Array<(relPath: string) => boolean> {
  const giPath = join(rootDir, ".gitignore");
  if (!existsSync(giPath)) return [];
  try {
    const lines = readFileSync(giPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("!"));

    return lines.map((pattern) => {
      const clean = pattern.replace(/^\/+/, "").replace(/\/+$/, "");
      const escaped = clean
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, ".*")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]");
      const re = clean.includes("/")
        ? new RegExp(`^${escaped}(?:/|$)`)
        : new RegExp(`(?:^|/)${escaped}(?:/|$)`);
      return (relPath: string) => re.test(relPath);
    });
  } catch {
    return [];
  }
}

export function collectIndexableFolderFiles(
  rootDir: string,
  opts?: { maxFiles?: number },
): string[] {
  const absRoot = resolve(rootDir);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) return [];

  const maxFiles = Math.max(1, Math.min(500, opts?.maxFiles ?? MAX_FOLDER_FILES));
  const ignoreMatchers = loadGitignoreMatchers(absRoot);
  const found: string[] = [];

  const walk = (dirPath: string) => {
    if (found.length >= maxFiles) return;
    let entries;
    try {
      entries = readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (found.length >= maxFiles) return;
      if (entry.isSymbolicLink()) continue; // never follow symlinks outside root
      const fullPath = join(dirPath, entry.name);
      const rel = relative(absRoot, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        if (ignoreMatchers.some((fn) => fn(rel))) continue;
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      const ext = extname(lower);
      if (SENSITIVE_BASENAMES.has(lower) || lower.startsWith(".env.") || SENSITIVE_EXTS.has(ext)) {
        continue;
      }
      if (!INDEXABLE_TEXT_EXTS.has(ext)) continue;
      if (ignoreMatchers.some((fn) => fn(rel))) continue;
      found.push(fullPath);
    }
  };

  walk(absRoot);
  return found;
}
