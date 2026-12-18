# Static Publish — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Provides a zero-dependency static-site integrity auditor, canonical HTML `<head>` + OpenGraph template, `aeolus_browser` QA checklist, and host-specific publish/rollback commands.

---

## 1. Zero-Dependency Static Build Auditor (Python 3)

Scans a built `./dist` folder for broken internal links/assets, missing `<title>`/`meta description`/`og:image`/`alt` tags, `localhost` leaks, and oversized images (> 500 KB):

```bash
python3 - <<'PY' ./dist
import html.parser, json, os, pathlib, re, sys, urllib.parse

root = pathlib.Path(sys.argv[1]).resolve()
if not root.is_dir():
    raise SystemExit(f"Build directory not found: {root}")

class PageAuditor(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self.in_title = False
        self.h1_count = 0
        self.has_lang = False
        self.has_viewport = False
        self.has_desc = False
        self.has_canonical = False
        self.og = {}
        self.refs = []
        self.missing_alt = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html" and a.get("lang"):
            self.has_lang = True
        elif tag == "title":
            self.in_title = True
        elif tag == "h1":
            self.h1_count += 1
        elif tag == "meta":
            name = (a.get("name") or "").lower()
            prop = (a.get("property") or "").lower()
            if name == "viewport":
                self.has_viewport = True
            elif name == "description" and (a.get("content") or "").strip():
                self.has_desc = True
            elif prop.startswith("og:"):
                self.og[prop] = (a.get("content") or "").strip()
        elif tag == "link":
            rel = (a.get("rel") or "").lower()
            if "canonical" in rel and a.get("href"):
                self.has_canonical = True
            if a.get("href"):
                self.refs.append((tag, a["href"]))
        elif tag in {"a", "script", "img", "source"}:
            attr = "href" if tag == "a" else "src"
            if a.get(attr):
                self.refs.append((tag, a[attr]))
            if tag == "img" and "alt" not in a:
                self.missing_alt += 1

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data

def resolve_local(page_path: pathlib.Path, ref: str) -> bool:
    if ref.startswith(("#", "mailto:", "tel:", "data:", "javascript:", "http://", "https://", "//")):
        return True
    clean = urllib.parse.urlsplit(ref).path
    if not clean:
        return True
    target = (root / clean.lstrip("/")) if clean.startswith("/") else (page_path.parent / clean)
    target = target.resolve()
    if target.is_file():
        return True
    if target.is_dir() and (target / "index.html").is_file():
        return True
    if target.with_suffix(".html").is_file():
        return True
    return False

broken_refs = []
page_issues = []
localhost_leaks = []
large_assets = []
html_files = 0
total_files = 0

for p in sorted(root.rglob("*")):
    if not p.is_file():
        continue
    total_files += 1
    rel = str(p.relative_to(root))
    size_kb = round(p.stat().st_size / 1024, 1)
    if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"} and size_kb > 500:
        large_assets.append({"file": rel, "size_kb": size_kb})
    if p.suffix.lower() in {".html", ".css", ".js", ".mjs", ".json", ".xml"}:
        txt = p.read_text("utf-8", errors="ignore")
        if re.search(r"https?://(?:localhost|127\.0\.0\.1)(?::\d+)?", txt):
            localhost_leaks.append(rel)
    if p.suffix.lower() == ".html":
        html_files += 1
        parser = PageAuditor()
        parser.feed(txt)
        issues = []
        if not parser.has_lang: issues.append("missing html[lang]")
        if not parser.title.strip(): issues.append("missing <title>")
        if not parser.has_viewport: issues.append("missing viewport meta")
        if not parser.has_desc: issues.append("missing meta description")
        if parser.h1_count == 0: issues.append("missing <h1>")
        if parser.missing_alt > 0: issues.append(f"{parser.missing_alt} img(s) missing alt attr")
        if "og:image" in parser.og and not parser.og["og:image"].startswith("https://"):
            issues.append("og:image is not an absolute https:// URL")
        if issues:
            page_issues.append({"page": rel, "issues": issues})
        for tag, ref in parser.refs:
            if not resolve_local(p, ref):
                broken_refs.append({"page": rel, "tag": tag, "ref": ref})

print(json.dumps({
    "root": str(root),
    "total_files": total_files,
    "html_pages": html_files,
    "broken_internal_refs": broken_refs,
    "localhost_leaks": localhost_leaks,
    "page_metadata_issues": page_issues,
    "large_images_gt_500kb": large_assets,
}, indent=2))
PY
```

---

## 2. Production HTML `<head>` & OpenGraph Baseline

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Page Title — Studio Name</title>
    <meta name="description" content="Concise 120-160 character summary of the page." />
    <link rel="canonical" href="https://example.org/page/" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />

    <!-- OpenGraph / Social Cards (1200x630 PNG rendered via aeolus_render) -->
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://example.org/page/" />
    <meta property="og:title" content="Page Title — Studio Name" />
    <meta property="og:description" content="Concise social card description." />
    <meta property="og:image" content="https://example.org/assets/og-card.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>
```

---

## 3. Live `aeolus_browser` Multi-Viewport QA Protocol

1. **Start local preview on loopback:**
   `python3 -m http.server 8787 --bind 127.0.0.1 --directory ./dist`
2. **Desktop Pass (`1440x900`):**
   - Load `/` and each key subpage in `aeolus_browser`.
   - Assert `0` console errors, `0` uncaught exceptions, `0` failed asset requests (`4xx`/`5xx`).
   - Verify `document.documentElement.scrollWidth <= window.innerWidth`.
   - Tab through top nav and primary CTA to confirm visible keyboard focus styles.
   - Capture screenshot (`qa-desktop.png`) and inspect directly via `read_file`.
3. **Mobile Pass (`390x844`):**
   - Resize to `390x844`, reload, and verify `scrollWidth <= innerWidth` (no horizontal bleed from tables, `<pre>` code blocks, or wide images).
   - Open and close mobile nav drawer / interactive controls.
   - Capture screenshot (`qa-mobile.png`) and inspect via `read_file`.
4. **Cleanup:** Kill the local HTTP server and delete temporary QA screenshots outside the deliverable tree.

---

## 4. Hosting Deploy & Rollback Matrix (Confirmation-Gated)

Always obtain explicit user confirmation before executing any command in the Publish column:

| Platform | Preview / Dry-Run Command | Confirmation-Gated Production Publish | Instant Rollback Command |
|---|---|---|---|
| **Cloudflare Pages** | `wrangler pages deploy dist --project-name <proj> --branch preview` | `wrangler pages deploy dist --project-name <proj> --branch main` | Cloudflare Pages dashboard / API rollback to prior deployment ID, or redeploy previous git SHA |
| **Netlify** | `netlify deploy --dir=dist` | `netlify deploy --dir=dist --prod` | `netlify api restoreSiteDeploy --data '{"site_id":"<id>","deploy_id":"<prev>"}'` |
| **Vercel** | `vercel` (inspect preview URL) | `vercel --prod` | `vercel rollback <prev-deployment-url>` |
| **GitHub Pages** | Local `http.server` + PR preview artifact | `git push origin main` (triggers Pages Action) | `git revert <deploy-sha> && git push origin main` |
| **VPS / Static Host** | `rsync -avzn --delete dist/ user@host:/var/www/site/` | `rsync -avz --delete dist/ user@host:/var/www/site/` | Flip atomic release symlink (`ln -sfn /var/www/releases/<prev> /var/www/site/current`) |

---

## 5. Post-Deploy Live Smoke Verification

Run immediately after the approved deploy completes:

```bash
PROD_URL="https://example.org"
# 1. Verify root HTTP 200 + HTTPS + headers
curl -sSI "${PROD_URL}/" | head -n 15

# 2. Verify OpenGraph card image resolves with 200 OK
curl -sSI "${PROD_URL}/assets/og-card.png" | grep -iE '^(http/|content-type:|content-length:)'

# 3. Verify unknown path returns clean 404 (not 500 or raw directory listing)
curl -sSI "${PROD_URL}/__smoke_nonexistent_404__" | head -n 5
```

Finally, open `${PROD_URL}` once in `aeolus_browser` to confirm the live bundle renders with zero console errors and zero mixed-content warnings.
