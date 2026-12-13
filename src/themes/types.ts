import { RGBA, SyntaxStyle, type BorderStyle } from "@opentui/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_TUI_THEMES_DIR } from "../store/discovery.js";

export interface ThemePalette {
  bg: string;
  bgPanel: string;
  bgElement: string;
  bgElevated: string;
  border: string;
  borderActive: string;
  borderMuted: string;
  text: string;
  textBright: string;
  textMuted: string;
  primary: string;
  secondary: string;
  accent: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  diffAdd: string;
  diffDel: string;
  syntaxKeyword: string;
  syntaxString: string;
  syntaxNumber: string;
  syntaxComment: string;
  syntaxFunction: string;
  syntaxType: string;
}

export interface AgyTheme {
  id: string;
  name: string;
  description: string;
  source: "elemental" | "studio" | "custom";
  /** True for archival / light-surface themes */
  isLight?: boolean;
  /** Periodic table / model badge e.g. "10 Ne", "06 C", "01 H", "18 Ar", "✦ Or", "◈ At" */
  elementBadge: string;
  /** Default Risomorphism-1911 base Eikon ID paired with this theme */
  eikonBaseId: string;
  /** Model ID substrings that auto-select this theme when auto-morph is active */
  modelMatchers: string[];
  borderStyle: BorderStyle;
  symbol: string;
  promptSymbol: string;
  responseLabel: string;
  spinnerFrames: string[];
  thinkingVerbs: string[];
  palette: ThemePalette;
}

function resolveColorRef(val: unknown, defs: Record<string, string>, fallback: string): string {
  if (typeof val === "string") {
    if (val.startsWith("#")) return val;
    if (defs[val] && defs[val].startsWith("#")) return defs[val];
    return fallback;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    return resolveColorRef(obj.dark ?? obj.light, defs, fallback);
  }
  return fallback;
}

/**
 * Loads custom OpenCode-compatible or flat JSON themes from ~/.gemini/agy-tui/themes/*.json
 */
export function loadCustomThemes(fallbackPalette: ThemePalette): AgyTheme[] {
  if (!existsSync(AGY_TUI_THEMES_DIR)) return [];
  const results: AgyTheme[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(AGY_TUI_THEMES_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }

  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(join(AGY_TUI_THEMES_DIR, file), "utf8")) as Record<
        string,
        unknown
      >;
      const defs = (raw.defs && typeof raw.defs === "object" ? raw.defs : {}) as Record<
        string,
        string
      >;
      const t = (raw.theme && typeof raw.theme === "object" ? raw.theme : raw) as Record<
        string,
        unknown
      >;
      const id = file.replace(/\.json$/, "").toLowerCase();
      const pick = (keys: string[], fb: string): string => {
        for (const k of keys) {
          if (t[k] !== undefined) return resolveColorRef(t[k], defs, fb);
        }
        return fb;
      };

      const palette: ThemePalette = {
        bg: pick(["background", "bg"], fallbackPalette.bg),
        bgPanel: pick(["backgroundPanel", "bgPanel"], fallbackPalette.bgPanel),
        bgElement: pick(["backgroundElement", "bgElement"], fallbackPalette.bgElement),
        bgElevated: pick(["backgroundMenu", "bgElevated", "backgroundElement"], fallbackPalette.bgElevated),
        border: pick(["border"], fallbackPalette.border),
        borderActive: pick(["borderActive", "primary"], fallbackPalette.borderActive),
        borderMuted: pick(["borderSubtle", "borderMuted"], fallbackPalette.borderMuted),
        text: pick(["text"], fallbackPalette.text),
        textBright: pick(["textBright", "text"], fallbackPalette.textBright),
        textMuted: pick(["textMuted"], fallbackPalette.textMuted),
        primary: pick(["primary"], fallbackPalette.primary),
        secondary: pick(["secondary"], fallbackPalette.secondary),
        accent: pick(["accent"], fallbackPalette.accent),
        success: pick(["success"], fallbackPalette.success),
        warning: pick(["warning"], fallbackPalette.warning),
        error: pick(["error"], fallbackPalette.error),
        info: pick(["info"], fallbackPalette.info),
        diffAdd: pick(["diffAdded", "success"], fallbackPalette.diffAdd),
        diffDel: pick(["diffRemoved", "error"], fallbackPalette.diffDel),
        syntaxKeyword: pick(["syntaxKeyword", "primary"], fallbackPalette.syntaxKeyword),
        syntaxString: pick(["syntaxString", "success"], fallbackPalette.syntaxString),
        syntaxNumber: pick(["syntaxNumber", "warning"], fallbackPalette.syntaxNumber),
        syntaxComment: pick(["syntaxComment", "textMuted"], fallbackPalette.syntaxComment),
        syntaxFunction: pick(["syntaxFunction", "secondary"], fallbackPalette.syntaxFunction),
        syntaxType: pick(["syntaxType", "accent"], fallbackPalette.syntaxType),
      };

      const name = typeof raw.name === "string" ? raw.name : id;
      results.push({
        id,
        name,
        description:
          typeof raw.description === "string"
            ? raw.description
            : `Custom OpenCode JSON theme (${file})`,
        source: "custom",
        elementBadge: "JSON",
        eikonBaseId: "neon-10",
        modelMatchers: [],
        borderStyle: "single",
        symbol: "◈",
        promptSymbol: "›",
        responseLabel: `◈ ${name}`,
        spinnerFrames: ["◌", "◔", "◑", "◕", "●", "◕", "◑", "◔"],
        thinkingVerbs: ["synthesizing", "tracing graph", "evaluating", "composing"],
        palette,
      });
    } catch {
      // skip malformed JSON
    }
  }
  return results;
}

export function buildSyntaxStyle(
  theme: AgyTheme,
  owner: Parameters<typeof SyntaxStyle.fromStyles>[1],
): SyntaxStyle {
  const p = theme.palette;
  return SyntaxStyle.fromStyles(
    {
      default: { fg: RGBA.fromHex(p.text) },
      conceal: { fg: RGBA.fromHex(p.borderMuted) },
      "markup.heading": { fg: RGBA.fromHex(p.primary), bold: true },
      "markup.heading.1": { fg: RGBA.fromHex(p.primary), bold: true },
      "markup.heading.2": { fg: RGBA.fromHex(p.accent), bold: true },
      "markup.heading.3": { fg: RGBA.fromHex(p.secondary), bold: true },
      "markup.heading.4": { fg: RGBA.fromHex(p.info), bold: true },
      "markup.heading.5": { fg: RGBA.fromHex(p.textBright), bold: true },
      "markup.heading.6": { fg: RGBA.fromHex(p.textMuted), bold: true },
      "markup.strong": { fg: RGBA.fromHex(p.textBright), bold: true },
      "markup.italic": { fg: RGBA.fromHex(p.text), italic: true },
      "markup.strikethrough": { fg: RGBA.fromHex(p.textMuted), strikethrough: true },
      "markup.raw": { fg: RGBA.fromHex(p.syntaxString), bg: RGBA.fromHex(p.bgElement) },
      "markup.raw.inline": { fg: RGBA.fromHex(p.accent), bg: RGBA.fromHex(p.bgElement) },
      "markup.list": { fg: RGBA.fromHex(p.primary), bold: true },
      "markup.list.checked": { fg: RGBA.fromHex(p.success), bold: true },
      "markup.list.unchecked": { fg: RGBA.fromHex(p.textMuted) },
      "markup.quote": { fg: RGBA.fromHex(p.textMuted), italic: true },
      "markup.link.label": { fg: RGBA.fromHex(p.info), underline: true },
      "markup.link.url": { fg: RGBA.fromHex(p.secondary), dim: true },
      keyword: { fg: RGBA.fromHex(p.syntaxKeyword), bold: true },
      string: { fg: RGBA.fromHex(p.syntaxString) },
      number: { fg: RGBA.fromHex(p.syntaxNumber) },
      boolean: { fg: RGBA.fromHex(p.syntaxNumber), bold: true },
      constant: { fg: RGBA.fromHex(p.syntaxNumber) },
      comment: { fg: RGBA.fromHex(p.syntaxComment), italic: true },
      function: { fg: RGBA.fromHex(p.syntaxFunction) },
      constructor: { fg: RGBA.fromHex(p.syntaxType), bold: true },
      type: { fg: RGBA.fromHex(p.syntaxType) },
      module: { fg: RGBA.fromHex(p.secondary) },
      property: { fg: RGBA.fromHex(p.info) },
      attribute: { fg: RGBA.fromHex(p.accent) },
      tag: { fg: RGBA.fromHex(p.primary) },
      embedded: { fg: RGBA.fromHex(p.text) },
      variable: { fg: RGBA.fromHex(p.text) },
      operator: { fg: RGBA.fromHex(p.accent) },
      punctuation: { fg: RGBA.fromHex(p.textMuted) },
    },
    owner,
  );
}
