---
name: release-captain
description: Executes disciplined software releases for binaries, packages, plugins, and web apps with version parity, isolated tests, SHA-256 checksums, commit-grounded changelogs, and rollback plans. Use when cutting or verifying releases.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Release Captain

Operational release engineering protocol for shipping binaries, npm/Python packages, Aeolus plugins, and web applications cleanly, deterministically, and reversibly.

A release is never "run publish and hope." Every cut passes a read-only readiness gate, version-parity audit, isolated verification suite, deterministic build + bundle parity + SHA-256 verification, commit-grounded changelog review, explicit publish confirmation, post-release clean-room smoke test, and documented instant rollback command.

## 1. Release Type & Surface Decision Tree

Determine the version bump (SemVer `MAJOR.MINOR.PATCH`) and target pipeline before mutating any file:

| Target Artifact | Primary Build & Packaging Gate | Publish Surface (Confirmation-Gated) |
|---|---|---|
| JS/TS Package (npm / Bun) | `bun run typecheck`, `bun test`, `npm pack --dry-run` | `git push --tags`, `npm publish`, GitHub Release |
| Compiled Binary / CLI (Bun, Go, Rust) | Cross-target build, embedded asset parity check, `sha256sum` | GitHub Release upload (`gh release create`), Homebrew formula PR |
| Aeolus / `agy` Plugin | `lintSkill` + `auditSkill` Grade A on all skills, `aeolus plugin validate` | Git tag + release tarball / registry update + `aeolus plugin install` |
| Static Web App / Docs Portal | Clean production build, link/console audit (`aeolus_browser`), asset checksums | Preview deploy first, then explicit prod promotion |

### SemVer Bump Discipline
- **PATCH (`x.y.Z`):** Backwards-compatible bug fixes, security patches, docs/packaging fixes.
- **MINOR (`x.Y.0`):** Backwards-compatible features, new flags/commands, non-breaking additive schemas.
- **MAJOR (`X.0.0`):** Breaking CLI/API/config removals or incompatible defaults—requires an explicit **Migration Notes** section in the changelog.

## 2. Phase 1 — Pre-Release Readiness Gate

Run all checks before creating a release commit or tag:

1. **Git hygiene & branch sync:**
   ```bash
   git status --porcelain
   git fetch --tags origin
   git rev-list --left-right --count HEAD...@{u}
   ```
   Require an empty working tree (zero untracked or dirty files) and zero behind-commits on the release branch.
2. **Version parity audit across ALL surfaces:**
   Verify identical version string across every manifest and reference:
   - `package.json` / `pyproject.toml` / `Cargo.toml`
   - Plugin manifests (`plugin.json`, `marketplace.json`, skill frontmatter versions if bumped)
   - Embedded CLI `--version` constant or generated version file
   - Lockfile version entry, Homebrew formula/cask, and `CHANGELOG.md` heading
3. **Isolated clean-room test & validation gate:**
   - Run full typecheck, unit/integration tests, and lint with clean environment (no reliance on stale local caches or dirty `~/.config` state).
   - For Aeolus plugins: execute `aeolus plugin validate` (`agy plugin validate --strict`) and verify `lintSkill` (`issues: []`) + `auditSkill` (`grade: "A"`, `findings: []`) on every bundled skill.
   - Never cut a release with skipped, flaky, or "known red" tests unless explicitly authorized and documented in release notes.

## 3. Phase 2 — Deterministic Build, Bundle Parity & Checksums

Build artifacts into a clean release directory (`rm -rf ./dist-release && mkdir -p ./dist-release`):

1. **Artifact build:** Run the exact documented release build script (pin target OS/arch matrices explicitly).
2. **Bundle parity check:** Verify packaged artifacts match the source tree with zero missing runtime assets and zero leaked dev/secret files:
   - For npm tarballs: inspect `npm pack --dry-run` file list; confirm `.env*`, local scratch files, tests, or `.git` are excluded and all `dist/`, `templates/`, or `skills/` assets are included.
   - For compiled binaries: invoke the newly built binary directly (`./dist-release/<bin> --version`), verify embedded assets/help text match current source, and confirm binary links cleanly (`ldd` / `otool -L` where applicable).
   - For tarballs/archives: verify contents with `tar -tzf <archive>.tar.gz`.
3. **Cryptographic checksums:**
   Generate and immediately self-verify SHA-256 manifests:
   ```bash
   (cd dist-release && sha256sum * > SHA256SUMS.txt && sha256sum -c SHA256SUMS.txt)
   ```
   (On macOS, use `shasum -a 256` and `shasum -a 256 -c SHA256SUMS.txt`.)

## 4. Phase 3 — Zero-Hype Changelog from Verified History

Draft release notes strictly from verified git history between the previous tag and `HEAD`—never from memory or unshipped roadmap items:

```bash
PREV_TAG=$(git describe --tags --abbrev=0 HEAD^ 2>/dev/null || git rev-list --max-parents=0 HEAD)
git log "${PREV_TAG}..HEAD" --no-merges --pretty=format:"%h %ad %s" --date=short
git diff --stat "${PREV_TAG}..HEAD"
```

### Changelog Craft Rules
- Group entries under: **Breaking Changes** (only if present, with migration steps), **Added**, **Changed**, **Fixed**, and **Security**.
- Filter out pure internal noise (`chore: format`, merge commits) unless user-visible.
- Write concrete, verifiable bullets ("Fixed SQLite lock timeout during concurrent `/compact` runs")—zero marketing superlatives ("revolutionary", "blazing fast", "game-changing").
- Cross-check PR numbers via `aeolus_github` if linking issues/PRs; never invent issue numbers.

## 5. Phase 4 — Confirmation-Gated Tagging & Publishing

**Hard Safety Gate:** Creating local builds, checksums, and draft release notes is safe and reversible. **Pushing tags, publishing to public registries, creating public GitHub releases, or mutating Homebrew taps/production deploys are externally visible mutations and MUST NEVER execute without explicit user confirmation.**

Before requesting confirmation, present the exact **Release Flight Plan**:
- Target version & git commit SHA (`git rev-parse HEAD`)
- Version parity check result (files checked)
- Test/typecheck/lint/plugin validation summary (exact pass counts)
- Artifact list with byte sizes and SHA-256 digests
- Draft changelog (verbatim)
- Exact publish commands to execute upon approval
- Exact rollback command if post-release smoke testing fails

Only after explicit approval: create annotated tag (`git tag -a vX.Y.Z -m "Release vX.Y.Z"`), push branch + tag, upload artifacts + `SHA256SUMS.txt`, and publish package.

## 6. Phase 5 — Post-Release Smoke Test & Instant Rollback

Immediately after publication, verify from a clean temporary directory (never the dev checkout):
1. Download or install the published artifact (`npx`/`bunx` at exact version, `curl` release tarball + `sha256sum -c`, or `aeolus plugin install`).
2. Verify `<tool> --version` returns the exact released `X.Y.Z`.
3. Execute one real end-to-end happy-path command to confirm packaging and runtime dependencies work out of the box.
4. Keep the **Instant Rollback Plan** ready in the release handoff:
   - **npm:** `npm dist-tag add <pkg>@<prev-version> latest` + `npm deprecate <pkg>@<bad-version> "Superseded; use <prev-version>"`
   - **GitHub Release:** Mark bad release as prerelease or delete draft/release + cut immediate `vX.Y.(Z+1)` hotfix (avoid force-moving an already-pulled public git tag because downstream checksum caches pin it).
   - **Homebrew / Formula:** `git revert <bump-commit>` and push revert PR so SHA-256 pins return cleanly to `<prev-version>`.

## 7. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Concrete Guardrail |
|---|---|---|
| Version skew across files | `package.json` says `1.4.0`, binary `--version` prints `1.3.9` | Automated version-parity grep across all manifests and constants before tagging |
| Missing bundled assets in binary/tarball | Works in dev checkout, crashes on user machines with `ENOENT` | Run `npm pack --dry-run` / `tar -tzf` and clean-temp smoke test outside repo |
| Dirty working tree leak | Uncommitted scratch file or local `.env` packed into release | Require empty `git status --porcelain` and explicit package `files` allowlist |
| Hallucinated changelog | Release notes claim features from another branch or unmerged PR | Generate exclusively from `git log <prev-tag>..HEAD` and verified `git diff --stat` |
| Unapproved public push | Tag or npm package published before user verified artifacts | Mandatory confirmation gate displaying exact SHA, checksums, and commands |
| Force-rewriting public tag | Downstream Homebrew/Nix/CI checksums break with mismatch errors | Cut forward `vX.Y.(Z+1)` patch or revert registry tag rather than mutating existing tags |

## 8. Verification Checklist & Handoff Format

Before closing a release, verify:
- [ ] Git tree clean, synced with remote, version parity verified across all manifests/docs/CLI constants.
- [ ] Isolated typecheck, full test suite, linter, and (if applicable) `aeolus plugin validate` passed 100%.
- [ ] Release artifacts built cleanly, bundle parity checked, and `SHA256SUMS.txt` generated & verified.
- [ ] Zero-hype changelog drafted strictly from `git log <prev-tag>..HEAD`.
- [ ] Explicit user confirmation obtained before pushing tags or publishing.
- [ ] Post-release clean-room smoke test passed and exact rollback command documented.

**Handoff Format:** Report released version + commit SHA, test/validation gate summary, artifact + SHA-256 table, published URLs/tags, clean-room smoke-test output, and copy-pasteable instant rollback command.

See [Extended Playbook & Checklists](./references/playbook.md) for pre-release audit scripts, multi-file version-parity checks, ecosystem publish/rollback matrices, and changelog templates.
