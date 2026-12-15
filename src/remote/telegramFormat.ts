/**
 * Hermes-inspired Telegram Bot API rich-text HTML formatter, UTF-16 aware chunker,
 * streaming preview sanitizer, and Bot API error classifier.
 *
 * Design invariants (aligned with Hermes `telegram_markdown.py`, `base_chunking.py`,
 * `telegram_overflow_edit.py`, and `telegram_send_errors.py`):
 * - Never silently truncate final replies before HTML conversion.
 * - Retreat chunk cuts out of open Markdown links, inline code spans, and GFM tables.
 * - Close/reopen fenced code blocks (preserving language tag) and unbalanced bold/strike across splits.
 * - Prevent nested `<code><code>` tags (which Telegram HTML rejects) on `file://` / `conversation://` links.
 * - Classify Telegram API errors strictly so `MESSAGE_TOO_LONG` triggers overflow splitting,
 *   entity parse errors fall back to clean chunked plain text, and uncertain `5xx`/network errors
 *   never cause duplicate sends.
 */

export const TELEGRAM_MAX_LEN = 4096;

export interface TelegramErrorLike {
  ok: boolean;
  error_code?: number;
  description?: string;
}

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttr(text: string): string {
  return escapeTelegramHtml(text).replace(/"/g, "&quot;");
}

export function sliceUtf16Safe(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  let end = Math.max(0, maxLen);
  if (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff && end > 1) {
      end -= 1;
    }
  }
  return text.slice(0, end);
}

/**
 * Computes the visible UTF-16 code-unit length Telegram counts after parsing HTML entities & tags.
 */
export function telegramHtmlVisibleLength(html: string): number {
  if (!html) return 0;
  const stripped = html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return stripped.length;
}

/**
 * Classifies Telegram Bot API errors following Hermes `telegram_send_errors.py`:
 * - `parse_error`: strict 400 entity/tag parse refusal (safe to retry as plain text)
 * - `too_long`: 400 MESSAGE_TOO_LONG (must split/overflow, NEVER silently truncate or drop HTML)
 * - `not_modified`: 400 "message is not modified" (treat edit as success)
 * - `flood`: 429 Too Many Requests
 * - `uncertain`: network/5xx/timeout where message may have already landed (do NOT duplicate-send)
 * - `other`: other 4xx refusal
 */
export type TelegramErrorKind =
  | "not_modified"
  | "too_long"
  | "parse_error"
  | "flood"
  | "uncertain"
  | "other";

export function classifyTelegramError(res: TelegramErrorLike): TelegramErrorKind {
  const code = res.error_code;
  const desc = (res.description ?? "").toLowerCase();
  if (desc.includes("message is not modified")) return "not_modified";
  if (code === 429) return "flood";
  if (
    code === 400 &&
    (desc.includes("message is too long") || desc.includes("message_too_long"))
  ) {
    return "too_long";
  }
  if (
    code === 400 &&
    (desc.includes("can't parse entities") ||
      desc.includes("can't find end of") ||
      desc.includes("unsupported start tag") ||
      desc.includes("unexpected end tag") ||
      desc.includes("cannot be nested") ||
      desc.includes("parse entities"))
  ) {
    return "parse_error";
  }
  if (
    code === undefined ||
    code >= 500 ||
    desc.includes("timeout") ||
    desc.includes("timed out") ||
    desc.includes("econnreset") ||
    desc.includes("network")
  ) {
    return "uncertain";
  }
  return "other";
}

const LATEX_UNICODE_MAP: Array<[RegExp, string]> = [
  [/\\rightarrow\b|\\to\b/g, "→"],
  [/\\leftarrow\b/g, "←"],
  [/\\leftrightarrow\b/g, "↔"],
  [/\\Rightarrow\b/g, "⇒"],
  [/\\Leftarrow\b/g, "⇐"],
  [/\\Leftrightarrow\b/g, "⇔"],
  [/\\leq\b|\\le\b/g, "≤"],
  [/\\geq\b|\\ge\b/g, "≥"],
  [/\\neq\b|\\ne\b/g, "≠"],
  [/\\approx\b/g, "≈"],
  [/\\times\b/g, "×"],
  [/\\pm\b/g, "±"],
  [/\\infty\b/g, "∞"],
  [/\\cdot\b/g, "·"],
];

function normalizeLatexUnicode(text: string): string {
  if (!text.includes("\\")) return text;
  let out = text;
  for (const [re, sym] of LATEX_UNICODE_MAP) {
    out = out.replace(re, sym);
  }
  return out;
}

/**
 * Matches Markdown links `[label](url)` allowing one level of balanced parentheses in URLs
 * (e.g. Wikipedia links like `https://en.wikipedia.org/wiki/Foo_(bar)`).
 */
const MD_LINK_RE = /\[([^\]\n]+)\]\(((?:[^()\s\n]+|\([^()\s\n]*\))+)\)/g;
const BARE_URL_RE = /(^|[\s([{"'—–-])(https?:\/\/[^\s<>)\]"']+)/gi;

/**
 * CommonMark-accurate inline code span scanner:
 * matches an opening run of N backticks ONLY with a closing run of the exact same length N,
 * preventing nested backticks like `` ` ``` ` `` or ```` ``code with `tick` `` ```` from misfiring.
 */
function extractInlineCodeSpans(raw: string, stash: (html: string) => string): string {
  if (!raw.includes("`")) return raw;
  let out = "";
  let i = 0;

  while (i < raw.length) {
    if (raw[i] !== "`") {
      out += raw[i];
      i += 1;
      continue;
    }

    let openEnd = i;
    while (openEnd < raw.length && raw[openEnd] === "`") openEnd += 1;
    const tickCount = openEnd - i;

    let j = openEnd;
    let found = -1;
    while (j < raw.length) {
      if (raw[j] === "`") {
        let closeEnd = j;
        while (closeEnd < raw.length && raw[closeEnd] === "`") closeEnd += 1;
        if (closeEnd - j === tickCount) {
          found = j;
          break;
        }
        j = closeEnd;
      } else {
        j += 1;
      }
    }

    if (found < 0) {
      out += raw.slice(i, openEnd);
      i = openEnd;
      continue;
    }

    let code = raw.slice(openEnd, found);
    if (code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) {
      code = code.slice(1, -1);
    } else if (tickCount > 1) {
      code = code.replace(/^ (?=`)/, "").replace(/(?<=`) $/, "");
    }
    out += stash(`<code>${escapeTelegramHtml(code)}</code>`);
    i = found + tickCount;
  }

  return out;
}

/**
 * Unwraps any stashed inline tokens inside a `file://` or `conversation://` link label
 * to plain escaped text so we NEVER emit illegal nested `<code><code>...</code></code>`.
 */
function unwrapStashedLabelForCodeTag(label: string, tokens: string[]): string {
  const expanded = label.replace(/\x00INL_(\d+)\x00/g, (_, idx: string) => {
    const rawHtml = tokens[Number(idx)] ?? "";
    return rawHtml
      .replace(/<\/?code>/gi, "")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  });
  return expanded.replace(/^\*\*(.+)\*\*$/, "$1").replace(/^__(.+)__$/, "$1");
}

function formatInlineEmphasis(escaped: string): string {
  let out = escaped;
  // ||spoiler||
  out = out.replace(/\|\|([^|\n]+?)\|\|/g, "<tg-spoiler>$1</tg-spoiler>");
  // ***bold italic***
  out = out.replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<b><i>$1</i></b>");
  // **bold** (allows single *italic* inside **bold**, matching Hermes _StarPairing)
  out = out.replace(/\*\*((?:(?!\*\*|\n).)+?)\*\*/g, "<b>$1</b>");
  // __bold__ (only on word boundaries so __init__ / dunder names stay intact)
  out = out.replace(
    /(^|[\s([{"'—–>-])__([^_\n]+?)__(?=$|[\s.,;:!?)\]}"'—–<-])/g,
    "$1<b>$2</b>",
  );
  // ~~strikethrough~~
  out = out.replace(/~~([^~\n]+?)~~/g, "<s>$1</s>");
  // *italic* (allows sitting inside <b>...</b> boundaries; avoids `2 * 3 * 4`)
  out = out.replace(
    /(^|[\s([{"'—–>-])\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*(?=$|[\s.,;:!?)\]}"'—–<-])/g,
    "$1<i>$2</i>",
  );
  // _italic_ (strict word boundaries so snake_case_identifiers stay untouched)
  out = out.replace(
    /(^|[\s([{"'—–>-])_([^_\s][^_\n]*?[^_\s]|[^_\s])_(?=$|[\s.,;:!?)\]}"'—–<-])/g,
    "$1<i>$2</i>",
  );
  return out;
}

function formatInlineTelegramHtml(raw: string): string {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\x00INL_${idx}\x00`;
  };

  // 1. Protect multi-backtick & single-backtick inline code spans FIRST
  let work = extractInlineCodeSpans(raw, stash);

  // 2. Convert Markdown links [label](url) (supports balanced parens in URLs)
  work = work.replace(MD_LINK_RE, (_, label: string, url: string) => {
    if (/^(?:https?|tg|mailto):/i.test(url)) {
      const innerLabel = formatInlineEmphasis(escapeTelegramHtml(label));
      return stash(`<a href="${escapeHtmlAttr(url)}">${innerLabel}</a>`);
    }
    if (/^file:\/\//i.test(url)) {
      const cleanLabel = unwrapStashedLabelForCodeTag(label, tokens);
      const lineAnchor = url.match(/#(L\d+(?:-L?\d+)?)$/i)?.[1];
      const display = lineAnchor && !cleanLabel.includes("#") ? `${cleanLabel}#${lineAnchor}` : cleanLabel;
      return stash(`<code>${escapeTelegramHtml(display)}</code>`);
    }
    if (/^conversation:\/\//i.test(url)) {
      const cleanLabel = unwrapStashedLabelForCodeTag(label, tokens);
      return stash(`<code>${escapeTelegramHtml(cleanLabel)}</code>`);
    }
    // Schemeless local targets degrade cleanly to plain formatted label (matching Hermes)
    return label;
  });

  // 3. Stash bare http(s) URLs BEFORE emphasis so `_` / `*` in URLs never become <i>
  work = work.replace(BARE_URL_RE, (_, lead: string, rawUrl: string) => {
    let url = rawUrl;
    let trailing = "";
    while (/[.,;:!?]$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    return `${lead}${stash(`<a href="${escapeHtmlAttr(url)}">${escapeTelegramHtml(url)}</a>`)}${trailing}`;
  });

  // 4. Normalize lightweight LaTeX arrows/operators outside code/URLs
  work = normalizeLatexUnicode(work);

  // 5. Escape remaining HTML entities, then apply bold / italic / strike / spoiler cleanly
  work = formatInlineEmphasis(escapeTelegramHtml(work));

  // 6. Restore stashed inline code & links
  return work.replace(/\x00INL_(\d+)\x00/g, (_, idx: string) => tokens[Number(idx)] ?? "");
}

const TABLE_SEP_RE = /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/;

/**
 * Splits a Markdown table row into cells without splitting on escaped `\|` or pipes inside `` `code` ``.
 */
function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let inBackticks = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|" && inBackticks === 0) {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < trimmed.length && trimmed[i + run] === "`") run += 1;
      if (inBackticks === 0) {
        inBackticks = run;
      } else if (inBackticks === run) {
        inBackticks = 0;
      }
      current += trimmed.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === "|" && inBackticks === 0) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Mobile-first Markdown table formatter (inspired by Hermes `convert_table_to_bullets`):
 * - Compact 2-column short tables (fits <= 34 chars wide) stay as a crisp `<pre>` key/value table.
 * - Wider or 3+ column tables convert into clean mobile-friendly bold row headings + `• Col: Val` bullets
 *   preserving full inline formatting (code, links, bold) with zero horizontal scrolling on iPhone.
 */
function formatMarkdownTable(tableLines: string[]): string {
  const rows: string[][] = [];
  for (const line of tableLines) {
    const trimmed = line.trim();
    if (TABLE_SEP_RE.test(trimmed)) continue;
    rows.push(splitTableCells(trimmed));
  }
  if (rows.length === 0) {
    return `<pre>${escapeTelegramHtml(tableLines.join("\n"))}</pre>`;
  }

  const colCount = Math.max(...rows.map((r) => r.length));
  const plainRows = rows.map((row) =>
    row.map((c) => c.replace(/\*\*/g, "").replace(/`/g, "").trim()),
  );
  const widths = Array.from({ length: colCount }, (_, col) =>
    Math.max(...plainRows.map((r) => (r[col] ?? "").length), 1),
  );
  const totalCompactWidth = widths.reduce((a, b) => a + b, 0) + (colCount - 1) * 3;

  // Compact 2-column table fits comfortably on narrow mobile screens
  if (colCount <= 2 && totalCompactWidth <= 34) {
    const rendered = plainRows.map((row, rowIdx) => {
      const line = Array.from({ length: colCount }, (_, col) => {
        const cell = row[col] ?? "";
        return cell.padEnd(widths[col]!);
      })
        .join(" │ ")
        .trimEnd();
      if (rowIdx === 0 && plainRows.length > 1) {
        const sep = widths.map((w) => "─".repeat(w)).join("─┼─");
        return `${line}\n${sep}`;
      }
      return line;
    });
    return `<pre>${escapeTelegramHtml(rendered.join("\n"))}</pre>`;
  }

  // Multi-column / wide table -> mobile-first structured cards (bold lead + bullets)
  const headers = plainRows[0] ?? [];
  const dataRows = rows.slice(1);
  if (dataRows.length === 0) {
    return rows[0]!.map((c) => `<b>${formatInlineTelegramHtml(c)}</b>`).join(" · ");
  }

  const cards = dataRows.map((row) => {
    const firstRaw = (row[0] ?? "").trim();
    const cleanFirst = firstRaw.replace(/^\*\*(.*)\*\*$/, "$1").replace(/^__(.*)__$/, "$1");
    const lines: string[] = [];
    if (cleanFirst) {
      lines.push(`<b>${formatInlineTelegramHtml(cleanFirst)}</b>`);
    }
    for (let col = 1; col < colCount; col++) {
      const val = (row[col] ?? "").trim();
      if (!val) continue;
      const hdr = (headers[col] ?? "").trim();
      lines.push(
        hdr
          ? `• ${escapeTelegramHtml(hdr)}: ${formatInlineTelegramHtml(val)}`
          : `• ${formatInlineTelegramHtml(val)}`,
      );
    }
    return lines.join("\n");
  });

  return cards.filter(Boolean).join("\n\n");
}

/**
 * Convert rich Markdown (fenced code blocks with language tags, inline code, **bold**, *italic*,
 * nested **bold *italic***, ~~strike~~, ||spoiler||, headings, multi-depth lists, checkboxes,
 * blockquotes & expandable `**>` quotes, links, local `file://` links, LaTeX arrows/operators,
 * and mobile-first tables) into clean, entity-safe Telegram Bot API HTML.
 */
export function markdownToTelegramHtml(raw: string): string {
  if (!raw) return "";
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  const blockTokens: string[] = [];
  const stashBlock = (html: string): string => {
    const idx = blockTokens.length;
    blockTokens.push(html);
    return `\x00BLK_${idx}\x00`;
  };

  // 1. Line-by-line fenced code block extraction (supports indented fences, ``` and ~~~, and auto-closes streaming fences)
  const rawLines = normalized.split("\n");
  const lines: string[] = [];
  let inFence: { char: string; len: number; lang: string; buf: string[] } | null = null;

  for (const line of rawLines) {
    if (!inFence) {
      const open = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([a-zA-Z0-9_+-]*)[ \t]*$/);
      if (open) {
        inFence = {
          char: open[1]![0]!,
          len: open[1]!.length,
          lang: (open[2] ?? "").trim().toLowerCase().replace(/[^a-z0-9_+-]/g, ""),
          buf: [],
        };
        continue;
      }
      lines.push(line);
    } else {
      const closeRe = new RegExp(`^[ \\t]{0,3}${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) {
        const cleanCode = inFence.buf.join("\n");
        const codeTag = inFence.lang
          ? `<pre><code class="language-${inFence.lang}">${escapeTelegramHtml(cleanCode)}</code></pre>`
          : `<pre><code>${escapeTelegramHtml(cleanCode)}</code></pre>`;
        lines.push(stashBlock(codeTag));
        inFence = null;
      } else {
        inFence.buf.push(line);
      }
    }
  }
  if (inFence) {
    const cleanCode = inFence.buf.join("\n");
    const codeTag = inFence.lang
      ? `<pre><code class="language-${inFence.lang}">${escapeTelegramHtml(cleanCode)}</code></pre>`
      : `<pre><code>${escapeTelegramHtml(cleanCode)}</code></pre>`;
    lines.push(stashBlock(codeTag));
  }

  // 2. Process lines for blockquotes, tables, headings, checkboxes, nested lists, horizontal rules
  const outLines: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (/^\s*\x00BLK_\d+\x00\s*$/.test(line)) {
      outLines.push(line.trim());
      i += 1;
      continue;
    }

    // Markdown table block
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1]!.trim())
    ) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim().length > 0) {
        tableLines.push(lines[i]!);
        i += 1;
      }
      outLines.push(stashBlock(formatMarkdownTable(tableLines)));
      continue;
    }

    // Consecutive blockquote lines (> ... or Hermes explicit expandable **> ...) -> native Telegram <blockquote>
    if (/^\s*(?:\*\*)?>\s?/.test(line)) {
      let explicitExpandable = /^\s*\*\*>\s?/.test(line);
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*(?:\*\*)?>\s?/.test(lines[i]!)) {
        if (/^\s*\*\*>\s?/.test(lines[i]!)) explicitExpandable = true;
        let stripped = lines[i]!.replace(/^\s*(?:\*\*)?>\s?/, "");
        if (explicitExpandable) {
          stripped = stripped.replace(/\|\|\s*$/, "");
        }
        const alertFormatted = stripped
          .replace(/^\[!NOTE\]\s*/i, "<b>Note:</b> ")
          .replace(/^\[!TIP\]\s*/i, "<b>Tip:</b> ")
          .replace(/^\[!IMPORTANT\]\s*/i, "<b>Important:</b> ")
          .replace(/^\[!WARNING\]\s*/i, "<b>Warning:</b> ")
          .replace(/^\[!CAUTION\]\s*/i, "<b>Caution:</b> ");
        if (alertFormatted !== stripped) {
          const prefixEnd = alertFormatted.indexOf("</b> ") + 5;
          quoteLines.push(
            alertFormatted.slice(0, prefixEnd) +
              formatInlineTelegramHtml(alertFormatted.slice(prefixEnd)),
          );
        } else {
          const qBullet = stripped.match(/^(\s*)[-*+]\s+(.*)$/);
          if (qBullet) {
            const depth = Math.min(2, Math.floor(qBullet[1]!.length / 2));
            const glyph = depth === 0 ? "•" : depth === 1 ? "  ◦" : "    ▪";
            quoteLines.push(`${glyph} ${formatInlineTelegramHtml(qBullet[2]!)}`);
          } else {
            quoteLines.push(formatInlineTelegramHtml(stripped));
          }
        }
        i += 1;
      }
      const joined = quoteLines.join("\n");
      const expandable = explicitExpandable || quoteLines.length >= 5 || joined.length >= 280;
      outLines.push(
        expandable
          ? `<blockquote expandable>${joined}</blockquote>`
          : `<blockquote>${joined}</blockquote>`,
      );
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      outLines.push("────────────");
      i += 1;
      continue;
    }

    // Headings (# .. ######)
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const rawHeading = headingMatch[2]!
        .trim()
        .replace(/^\*\*(.+)\*\*$/, "$1")
        .replace(/^__(.+)__$/, "$1");
      if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
        outLines.push("");
      }
      const formatted = formatInlineTelegramHtml(rawHeading).replace(/<\/?b>/g, "");
      outLines.push(`<b>${formatted}</b>`);
      i += 1;
      continue;
    }

    // Task checkboxes (- [x] / - [ ])
    const checkboxMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (checkboxMatch) {
      const depth = Math.min(2, Math.floor(checkboxMatch[1]!.length / 2));
      const indent = "  ".repeat(depth);
      const checked = checkboxMatch[2]!.toLowerCase() === "x";
      outLines.push(`${indent}${checked ? "☑" : "☐"} ${formatInlineTelegramHtml(checkboxMatch[3]!)}`);
      i += 1;
      continue;
    }

    // Bullet lists (- item / * item)
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const depth = Math.min(2, Math.floor(bulletMatch[1]!.length / 2));
      const glyph = depth === 0 ? "•" : depth === 1 ? "  ◦" : "    ▪";
      outLines.push(`${glyph} ${formatInlineTelegramHtml(bulletMatch[2]!)}`);
      i += 1;
      continue;
    }

    // Normal paragraph line
    outLines.push(formatInlineTelegramHtml(line));
    i += 1;
  }

  return outLines
    .join("\n")
    .replace(/\x00BLK_(\d+)\x00/g, (_, idx: string) => blockTokens[Number(idx)] ?? "");
}

/**
 * Clean plain-text fallback when Telegram rejects HTML entities:
 * collapses verbose `[label](file:///...)` / `[label](conversation://...)` URIs so plain fallback
 * stays readable and compact instead of leaking 150-char filesystem paths.
 */
export function simplifyMarkdownForPlainFallback(raw: string): string {
  if (!raw) return "";
  return raw.replace(MD_LINK_RE, (_, label: string, url: string) => {
    if (/^file:\/\//i.test(url)) {
      const lineAnchor = url.match(/#(L\d+(?:-L?\d+)?)$/i)?.[1];
      const cleanLabel = label.replace(/`/g, "");
      return lineAnchor && !cleanLabel.includes("#") ? `${cleanLabel}#${lineAnchor}` : cleanLabel;
    }
    if (/^conversation:\/\//i.test(url)) {
      return label.replace(/`/g, "");
    }
    return `${label} (${url})`;
  });
}

/**
 * Sanitizes an in-flight streaming markdown buffer before rendering a live preview:
 * - Strips any partial `<aeolus-choices...` block so XML never flickers.
 * - Replaces an unclosed trailing `[label](file://...` or `[label](https://...` link with `label`
 *   so raw long file paths don't flash mid-token.
 * - Auto-closes an odd trailing `**` or single `` ` `` outside code fences so preview HTML renders cleanly.
 */
export function sanitizeStreamingMarkdown(raw: string): string {
  let out = raw
    .replace(/<aeolus-choices[\s\S]*$/i, "")
    .replace(/<aeolus-send-file[\s\S]*$/i, "")
    .replace(/<aeolus-hatch[\s\S]*$/i, "")
    .trimEnd();
  if (!out) return "";

  // Check if we are currently inside an unclosed fenced code block
  let inFence: { char: string; len: number } | null = null;
  for (const line of out.split("\n")) {
    if (!inFence) {
      const m = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[a-zA-Z0-9_+-]*[ \t]*$/);
      if (m) inFence = { char: m[1]![0]!, len: m[1]!.length };
    } else {
      const closeRe = new RegExp(`^[ \\t]{0,3}${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) inFence = null;
    }
  }
  if (inFence) return out;

  // Hide incomplete trailing `[label](url_fragment` on the last line
  const lastNl = out.lastIndexOf("\n");
  const head = lastNl >= 0 ? out.slice(0, lastNl + 1) : "";
  let tail = lastNl >= 0 ? out.slice(lastNl + 1) : out;

  tail = tail.replace(/\[([^\]\n]+)\]\([^)\s\n]*$/, "$1");

  // Auto-close trailing odd single backtick on the last line
  const backticks = (tail.match(/`/g) ?? []).length;
  if (backticks % 2 === 1) {
    tail += "`";
  }

  // Auto-close trailing odd `**` outside inline code on the last line
  const tailNoCode = tail.replace(/`[^`\n]*`/g, "");
  const boldMarkers = (tailNoCode.match(/\*\*/g) ?? []).length;
  if (boldMarkers % 2 === 1) {
    tail += "**";
  }

  return head + tail;
}

/**
 * Builds a single-bubble live streaming preview guaranteed to render cleanly within Telegram's
 * 4096-char HTML limit (modeled on Hermes head-preview truncation + `_last_overflow_preview`).
 */
export function buildTelegramStreamingPreview(
  rawFullText: string,
  maxHtmlLen = 3850,
  cursor = " ▍",
): { markdown: string; html: string; overflowed: boolean } {
  const sanitized = sanitizeStreamingMarkdown(rawFullText);
  if (!sanitized) return { markdown: "", html: "", overflowed: false };

  const fullWithCursor = `${sanitized}${cursor}`;
  const fullHtml = markdownToTelegramHtml(fullWithCursor);
  if (fullHtml.length <= maxHtmlLen) {
    return { markdown: fullWithCursor, html: fullHtml, overflowed: false };
  }

  // Binary-search the largest clean markdown prefix whose rendered HTML fits <= maxHtmlLen
  let lo = 100;
  let hi = sanitized.length;
  let bestCut = Math.min(sanitized.length, 2400);

  for (let step = 0; step < 12 && lo <= hi; step++) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = makeSafeStreamingCut(sanitized, mid, cursor);
    const candHtml = markdownToTelegramHtml(candidate);
    if (candHtml.length <= maxHtmlLen) {
      bestCut = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const finalMd = makeSafeStreamingCut(sanitized, bestCut, cursor);
  return {
    markdown: finalMd,
    html: markdownToTelegramHtml(finalMd),
    overflowed: true,
  };
}

function makeSafeStreamingCut(text: string, maxRawIdx: number, cursor: string): string {
  let cut = Math.min(text.length, maxRawIdx);
  // Retreat to a clean boundary (newline or space) when possible
  const nl = text.lastIndexOf("\n", cut);
  if (nl >= Math.floor(cut * 0.7)) {
    cut = nl;
  } else {
    const sp = text.lastIndexOf(" ", cut);
    if (sp >= Math.floor(cut * 0.75)) {
      cut = sp;
    }
  }
  cut = retreatOutOfInlineConstructs(text, cut);
  let slice = sliceUtf16Safe(text, cut).trimEnd();
  // Close open fenced code block cleanly before adding ellipsis cursor
  let openFence: { marker: string } | null = null;
  for (const line of slice.split("\n")) {
    if (!openFence) {
      const m = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[a-zA-Z0-9_+-]*[ \t]*$/);
      if (m) openFence = { marker: m[1]! };
    } else {
      const closeRe = new RegExp(`^[ \\t]{0,3}${openFence.marker[0]}{${openFence.marker.length},}[ \\t]*$`);
      if (closeRe.test(line)) openFence = null;
    }
  }
  if (openFence) {
    slice = `${slice}\n${openFence.marker}\n…${cursor}`;
  } else {
    slice = `${sanitizeStreamingMarkdown(slice)}…${cursor}`;
  }
  return slice;
}

/**
 * Fixed-point retreat out of unclosed Markdown links `[label](url)` and odd inline backticks
 * (modeled on Hermes `gateway/platforms/base_chunking.py`).
 */
function retreatOutOfInlineConstructs(text: string, splitAt: number): number {
  let pos = splitAt;
  const minPos = Math.floor(splitAt * 0.45);

  for (let pass = 0; pass < 4; pass++) {
    const prev = pos;
    const lineStart = text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
    const linePrefix = text.slice(lineStart, pos);

    // 1. Retreat out of an unclosed `[label](url` or `[label` at the end of the line
    const lastOpenBracket = linePrefix.lastIndexOf("[");
    if (lastOpenBracket >= 0) {
      const afterBracket = linePrefix.slice(lastOpenBracket);
      const isCompleteLink = /^\[[^\]\n]+\]\((?:[^()\s\n]+|\([^()\s\n]*\))+\)/.test(afterBracket);
      const looksLikeSplitLink =
        !isCompleteLink &&
        (/^\[[^\]\n]*$/.test(afterBracket) || /^\[[^\]\n]+\]\([^)\s\n]*$/.test(afterBracket));
      if (looksLikeSplitLink && lineStart + lastOpenBracket >= minPos) {
        pos = lineStart + lastOpenBracket;
      }
    }

    // 2. Retreat out of an odd single inline backtick span on the current line
    const linePrefixAfterLink = text.slice(lineStart, pos);
    if (!/^[ \t]{0,3}(?:`{3,}|~{3,})/.test(linePrefixAfterLink)) {
      const ticks: number[] = [];
      for (let i = 0; i < linePrefixAfterLink.length; i++) {
        if (linePrefixAfterLink[i] === "`") ticks.push(i);
      }
      if (ticks.length % 2 === 1) {
        const oddIdx = ticks[ticks.length - 1]!;
        if (lineStart + oddIdx >= minPos) {
          pos = lineStart + oddIdx;
        }
      }
    }

    if (pos === prev) break;
  }

  return pos;
}

/**
 * Detects whether a split at `splitAt` cuts through a GFM pipe table.
 * If so, either retreats before the table header (when it leaves enough chunk fill)
 * or aligns the cut to a row boundary and returns the table header+separator to repeat
 * at the start of the next chunk (modeled on Hermes `base_chunking.py`).
 */
function adjustSplitForTable(
  text: string,
  splitAt: number,
  avail: number,
): { splitAt: number; repeatTableHeader: string } {
  // Find the line containing splitAt
  const lineStart = text.lastIndexOf("\n", Math.max(0, splitAt - 1)) + 1;
  const nextNl = text.indexOf("\n", splitAt);
  const currentLine = text.slice(lineStart, nextNl >= 0 ? nextNl : text.length);
  if (!currentLine.includes("|")) {
    return { splitAt, repeatTableHeader: "" };
  }

  // Walk upward to find the start of this contiguous pipe-table block
  const linesBefore = text.slice(0, lineStart).split("\n");
  // Drop trailing empty element produced by trailing \n
  if (linesBefore.length > 0 && linesBefore[linesBefore.length - 1] === "") {
    linesBefore.pop();
  }

  let tableStartLineIdx = linesBefore.length;
  while (
    tableStartLineIdx > 0 &&
    linesBefore[tableStartLineIdx - 1]!.includes("|") &&
    linesBefore[tableStartLineIdx - 1]!.trim().length > 0
  ) {
    tableStartLineIdx -= 1;
  }

  const headerLine = linesBefore[tableStartLineIdx];
  const sepLine = linesBefore[tableStartLineIdx + 1];
  if (!headerLine || !sepLine || !TABLE_SEP_RE.test(sepLine.trim())) {
    return { splitAt, repeatTableHeader: "" };
  }

  // Compute byte offset of the table start
  let tableStartOffset = 0;
  for (let i = 0; i < tableStartLineIdx; i++) {
    tableStartOffset += linesBefore[i]!.length + 1;
  }

  // If pulling back before the table leaves >= 25% of the chunk, keep the table intact in next chunk
  if (tableStartOffset >= Math.floor(avail * 0.25)) {
    return { splitAt: tableStartOffset, repeatTableHeader: "" };
  }

  // Otherwise split cleanly at the end of the previous complete table row & repeat header+separator
  const rowBoundary = lineStart > 0 ? lineStart - 1 : splitAt;
  if (rowBoundary > tableStartOffset + headerLine.length + sepLine.length + 2) {
    return {
      splitAt: rowBoundary,
      repeatTableHeader: `${headerLine}\n${sepLine}\n`,
    };
  }

  return { splitAt, repeatTableHeader: "" };
}

/**
 * UTF-16 aware Telegram message chunker (4096 code units max, modeled on Hermes `base_chunking.py`
 * and `telegram_chunking.py`).
 * - Retreats out of open `[label](url)` links and odd inline backtick spans.
 * - Preserves GFM tables cleanly (pulls back before table or repeats header+separator across parts).
 * - Tracks line-start code fences (``` / ~~~) cleanly across chunk boundaries (closes & reopens with language tag).
 * - Carries unbalanced `**` / `~~` inline delimiters cleanly across forced splits.
 * - Appends `(i/N)` pagination on its own line (so closing fences are never adjacent to `(1/2)`).
 */
export function chunkTelegramMessage(text: string, maxLen = TELEGRAM_MAX_LEN): string[] {
  if (!text) return [];
  if (text.length <= maxLen) return [text];

  const reserve = 24;
  const budget = Math.max(200, maxLen - reserve);
  const rawChunks: string[] = [];

  let remaining = text;
  let openFence: { marker: string; lang: string } | null = null;
  let openBold = false;
  let openStrike = false;
  let carryTableHeader = "";

  while (remaining.length > 0) {
    let prefix = "";
    if (openFence !== null) {
      prefix = `${openFence.marker}${openFence.lang}\n`;
    } else {
      if (carryTableHeader) {
        prefix += carryTableHeader;
        carryTableHeader = "";
      }
      if (openBold) prefix += "**";
      if (openStrike) prefix += "~~";
    }
    const avail = Math.max(100, budget - prefix.length);

    if (remaining.length <= avail) {
      rawChunks.push(prefix + remaining);
      break;
    }

    // Prefer paragraph boundary -> newline -> whitespace -> hard cut
    let splitAt = remaining.lastIndexOf("\n\n", avail);
    if (splitAt < Math.floor(avail * 0.45)) {
      splitAt = remaining.lastIndexOf("\n", avail);
    }
    if (splitAt < Math.floor(avail * 0.45)) {
      splitAt = remaining.lastIndexOf(" ", avail);
    }
    if (splitAt < Math.floor(avail * 0.3)) {
      splitAt = avail;
    }

    if (openFence === null) {
      const tableAdj = adjustSplitForTable(remaining, splitAt, avail);
      splitAt = tableAdj.splitAt;
      carryTableHeader = tableAdj.repeatTableHeader;
      if (!carryTableHeader) {
        splitAt = retreatOutOfInlineConstructs(remaining, splitAt);
      }
    }

    if (splitAt <= 0) {
      splitAt = avail;
      carryTableHeader = "";
    }

    const code = remaining.charCodeAt(splitAt - 1);
    if (code >= 0xd800 && code <= 0xdbff && splitAt > 1) {
      splitAt -= 1;
    }

    let piece = remaining.slice(0, splitAt);
    remaining = remaining.slice(splitAt).replace(/^\n+/, "");

    // Track line-start fences only (prevents inline backticks from corrupting fence state)
    let fenceState: { marker: string; lang: string } | null = openFence;
    for (const line of piece.split("\n")) {
      if (fenceState === null) {
        const m = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([a-zA-Z0-9_+-]*)[ \t]*$/);
        if (m) fenceState = { marker: m[1]!, lang: m[2] ?? "" };
      } else {
        const closeRe = new RegExp(`^[ \\t]{0,3}${fenceState.marker[0]}{${fenceState.marker.length},}[ \\t]*$`);
        if (closeRe.test(line)) fenceState = null;
      }
    }

    if (fenceState !== null) {
      piece = `${piece}\n${fenceState.marker}`;
      openBold = false;
      openStrike = false;
      carryTableHeader = "";
    } else {
      const stripped = piece.replace(/`[^`\n]+`/g, "");
      const boldCount: number = (stripped.match(/\*\*/g) ?? []).length + (openBold ? 1 : 0);
      const strikeCount: number = (stripped.match(/~~/g) ?? []).length + (openStrike ? 1 : 0);
      openBold = boldCount % 2 === 1;
      openStrike = strikeCount % 2 === 1;
      if (openStrike) piece += "~~";
      if (openBold) piece += "**";
    }

    openFence = fenceState;
    rawChunks.push(prefix + piece);
  }

  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map((c, idx) => `${c}\n(${idx + 1}/${rawChunks.length})`);
}

/**
 * Formatted-length-aware chunking (modeled on Hermes `telegram_overflow_edit.py` iterative scaling):
 * Ensures EVERY chunk's `markdownToTelegramHtml(chunk)` fits safely under `maxHtmlLen` (default 4096)
 * so entity-heavy content never triggers `MESSAGE_TOO_LONG` or degrades to raw markdown.
 */
export function chunkTelegramHtmlAware(text: string, maxHtmlLen = TELEGRAM_MAX_LEN): string[] {
  if (!text) return [];
  const singleHtml = markdownToTelegramHtml(text);
  if (singleHtml.length <= maxHtmlLen && telegramHtmlVisibleLength(singleHtml) <= maxHtmlLen) {
    return [text];
  }

  let rawBudget = Math.min(3400, Math.max(400, maxHtmlLen - 400));
  for (let attempt = 0; attempt < 8; attempt++) {
    const chunks = chunkTelegramMessage(text, rawBudget);
    const maxObserved = Math.max(
      ...chunks.map((c) => {
        const h = markdownToTelegramHtml(c);
        return Math.max(h.length, telegramHtmlVisibleLength(h));
      }),
    );
    if (maxObserved <= maxHtmlLen) return chunks;
    const ratio = (maxHtmlLen - 64) / Math.max(maxHtmlLen, maxObserved);
    rawBudget = Math.max(320, Math.floor(rawBudget * ratio * 0.92));
  }
  return chunkTelegramMessage(text, rawBudget);
}
