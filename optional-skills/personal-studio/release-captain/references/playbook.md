# Release Captain — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Contains drop-in pre-release readiness scripts, version-parity checks, bundle-parity verification commands, commit-to-changelog pipelines, and ecosystem publish/rollback matrices.

---

## 1. Pre-Release Readiness & Version Parity Script

Run this read-only audit before creating any release commit or tag:

```bash
#!/usr/bin/env bash
set -euo pipefail

EXPECTED_VER="${1:?Usage: check-release.sh <x.y.z>}"
echo "== 1. Git Cleanliness & Branch =="
BRANCH=$(git rev-parse --abbrev-ref HEAD)
SHA=$(git rev-parse --short HEAD)
echo "Branch: ${BRANCH} | HEAD: ${SHA}"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "FAIL: Working tree is not clean." >&2
  git status --short
  exit 1
fi

echo "== 2. Tag Collision Check =="
if git rev-parse "v${EXPECTED_VER}" >/dev/null 2>&1; then
  echo "FAIL: Tag v${EXPECTED_VER} already exists." >&2
  exit 1
fi

echo "== 3. Manifest Version Parity =="
python3 - "$EXPECTED_VER" <<'PY'
import json, pathlib, sys

expected = sys.argv[1]
candidates = [
    "package.json",
    "plugins/aeolus-guard/.claude-plugin/plugin.json",
    "plugins/aeolus-guard/.gemini-plugin/plugin.json",
]
mismatches = []
checked = []
for rel in candidates:
    p = pathlib.Path(rel)
    if not p.exists():
        continue
    data = json.loads(p.read_text("utf-8"))
    ver = data.get("version")
    checked.append((rel, ver))
    if ver != expected:
        mismatches.append((rel, ver))

for rel, ver in checked:
    print(f"  {rel}: {ver}")
if mismatches:
    print(f"FAIL: Version mismatch vs {expected}: {mismatches}", file=sys.stderr)
    sys.exit(1)
PY
echo "PASS: Pre-release git and manifest parity checks clean."
```

---

## 2. Deterministic Artifact Checksums & Bundle Parity

### Tarball / npm Package Inspection
```bash
# Inspect exact files that will be packed into an npm release
npm pack --dry-run 2>&1 | tail -n 80

# Guard against accidental leak of local env/key/scratch files
npm pack --dry-run 2>&1 | grep -E '(\.env|\.pem|\.key|\.DS_Store|scratch/|tmp/)' && {
  echo "FAIL: Sensitive or scratch file detected in package tarball!" >&2
  exit 1
} || echo "PASS: Package file allowlist clean."
```

### Compiled Binary Asset Parity & Checksums
```bash
# Verify binary version matches target version exactly
BUILT_VER=$("./dist-release/${BIN_NAME}" --version | awk '{print $NF}')
test "${BUILT_VER}" = "${EXPECTED_VER}" || {
  echo "FAIL: Binary reported '${BUILT_VER}', expected '${EXPECTED_VER}'" >&2
  exit 1
}

# Generate and immediately verify SHA-256 manifest
(
  cd dist-release
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum * > SHA256SUMS.txt
    sha256sum -c SHA256SUMS.txt
  else
    shasum -a 256 * > SHA256SUMS.txt
    shasum -a 256 -c SHA256SUMS.txt
  fi
)
```

---

## 3. Commit-Grounded Changelog Extraction

Generate a clean candidate list from the verified tag range so zero unmerged features leak into notes:

```bash
PREV_TAG=$(git describe --tags --abbrev=0 2>/dev/null || git rev-list --max-parents=0 HEAD)
echo "Range: ${PREV_TAG}..HEAD"
git log "${PREV_TAG}..HEAD" --no-merges --pretty=format:"- %s (%h)"
echo ""
echo "Changed files summary:"
git diff --stat "${PREV_TAG}..HEAD" | tail -n 25
```

### Zero-Hype Changelog Template
```markdown
## vX.Y.Z — YYYY-MM-DD

### Breaking Changes
- *(Omit section if none. Otherwise state exact breaking behavior and 1-line migration command.)*

### Added
- Concise user-facing capability tied to verified commit (`<short-sha>`).

### Changed
- Concrete behavioral change or default update (`<short-sha>`).

### Fixed
- Specific bug fixed and observable symptom resolved (`<short-sha>`).

### Verification & Checksums
- Verified on commit `<full-sha>` (`typecheck`, `<N>` passing tests, clean-room smoke test).
- Checksums published in `SHA256SUMS.txt`.
```

---

## 4. Ecosystem Publish & Rollback Reference Matrix

**Reminder:** Always obtain explicit user confirmation before executing any command in the Publish column.

| Ecosystem | Confirmation-Gated Publish Commands | Clean-Room Post-Release Smoke Test | Instant Rollback Procedure |
|---|---|---|---|
| **npm / Bun** | `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin main vX.Y.Z && npm publish --access public` | `mkdir -p /tmp/smoke && cd /tmp/smoke && npm i <pkg>@X.Y.Z && npx <bin> --version` | `npm dist-tag add <pkg>@<prev> latest && npm deprecate <pkg>@X.Y.Z "Regressed; reverted latest to <prev>"` |
| **GitHub Binary Release** | `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z && gh release create vX.Y.Z dist-release/* --notes-file RELEASE_NOTES.md` | Download release tarball + `SHA256SUMS.txt` into `/tmp/smoke`, run `sha256sum -c`, run binary `--version` | `gh release edit vX.Y.Z --prerelease` (or delete if brand new & unconsumed) + ship `vX.Y.(Z+1)` revert patch |
| **Homebrew Tap** | Update formula `url` + `sha256` from verified `SHA256SUMS.txt`, run `brew audit --strict <formula>`, open/merge tap PR | `brew reinstall <tap>/<formula> && brew test <tap>/<formula>` | `git revert <formula-bump-sha> && git push` in tap repo; users run `brew update && brew reinstall` |
| **Python / PyPI** | `python3 -m build && twine check dist/* && twine upload dist/*` | `python3 -m venv /tmp/smoke-venv && /tmp/smoke-venv/bin/pip install <pkg>==X.Y.Z` | Yank broken version on PyPI (`twine`/UI yank preserves pinned installs while preventing new installs) + publish `X.Y.(Z+1)` |
| **Aeolus Plugin** | `aeolus plugin validate`, tag + package plugin directory, `aeolus plugin install` | `aeolus plugin validate && aeolus skill list` + verify `lintSkill`/`auditSkill` Grade A | Restore previous archived plugin tarball (`~/.gemini/aeolus/skills-curator/.archive/backups/`) or previous git tag and re-run `aeolus plugin install` |

---

## 5. Pre-Publish Flight Plan Template (Present Before Confirmation)

```markdown
### Release Flight Plan — `<project> vX.Y.Z`
- **Commit:** `<sha>` on branch `<branch>` (working tree clean)
- **Version Parity:** Verified across `<list of manifests>`
- **Quality Gates:**
  - Typecheck: PASS
  - Tests: `<passed>/<total>` PASS
  - Lint / Plugin Validation: PASS (`0` issues, Grade `A`)
- **Artifacts & SHA-256:**
  - `<artifact-1>` (`<size>`) — `<sha256>`
  - `<artifact-2>` (`<size>`) — `<sha256>`
- **Changelog Summary:** <3–6 concrete bullets from git log>
- **Commands Pending Your Approval:**
  1. `<exact git tag / push / publish command>`
- **Rollback Command Ready:** `<exact rollback command>`

Confirm to execute publish steps?
```
