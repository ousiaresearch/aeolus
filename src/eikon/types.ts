export type EikonPresetMode = "braille" | "d30" | "dense-ref" | "custom";

export interface EikonStateRange {
  s: string;
  b: number;
  c: number;
}

export interface EikonDiagnostics {
  verdict?: string;
  frame_count?: number;
  width?: number;
  height?: number;
  fill_ratio_mean?: number;
  heavy_ratio_mean?: number;
  light_ratio_mean?: number;
  braille_ratio_mean?: number;
  unique_glyphs_mean?: number;
  motion_char_diff_mean?: number;
  preset?: string;
  source?: string;
}

export interface EikonAsset {
  id: string;
  baseId: string;
  name: string;
  preset: EikonPresetMode;
  source: "elemental" | "user" | "ousia-film";
  path: string;
  grid: { w: number; h: number };
  states: string[];
  ranges: EikonStateRange[];
  frames: string[][];
  diagnostics?: EikonDiagnostics;
  polarity: "light-on-dark" | "ink-on-paper";
}

export interface EikonCatalogEntry {
  id: string;
  baseId: string;
  name: string;
  preset: EikonPresetMode;
  source: "elemental" | "user" | "ousia-film";
  path: string;
  grid: { w: number; h: number };
  frameCount: number;
  states: string[];
  diagnostics?: EikonDiagnostics;
  polarity: "light-on-dark" | "ink-on-paper";
}
