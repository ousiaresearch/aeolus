import { resolve } from "node:path";
import { RGBA, type MarkdownInlineHook, type MarkdownInlineSpan } from "@opentui/core";

const FILE_REF_RE =
  /(^|[\s(`[\{,])(@?(?:\/[A-Za-z0-9_.\-/]+|(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+)\.[A-Za-z0-9]{1,10})(?::(\d+)(?:-(\d+))?)?(?=$|[\s)`\]\},;!?])/g;

/**
 * OpenTUI `<markdown inlineHook>` that converts workspace-relative and absolute
 * file references (e.g. `src/App.tsx:42`, `@src/remote/telegram.ts:210-220`) into
 * real OSC-8 clickable `file://` hyperlinks inside terminal prose & code spans.
 */
export function createMarkdownFileLinkHook(cwd: string, linkColorHex: string): MarkdownInlineHook {
  const linkFg = RGBA.fromHex(linkColorHex);
  return (spans: MarkdownInlineSpan[]): MarkdownInlineSpan[] => {
    const out: MarkdownInlineSpan[] = [];
    for (const span of spans) {
      if (span.link || !span.text || (!span.text.includes("/") && !span.text.includes("."))) {
        out.push(span);
        continue;
      }

      FILE_REF_RE.lastIndex = 0;
      let cursor = 0;
      let matched = false;
      let m: RegExpExecArray | null;

      while ((m = FILE_REF_RE.exec(span.text)) !== null) {
        const prefix = m[1] ?? "";
        const rawPath = m[2] ?? "";
        const lineStart = m[3];
        const lineEnd = m[4];
        const matchStart = m.index + prefix.length;
        const fullToken = rawPath + (lineStart ? `:${lineStart}${lineEnd ? `-${lineEnd}` : ""}` : "");
        const matchEnd = matchStart + fullToken.length;

        // Skip URLs like https://foo.com/bar.html
        const beforeContext = span.text.slice(Math.max(0, matchStart - 10), matchStart);
        if (beforeContext.includes("://")) continue;

        if (matchStart > cursor) {
          out.push({ ...span, text: span.text.slice(cursor, matchStart) });
        }

        const cleanPath = rawPath.startsWith("@") ? rawPath.slice(1) : rawPath;
        const absPath = cleanPath.startsWith("/") ? cleanPath : resolve(cwd, cleanPath);
        const hash = lineStart ? `#L${lineStart}${lineEnd ? `-L${lineEnd}` : ""}` : "";
        out.push({
          ...span,
          text: fullToken,
          fg: linkFg,
          link: { url: `file://${absPath}${hash}` },
        });
        cursor = matchEnd;
        matched = true;
      }

      if (!matched) {
        out.push(span);
      } else if (cursor < span.text.length) {
        out.push({ ...span, text: span.text.slice(cursor) });
      }
    }
    return out;
  };
}
