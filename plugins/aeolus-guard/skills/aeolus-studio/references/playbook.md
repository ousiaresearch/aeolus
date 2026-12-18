# Aeolus Studio — Extended Playbook & Checklists

Companion reference for [SKILL.md](../SKILL.md). Use these design tokens, SVG/HTML templates, `aeolus_render` recipes, and prompt-engineering structures for high-craft visual deliverables.

## 1. Ousia Design Token Reference

### Field Dark Palette (Technical Diagrams, Dashboards, Dark Cards)
| Token | Hex | Usage |
|---|---|---|
| `bg.canvas` | `#0B0E14` | Primary canvas background |
| `bg.surface` | `#131924` | Node boxes, cards, callout panels |
| `bg.elevated` | `#1B2333` | Active states, header bars, code chips |
| `border.subtle` | `#243044` | Hairline `1px` borders and dividers |
| `ink.primary` | `#E8EDF5` | Headings and primary labels |
| `ink.secondary` | `#9AA7BC` | Subtitles, metadata, axis labels |
| `accent.primary` | `#38BDF8` | Primary flow arrows, active highlight |
| `accent.warn` | `#F59E0B` | Caution nodes, quota/cost highlights |
| `accent.ok` | `#34D399` | Healthy status, verified transitions |
| `accent.danger` | `#F87171` | Failure paths, blocked states |

### Paper Palette (Editorial Briefs, Executive Reports, Printable SVGs)
| Token | Hex | Usage |
|---|---|---|
| `bg.canvas` | `#F7F5F0` | Warm vellum page background |
| `bg.surface` | `#FFFFFF` | Card plates and diagram nodes |
| `border.subtle` | `#DDD6C8` | Crisp hairline borders |
| `ink.primary` | `#161922` | Headlines and core text |
| `ink.secondary` | `#5B6472` | Captions, dates, footnotes |
| `accent.primary` | `#1D4ED8` | Primary emphasis and links |
| `accent.editorial` | `#B45309` | Highlight tags and key callouts |

## 2. `aeolus_render` Recipes

### Recipe A: Executive Summary Card (Telegram / Mobile)
Call `aeolus_render` with:
- `kind`: `"card"`
- `title`: `"Release Readiness — v2.4"`
- `subtitle`: `"As of 2026-12-18 · 3 Checks Passed"`
- `theme`: `"ousia"` (or `"vellum-light"` for light editorial style)
- `badges`: `["Tests: 142/142", "Lint: 0", "Audit: Grade A"]`
- `sections`:
  - `{ heading: "Shipped", items: ["Zero-key RSS cursor engine", "Fair-budget log triage"] }`
  - `{ heading: "Open Risks", items: ["Staging webhook latency +120ms"] }`

Then inspect the returned PNG path with `read_file`, and on Telegram deliver via `<aeolus-send-file>`.

### Recipe B: Compact Architecture Plate
Call `aeolus_render` with:
- `kind`: `"diagram"`
- `title`: `"Aeolus Ingestion Pipeline"`
- `subtitle`: `"Change-Only Radar Flow"`
- `theme`: `"ousia"`
- `mermaidLike`:
  ```text
  A[RSS / Web Sources] --> B[Fingerprint Diff]
  B --> C[Changed Only?]
  C --> D[Synthesize Brief]
  D --> E[Commit Cursors]
  ```

## 3. Clean Mermaid Templates (100% Supported Syntax)

### Architecture Flow (`flowchart LR`)
```mermaid
flowchart LR
  user["User Request (Telegram / CLI)"] --> router["Aeolus Router"]
  router --> cache["Local Cache (Zero Token)"]
  router --> agent["Antigravity Runtime (agy)"]
  agent --> tools["MCP Tools (Scoped)"]
  tools --> out["Verified Delivery"]
```

### Protocol Sequence (`sequenceDiagram`)
```mermaid
sequenceDiagram
  participant U as User
  participant A as Aeolus
  participant S as Source Feed
  U->>A: Watch release notes
  A->>S: Conditional GET (ETag)
  S-->>A: 304 Not Modified
  A-->>U: Silent (no quota spent)
```

### Quantitative Chart (`xychart-beta`)
```mermaid
xychart-beta
  title "Median Latency by Stage (ms, 2026-12-18)"
  x-axis ["Fetch", "Diff", "Render", "Deliver"]
  y-axis "Milliseconds" 0 --> 500
  bar [140, 12, 260, 85]
```

## 4. Hand-Crafted SVG Blueprint

When Mermaid is too rigid (slides, executive architecture plates, exact typography), build a standalone `.svg`:
- **Canvas:** Explicit `viewBox="0 0 1200 675"` (`16:9`) or `viewBox="0 0 1080 1080"` (`1:1` for Telegram).
- **Safe Margins:** Keep all content inside `x: 48..1152`, `y: 48..627`.
- **Grid Alignment:** Snap boxes and connectors to an `8px` grid; give every box `rx="12"`, `stroke-width="1.5"`, and `>=16px` internal padding.
- **Typography:** Use system font stacks (`Inter, -apple-system, BlinkMacSystemFont, sans-serif` and `JetBrains Mono, ui-monospace, monospace`) so rendering works cleanly offline without external font requests.
- **Arrowheads:** Define clean `<marker id="arrow" ...>` elements inside `<defs>` and terminate edges cleanly at box boundaries (never overlapping text).
- **Visual Check:** If rendering to PNG or inspecting layout in Chrome, preview via `aeolus_browser` and inspect the screenshot with `read_file`.

## 5. Interactive HTML Brief Blueprint

For multi-view comparisons, interactive timelines, or filterable research briefs:
- Ship a **single self-contained `.html` file** (inline `<style>` and `<script>`, zero external CDN dependencies so it works offline and never breaks on blocked hosts).
- Include:
  1. Crisp masthead with title, observation date (`As of YYYY-MM-DD`), and key KPI badges.
  2. Responsive CSS Grid layout (`max-width: 1120px`, clean mobile stacking below `720px`).
  3. Lightweight client-side filter/tab switching (vanilla JS, accessible `aria-selected` states, keyboard navigation).
  4. Print-friendly `@media print` rules so the brief exports cleanly to PDF.
- Always open/render via `aeolus_browser` (or save and inspect) to verify layout and console zero-errors before delivery.

## 6. Prompt Engineering for `image-generator` (Zero-Key Nano Banana)

Structure every artwork prompt with six explicit slots:
1. **Subject & Action:** Exact focal object or scene (concrete nouns, not abstract buzzwords).
2. **Style & Medium:** Editorial ink illustration, isometric technical diorama, risograph print, architectural axonometric, etc.
3. **Composition & Framing:** Rule of thirds, centered hero object, clean negative space on top/sides, aspect ratio (`16:9`, `4:3`, `1:1`, `3:4`).
4. **Lighting & Palette:** Anchor directly to Ousia Field Dark (`deep obsidian #0B0E14, slate blue, warm amber rim light`) or Paper (`warm off-white vellum, charcoal ink lines, muted cobalt accent`).
5. **Texture & Craft:** Matte paper grain, crisp linework, subtle depth of field, high-contrast studio lighting.
6. **Negative Guardrails:** Explicitly state `"no embedded text, no labels, no watermarks, no UI gibberish, clean uncluttered edges"`.

### Worked Prompt Example
> Editorial technical illustration of a precision brass-and-obsidian anemometer resting on a minimalist dark slate desk, crisp rim lighting in cool cyan and warm amber, Field Dark obsidian background, balanced negative space on the left third, fine architectural ink linework with subtle matte texture, 16:9 widescreen composition, no text, no numbers, no watermarks.

## 7. Visual QA Checklist (When Calling `read_file` on Output)

Inspect every generated or rendered PNG against these six checks:
1. **Legibility:** Can every label be read effortlessly at phone width without zooming?
2. **Zero Overlap:** Do any arrows, badges, or legends collide with text or box borders?
3. **Spelling & Numbers:** Are all rendered labels, units, and dates 100% exact?
4. **Contrast:** Does body text stand out sharply against its surface (`>=4.5:1`)?
5. **Visual Honesty:** Are bar heights, proportions, and directional arrows truthful to the underlying data?
6. **Aspect & Crop:** Are all four margins balanced with zero clipped titles or cut-off footers?
