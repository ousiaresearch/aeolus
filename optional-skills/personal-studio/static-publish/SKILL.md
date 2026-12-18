---
name: static-publish
description: Builds, audits, visually verifies across viewports via aeolus_browser and read_file, and safely publishes static websites, docs portals, and studio proofs. Use when preparing or shipping static sites.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Static Publish

Operational protocol for building, auditing, visually QA-testing, and safely shipping static websites, documentation portals, and interactive studio proofs.

A static site is never "ready" just because the build command exited `0`. Every release passes a local static integrity audit, live multi-viewport rendered verification via `aeolus_browser` + `read_file`, accessibility and performance checks, an explicit confirmation gate before touching any live host/branch/DNS, and a post-deploy smoke test. Pair with `aeolus-writer` when editorial copy tightening is needed and `aeolus_render` for generating OpenGraph/social preview cards.

## 1. Build & Deploy Target Decision Tree

| Hosting Target | Build Output & Config Files | Confirmation-Gated Publish Path |
|---|---|---|
| GitHub Pages | `dist/` or `docs/`, `.nojekyll`, optional `CNAME` | GitHub Actions workflow or `gh-pages` branch push |
| Cloudflare Pages | `dist/` or `public/`, `_headers`, `_redirects` | `wrangler pages deploy dist --project-name <name>` (preview branch first) |
| Netlify | `dist/`, `netlify.toml`, `_redirects` | `netlify deploy --dir=dist` (preview) -> `--prod` after confirmation |
| Vercel (Static) | `dist/`, `vercel.json` | `vercel` (preview URL) -> `vercel --prod` after confirmation |
| Self-hosted VPS / Object Storage | `dist/` with hashed assets | Dry-run `rsync -avzn --delete` first -> live sync only after confirmation |

## 2. Phase 1 — Clean Build & Pre-Publish Technical Audit

Build into a fresh output directory (e.g., `rm -rf ./dist && npm run build`) and run read-only static checks before booting the browser:

1. **Zero Dev-Host Leakage:** Scan built HTML/CSS/JS for accidental `localhost`, `127.0.0.1`, `file:///`, or unreplaced `TODO`/`PLACEHOLDER` strings.
2. **Internal Link & Asset Integrity:** Verify every local `<a href>`, `<img src>`, `<link href>`, `<script src>`, and CSS `url(...)` resolves to an existing file in the build directory (accounting for base-path prefixes like `/repo-name/` on GitHub Pages subpaths).
3. **HTML Semantics & Head Metadata:** Confirm every public HTML page includes:
   - `<!doctype html>`, `<html lang="en">` (or matching language), `<meta charset="utf-8">`, and `<meta name="viewport" content="width=device-width, initial-scale=1">`
   - Unique, non-empty `<title>` and `<meta name="description">`
   - `<link rel="canonical" href="https://...">` using the exact production origin
   - Complete OpenGraph (`og:title`, `og:description`, `og:type`, `og:url`, `og:image` with absolute HTTPS URL and verified asset file) + `twitter:card`
   - Working favicon (`favicon.svg` / `favicon.ico`) and clean `404.html` page
   - `robots.txt` and `sitemap.xml` when the site is intended for search indexing (or explicit `noindex` on private previews).

## 3. Phase 2 — Local Preview & Live Visual QA (`aeolus_browser` + `read_file`)

Never push straight to production without rendering the built output locally over HTTP:

1. **Serve the exact built artifact directory on loopback:**
   ```bash
   python3 -m http.server 8787 --bind 127.0.0.1 --directory ./dist
   ```
   (Always serve `./dist`, never source templates, so base paths, bundled CSS, and hashed assets match production.)
2. **Inspect via `aeolus_browser` across viewports:**
   - Test primary routes at **Desktop (`1440x900`)** and **Mobile (`390x844`)**.
   - Verify **0 console errors**, **0 uncaught exceptions**, and **0 HTTP 4xx/5xx asset responses** (catch missing fonts, favicons, SVGs, or broken JSON fetches).
   - Check zero horizontal scroll overflow on mobile (`document.documentElement.scrollWidth <= window.innerWidth`).
   - Click through primary navigation, mobile menu drawer, anchor links, dark/light toggle (if present), and interactive studio proofs/embeds.
   - Capture screenshots of key pages at both desktop and mobile widths.
3. **Visually review screenshots with `read_file`:**
   - Inspect typography hierarchy, image sharpness, spacing rhythm, card alignment, header/footer wrapping, and text contrast over backgrounds/hero imagery.
   - Terminate the local HTTP server and remove any temporary QA screenshots before publishing.

## 4. Phase 3 — Performance & Accessibility Baseline

Before approving a site for launch, verify these high-leverage fundamentals:
- **Layout stability (zero CLS):** Give `<img>`, `<video>`, and `<svg>` elements explicit `width`/`height` or CSS `aspect-ratio`; preload critical web fonts or set `font-display: swap`.
- **Asset weight hygiene:** Flag any single unoptimized PNG/JPEG > `500 KB` (convert photos to WebP/AVIF or compress cleanly) and apply `loading="lazy"` to below-the-fold images (never lazy-load the hero LCP image).
- **Keyboard & screen-reader basics:** Single `<h1>` per page with logical `h2`/`h3` progression; descriptive `alt` text on informative images (`alt=""` on purely decorative visuals); visible `:focus-visible` outlines on interactive links/buttons; proper `<button>` vs `<a href>` semantics; body contrast >= `4.5:1`; respect `@media (prefers-reduced-motion: reduce)`.

## 5. Phase 4 — Confirmation-Gated Publish & Post-Deploy Smoke Test

**Hard Safety Gate:** Building, auditing, and previewing locally are safe and read-only externally. **Deploying to production hosts, pushing to deployment branches (`main`/`gh-pages`), purging CDNs, or modifying DNS/CNAME records MUST NEVER run without explicit user confirmation.**

Before requesting approval, present a compact **Pre-Deploy Readiness Brief**:
- Built directory, total file count, and largest assets
- Static link/meta/HTML audit status (0 broken internal links, OpenGraph verified)
- Live `aeolus_browser` QA summary (Desktop `1440x900` + Mobile `390x844`, 0 console errors, 0 404s, visual review via `read_file`)
- Exact target host/URL, publish command, and rollback procedure

### Post-Deploy Smoke Verification (Immediately After Approved Deploy)
1. Check live HTTP status and headers (`curl -sSI https://<prod-domain>/ | head -n 15`): confirm `200 OK`, HTTPS redirect, and expected `content-type`/`cache-control`.
2. Open the live production URL in `aeolus_browser`: verify updated content is live, **0 console errors**, **0 mixed-content warnings**, **0 broken assets**, and clean custom `404` behavior on a nonexistent path.
3. Verify `og:image` URL returns `200 OK` with `image/*` content type.

## 6. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Concrete Guardrail |
|---|---|---|
| Root-relative paths break on subpath deploy | CSS/images 404 on `user.github.io/repo/` | Configure base URL cleanly and test `./dist` under matching subpath locally |
| Dev-only `localhost` URLs shipped | Broken fonts, embeds, or API fetches in production | Grep `./dist` for `localhost`, `127.0.0.1`, and `file://` during Phase 1 |
| Missing `og:image` absolute URL | Blank preview cards on Telegram/X/Slack shares | Always use full `https://...` URL in `og:image` and verify HTTP 200 post-deploy |
| Mobile horizontal overflow | Page slides sideways on `390px` screens due to wide code blocks or tables | Assert `scrollWidth <= innerWidth` in `aeolus_browser` and visually inspect mobile PNG |
| Unoptimized multi-MB hero images | Slow first paint and blank hero flash on mobile | Enforce image size audit (> 500 KB flagged), explicit dimensions, and modern formats |
| Blind production push | Broken layout or missing CNAME wipes live site | Mandatory preview/local QA + explicit confirmation gate + documented rollback command |

## 7. Verification Checklist & Handoff Format

Before closing a static publish task, verify:
- [ ] Fresh production build succeeded with zero `localhost`/placeholder leaks.
- [ ] Zero broken internal links/assets; HTML semantics, canonical URL, favicon, and OpenGraph tags verified.
- [ ] Local preview passed `aeolus_browser` QA at Desktop (`1440x900`) and Mobile (`390x844`) with 0 console errors, 0 failed requests, and 0 horizontal overflow.
- [ ] Screenshots visually inspected via `read_file`; accessibility and image-weight baselines checked.
- [ ] Explicit user confirmation received before any live publish/branch/DNS mutation.
- [ ] Post-deploy live URL smoke test passed (`200 OK`, HTTPS, 0 console errors, live `og:image`).

**Handoff Format:** Report built directory & commit SHA, static audit results, `aeolus_browser` + `read_file` visual QA summary (viewports + error counts), live published URL(s), post-deploy smoke test result, and exact rollback command.

See [Extended Playbook & Checklists](./references/playbook.md) for the drop-in static link/metadata/asset Python auditor, HTML `<head>` OpenGraph template, multi-viewport QA script, and hosting deploy/rollback matrix.
