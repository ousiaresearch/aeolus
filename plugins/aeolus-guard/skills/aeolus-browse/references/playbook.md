# Aeolus Browse — Extended Playbook & Checklists

Companion reference for [SKILL.md](../SKILL.md). Use these viewport presets, interaction recipes, debugging checklists, and QA report templates for reliable browser verification.

## 1. Viewport & Capture Presets

| Preset | `width` | `height` | `fullPage` | Best For |
|---|---|---|---|---|
| **Desktop Standard** | `1280` | `800` | `false` | Above-the-fold hero, nav bar, dashboards, modal placement |
| **Desktop Full Audit** | `1280` | `800` | `true` | Long marketing pages, interactive HTML briefs, footer/spacing checks |
| **Mobile Portrait** | `390` | `844` | `false` | Phone viewport QA, horizontal overflow detection, tap target spacing |
| **Mobile Full Scroll** | `390` | `844` | `true` | Checking responsive stacking across entire article or checkout layout |
| **Tablet Split** | `768` | `1024` | `false` | Mid-breakpoint layout bugs where desktop nav collides with mobile drawer |

Note: `aeolus_browser` rotates saved screenshots up to `MAX_SAVED_SCREENSHOTS = 20` inside Aeolus's screenshot folder. Copy any screenshot you want preserved long-term into the workspace or artifact directory before running 20+ additional captures.

## 2. Deterministic Interaction Step Blueprints (`action: "interact"`)

Keep every interaction script short, atomic, and self-asserting:

### Pattern A: Search / Filter Flow Verification
```json
{
  "action": "interact",
  "url": "http://localhost:3000/items",
  "allowLocalhost": true,
  "width": 1280,
  "height": 800,
  "waitMs": 500,
  "steps": [
    { "op": "assert_text", "selector": "h1", "value": "Inventory" },
    { "op": "fill", "selector": "input[data-testid='search-box']", "value": "anemometer" },
    { "op": "wait", "ms": 300 },
    { "op": "assert_text", "selector": "[data-testid='results-list']", "value": "Anemometer" }
  ]
}
```

### Pattern B: Modal / Drawer Toggle Check
```json
{
  "action": "interact",
  "url": "http://localhost:5173/",
  "allowLocalhost": true,
  "width": 390,
  "height": 844,
  "steps": [
    { "op": "click", "selector": "button[aria-label='Open settings']" },
    { "op": "wait", "ms": 250 },
    { "op": "assert_text", "selector": "[role='dialog']", "value": "Preferences" }
  ]
}
```

### Pattern C: Validation Error Verification (Safe Non-Destructive Form Test)
```json
{
  "action": "interact",
  "url": "http://localhost:3000/contact",
  "allowLocalhost": true,
  "steps": [
    { "op": "fill", "selector": "input[name='email']", "value": "not-an-email" },
    { "op": "click", "selector": "button[type='submit']" },
    { "op": "wait", "ms": 250 },
    { "op": "assert_text", "selector": "[role='alert']", "value": "valid email" }
  ]
}
```

## 3. Console & Runtime Error Triage Guide

Inspect `consoleErrors`, `exceptions`, and `consoleWarnings` on every single run:

| Diagnostic Signal | Likely Root Cause | Immediate Next Check |
|---|---|---|
| `Uncaught TypeError: Cannot read properties of undefined` | Missing null guard or API payload shape mismatch | Inspect network/API mock or component render branch in source code |
| `Hydration failed` / `Text content does not match` | SSR/CSR mismatch (dates, random IDs, window-only state) | Check server-rendered markup vs. client `useEffect` initialization |
| `Failed to load resource: 404` | Broken asset path, missing bundle chunk, wrong base URL | Verify build output paths and public static asset directory |
| `CORS policy` / `net::ERR_CONNECTION_REFUSED` | Backend API down or wrong origin allowlist on local dev | Verify API server port and local proxy configuration |
| `ChunkLoadError` / `SyntaxError: Unexpected token '<'` | SPA fallback returned `index.html` instead of JS chunk | Check dev server route fallback and asset prefix |

## 4. Visual Inspection Checklist (When Calling `read_file` on Screenshot)

Review every captured PNG systematically from top to bottom:
1. **Route & Content Match:** Does the painted screen match the intended route, title, and data state?
2. **Overflow & Clipping:** Are any headings, badges, tables, or buttons clipped at the right edge or forcing horizontal scroll?
3. **Hierarchy & Contrast:** Are primary CTAs, labels, and dark/light text readable without squinting?
4. **Media & Fonts:** Did images, SVGs, and icons render crisply (no broken-image icons or collapsed `0x0` canvases)?
5. **Overlays & Z-Index:** Are modals, tooltips, and sticky headers properly layered without hiding active inputs?
6. **Zero Gated/Challenge Screens:** Confirm the screenshot shows the actual application—not a Cloudflare interstitial, login prompt, or consent blocker hiding the UI.

## 5. QA Handoff Report Template (Observed vs. Expected)

```markdown
## Browser QA Report — <Page or Flow Name>
- **Target URL:** `<requested url>` -> **Final URL:** `<finalUrl>`
- **Viewport:** `1280x800` (`fullPage: false`) | **Status:** `PASS` / `FAIL` / `BLOCKED`
- **Screenshot Verified:** `[screenshot.png](file:///abs/path/to/screenshot.png)` (inspected via `read_file`)

### Observed vs. Expected
| Check | Expected | Observed | Verdict |
|---|---|---|---|
| Initial route render | Dashboard heading + 3 KPI cards | Heading + 3 cards rendered cleanly | PASS |
| Search filter `"anemometer"` | Filters list to 1 matching row | `assert_text` matched 1 row | PASS |
| Mobile layout (`390x844`) | Single-column cards, no horizontal overflow | Action button clipped 18px on right | FAIL |

### Runtime Diagnostics
- **Uncaught Exceptions:** `0` (or verbatim error string)
- **Console Errors:** `0` (or count + exact first error)
- **Console Warnings:** `1` (`React Router future flag warning` — non-blocking)

### Step Trace (`stepResults`)
1. `assert_text h1 "Inventory"` -> OK
2. `fill input[data-testid='search-box']` -> OK
3. `assert_text [data-testid='results-list'] "Anemometer"` -> OK

### Recommended Fix / Next Action
- Add `min-w-0 flex-wrap` on `.card-actions` in `src/components/ItemCard.tsx`, then re-run the `390x844` screenshot check.
```

## 6. Worked Scenarios

### Scenario 1: Local Dev Server Visual Regression Check
- **Goal:** Confirm a new Field Dark dashboard route renders cleanly at desktop and mobile widths on `http://localhost:4321/dashboard`.
- **Execution:**
  1. Confirm dev server is listening on port `4321`.
  2. Call `aeolus_browser` with `action: "screenshot"`, `url: "http://localhost:4321/dashboard"`, `allowLocalhost: true`, `width: 1280`, `height: 800`, `fullPage: true`.
  3. Call `read_file` on `screenshotPath` to inspect layout; verify `consoleErrors.length === 0` and `exceptions.length === 0`.
  4. Repeat at `width: 390`, `height: 844`, `fullPage: false` and call `read_file` on the mobile screenshot.
  5. Deliver the **Observed vs. Expected** QA table with clickable links to both inspected PNGs.

### Scenario 2: Encountering an Anti-Bot / CAPTCHA Gate
- **Goal:** User asks to inspect live pricing on a public site that presents a Cloudflare Turnstile / human-verification interstitial.
- **Execution:**
  1. Initial `aeolus_browser` `inspect` returns title `"Just a moment..."` and challenge text.
  2. **Hard stop immediately.** Do not click challenge checkboxes, add long waits, or retry with altered headers.
  3. Report: `"Blocked: <url> presented an anti-bot verification challenge. Please open it directly in your browser (or paste/save the page text) so I can analyze it."`

### Scenario 3: Silent Runtime Error Behind a Painted Page
- **Goal:** User says "the settings button does nothing."
- **Execution:**
  1. Run `aeolus_browser` `interact` clicking `button[data-testid='save-settings']` and asserting `"Saved"`.
  2. `assert_text` fails while `exceptions` captures `TypeError: Cannot read properties of null (reading 'timezone')`.
  3. Inspect `screenshotPath` with `read_file` to confirm no user-facing toast appeared, then report the exact uncaught exception and failing step so the engineer can fix the root cause directly.
