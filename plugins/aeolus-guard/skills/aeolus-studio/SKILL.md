---
name: aeolus-studio
description: Visual communication, architecture diagramming, rendered retina cards, standalone SVGs, interactive HTML briefs, and bespoke imagery using image-generator, aeolus_render, aeolus_generate_image, and Mermaid. Use for visual deliverables.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Studio

Operational craft guide for producing publication-grade diagrams, visual cards, interactive HTML briefs, and bespoke imagery inside Aeolus. Follows Ousia Research's **Field Dark** and **Paper** visual craft: high contrast, crisp hierarchy, honest data labels, generous whitespace, and zero decorative clutter.

For color tokens, SVG layout grids, `aeolus_render` payload recipes, prompt formulas, and worked visual examples, see [Extended Playbook & Checklists](./references/playbook.md).

## When to Use

- System architecture diagrams, request-flow sequences, state machines, ER schemas, or quantitative charts.
- Executive visual summary cards or Telegram-ready 2x retina PNG plates (`aeolus_render`).
- Standalone interactive HTML briefs, dashboards, or visual explainers.
- Bespoke illustrations, hero artwork, editorial plates, or concept imagery (`image-generator` first).
- **Delegate elsewhere:** For animated 32-bit pixel-art companion sprites and Telegram activity loops (`aeolus_embody_compile`), use the dedicated `embody` skill instead.

## Medium Selection Decision Tree

Pick the exact visual medium that best preserves legibility, editability, and rendering accuracy:

| Need | Best Medium | Tool / Output | Why |
|---|---|---|---|
| Architecture flow, sequence, state machine, ER diagram, simple chart inside Markdown | **Mermaid** | Fenced `mermaid` block | Fast, diffable, text-native, renders directly in Markdown artifacts |
| Mobile/Telegram visual card, compact architecture plate, or themed status digest | **2x Retina Visual Card** | `aeolus_render` (`kind`: `card`, `diagram`, `briefing_card`) | Offline 2x retina PNG styled in user's active theme (or `ousia` / `vellum-light` / `neon`), ready for `<aeolus-send-file>` |
| Precision technical diagram with exact typography, badges, callouts, or print/slide quality | **Hand-Crafted SVG** | `.svg` file (optionally rasterized/verified via `aeolus_browser`) | Exact pixel alignment, crisp vectors, Field Dark or Paper palettes, zero text garbling |
| Interactive explainer, filterable table, multi-tab visual brief, or live data deck | **Interactive HTML Brief** | Self-contained `.html` file (inline CSS/JS, zero external CDN dependency) | Rich interactive hierarchy; visually check via `aeolus_browser` `screenshot` (`allowLocalhost` or `file://` preview) |
| Bespoke illustration, editorial artwork, concept art, atmospheric scene | **Generated Imagery** | `image-generator` subagent (FIRST) -> `aeolus_generate_image` (BYO fallback) | Zero-key Nano Banana runs on first-party `agy` quota; BYO fallback only when user explicitly asks for OpenAI or Fal.ai |

## Strict Tool & Format Rules

### 1. Image Generation Precedence (Zero-Key First)
- **Always prefer the `image-generator` subagent first** (zero-key Nano Banana on first-party quota).
- Only call `aeolus_generate_image` (`prompt`, `provider`: `auto|openai|fal`, `size`: `1024x1024|1536x1024|1024x1536`, `filename`) when the user explicitly requests OpenAI/Fal.ai or `image-generator` is unavailable.
- Never ask raster image generators to render dense multi-sentence text, tables, or complex architecture labels—use SVG, Mermaid, or `aeolus_render` for text-heavy visuals.

### 2. Mermaid Safety Rules (Zero Syntax Errors)
Only use the six supported Mermaid diagram types:
- `flowchart TD` / `flowchart LR` (or `graph TD` / `graph LR`)
- `sequenceDiagram`
- `stateDiagram-v2`
- `classDiagram`
- `erDiagram`
- `xychart-beta`

Mandatory syntax guards:
- **Quote every node label containing special characters** (`()`, `[]`, `:`, `/`, `-`): write `api["Gateway (HTTP/2)"]`, never `api[Gateway (HTTP/2)]`.
- **Never put HTML tags** (`<br/>`, `<b>`, `<span>`) inside Mermaid labels.
- **No unsupported diagram types** (`gantt`, `timeline`, `mindmap`, `quadrantChart`, `sankey`, `gitGraph`). Use a structured `flowchart LR` or Markdown table instead.
- Keep diagrams scannable: `<=12` nodes per diagram; split larger systems into overview + subsystem views.

### 3. `aeolus_render` Visual Cards
Use `aeolus_render` when delivering compact visual artifacts to Telegram or terminal companions:
- `kind: "card"` with `title`, `subtitle`, `badges`, `sections: [{ heading, items }]`, and optional `theme` (`ousia`, `vellum-light`, `neon`, or omit for active theme).
- `kind: "diagram"` with `mermaidLike` (e.g., `'A[Client] --> B[Router]\nB --> C[Worker]'`) or explicit `nodes` and `edges`.
- `kind: "briefing_card"` for crisp daily status cards.

## Ousia Visual Craft Principles

Apply these standards across SVGs, HTML briefs, `aeolus_render` cards, and art direction:

1. **Choose One Coherent Surface:**
   - **Field Dark** (technical architecture, telemetry, dark-mode companions): deep obsidian canvas (`#0B0E14`), elevated slate cards (`#131924`), hairline borders (`#243044`), crisp alabaster ink (`#E8EDF5`), restrained single accent (amber `#F59E0B` or cyan `#38BDF8`).
   - **Paper** (editorial briefs, printables, light reports): warm vellum canvas (`#F7F5F0`), pure white plates (`#FFFFFF`), ink charcoal (`#161922`), muted graphite captions (`#5B6472`), terracotta or deep cobalt accent (`#1D4ED8`).
2. **Typography & Contrast:** Maintain `>=4.5:1` text contrast, max 2 font families (clean geometric sans + monospace for IDs/metrics), clear 3-level scale (title, section label, body/caption), and generous padding (`>=24px` outer margins, `>=16px` card gutters).
3. **Honest Data Representation:** Start bar/line charts at honest baselines (zero baseline for bar charts), label units explicitly (`ms`, `USD`, `%`), show exact dates (`As of YYYY-MM-DD`), and never invent placeholder numbers.
4. **Zero Chartjunk:** Omit pointless 3D extrusions, busy drop shadows, rainbow gradients, and redundant legends when direct data labels are cleaner.

## 5-Step Production & Verification Workflow

1. **Clarify Audience & Delivery Surface:** Mobile/Telegram (portrait/square, concise text) vs. Desktop/Artifact (landscape `16:9` or `4:3`, richer density).
2. **Draft Structure Before Pixels:** Outline nodes, relationships, hierarchy, or visual composition in plain text first to confirm zero clutter.
3. **Produce via Selected Tool:**
   - Mermaid block in Markdown, OR
   - `aeolus_render` PNG card, OR
   - Standalone `.svg` / `.html` saved in workspace or artifact directory, OR
   - `image-generator` subagent with concrete art direction (subject, framing, lighting, palette, aspect ratio, "no text/watermarks").
4. **Mandatory Visual Verification (`read_file`):**
   - For **every** generated PNG (`image-generator`, `aeolus_generate_image`, `aeolus_render`) or rendered browser screenshot (`aeolus_browser`), call `read_file` on the image path to inspect it directly.
   - Check for: clipped labels, overlapping arrows, unreadable contrast, distorted anatomy/artifacts, or garbled text. Fix and re-verify before sending.
5. **Safe Delivery:**
   - **Telegram:** Emit `<aeolus-send-file path="/abs/path/to/file.png" caption="..." />` (or exact tag syntax expected by the active Telegram relay) using a verified existing file path.
   - **Terminal / Artifact:** Link the saved file with a clickable `file://` Markdown link (and copy into the artifact directory if embedding inside an artifact).

## Failure Modes & Recovery Matrix

| Failure Mode | Symptom | Correct Response |
|---|---|---|
| Mermaid parse failure | Unquoted parens/brackets or HTML tags break diagram rendering | Quote all complex labels (`id["Auth (OAuth2)"]`), strip HTML tags, confirm diagram type is in the 6 supported types |
| Garbled text inside generated artwork | Raster image contains misspelled labels | Regenerate artwork text-free via `image-generator`, or switch to SVG / `aeolus_render` for text-bearing graphics |
| Clipped or overcrowded SVG/card | Text overflows container or arrows cross chaotically | Increase `viewBox` width/padding, shorten labels to `<=4` words, split into 2 clear diagrams |
| `aeolus_generate_image` missing key | Tool reports neither OpenAI nor Fal key configured | Switch immediately to the zero-key `image-generator` subagent |
| Unverified blind send | Sending an image path without inspecting it | Always inspect with `read_file` first; confirm file exists and passes visual QA |

## Anti-Patterns (Never Do These)

- **Defaulting to BYO `aeolus_generate_image`** when zero-key `image-generator` can fulfill the request on first-party quota.
- **Using raster AI art for architecture diagrams** instead of Mermaid, SVG, or `aeolus_render`.
- **Shipping uninspected visuals** without calling `read_file` on the rendered PNG.
- **Using unsupported Mermaid types** (`gantt`, `timeline`, `mindmap`) or HTML `<br/>` tags inside node labels.
- **Re-implementing companion sprite animation here** instead of invoking the `embody` skill.

## Pre-Delivery Verification Checklist

- [ ] Medium fits the content (Mermaid / `aeolus_render` / SVG / HTML / `image-generator`).
- [ ] `image-generator` was preferred over BYO `aeolus_generate_image` unless BYO was explicitly requested.
- [ ] Every generated or rendered PNG was visually inspected with `read_file` and has no clipped text or visual defects.
- [ ] Mermaid uses only supported diagram types, quoted special-character labels, and zero HTML tags.
- [ ] Visual follows Ousia Field Dark or Paper craft: high contrast, generous whitespace, honest labels/units, dated data.
- [ ] Delivered safely for the active surface (`<aeolus-send-file>` on Telegram, verified `file://` path on desktop).
