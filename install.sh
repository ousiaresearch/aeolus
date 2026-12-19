#!/usr/bin/env sh
# Aeolus — One-Command Zero-Dependency Installer (macOS & Linux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus-agent/main/install.sh | sh
# Options (via env vars):
#   AEOLUS_VERSION=v0.2.0        Pin a specific release tag (default: latest)
#   AEOLUS_INSTALL_DIR=~/.local/bin  Install directory (default: $HOME/.local/bin)
#   GITHUB_TOKEN / GH_TOKEN      Optional token when installing from a private repo

set -eu

REPO="ousiaresearch/aeolus-agent"
INSTALL_DIR="${AEOLUS_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${AEOLUS_VERSION:-latest}"
TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"

say() { printf '%s\n' "$*"; }
err() { printf '✖ %s\n' "$*" >&2; exit 1; }

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || err "Required tool '$1' not found on PATH."
}

need_cmd curl
need_cmd tar

OS_RAW="$(uname -s)"
ARCH_RAW="$(uname -m)"

case "$OS_RAW" in
  Darwin) OS="darwin" ;;
  Linux)  OS="linux" ;;
  *) err "Unsupported OS: $OS_RAW (Aeolus supports macOS and Linux)" ;;
esac

case "$ARCH_RAW" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64)  ARCH="x64" ;;
  *) err "Unsupported architecture: $ARCH_RAW (supported: arm64, x64)" ;;
esac

ASSET="aeolus-${OS}-${ARCH}.tar.gz"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

auth_curl() {
  if [ -n "$TOKEN" ]; then
    curl -fsSL -H "Authorization: Bearer $TOKEN" "$@"
  else
    curl -fsSL "$@"
  fi
}

say "✦ Installing Aeolus (${OS}-${ARCH})…"

if [ "$VERSION" = "latest" ]; then
  API_URL="https://api.github.com/repos/${REPO}/releases/latest"
else
  API_URL="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
fi

RELEASE_JSON="$TMP_DIR/release.json"
if ! auth_curl -H "Accept: application/vnd.github+json" "$API_URL" -o "$RELEASE_JSON" 2>/dev/null; then
  if [ "$VERSION" = "latest" ]; then
    FALLBACK_URL="https://api.github.com/repos/${REPO}/releases?per_page=1"
    if ! auth_curl -H "Accept: application/vnd.github+json" "$FALLBACK_URL" -o "$RELEASE_JSON" 2>/dev/null; then
      err "Could not fetch GitHub release metadata from ${API_URL} or ${FALLBACK_URL}."
    fi
  else
    err "Could not fetch GitHub release metadata from ${API_URL}."
  fi
fi

TAG_NAME="$(grep -m1 '"tag_name"' "$RELEASE_JSON" | sed -E 's/.*"tag_name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
[ -n "$TAG_NAME" ] || err "Could not resolve release tag from GitHub API response."

# Resolve asset download URL (works for both public and private GitHub releases)
find_asset_api_url() {
  target_name="$1"
  awk -v name="$target_name" '
    /"url": "https:\/\/api\.github\.com\/repos\/.*\/releases\/assets\// { last_url = $0 }
    /"name":/ {
      if (index($0, "\"" name "\"") > 0 && last_url != "") {
        gsub(/.*"url"[[:space:]]*:[[:space:]]*"/, "", last_url)
        gsub(/".*/, "", last_url)
        print last_url
        exit
      }
    }
  ' "$RELEASE_JSON"
}

ASSET_API_URL="$(find_asset_api_url "$ASSET")"
SUMS_API_URL="$(find_asset_api_url "checksums.txt")"

if [ -n "$TOKEN" ] && [ -n "$ASSET_API_URL" ]; then
  say "  Downloading ${ASSET} (${TAG_NAME})…"
  auth_curl -H "Accept: application/octet-stream" "$ASSET_API_URL" -o "$TMP_DIR/$ASSET"
  if [ -n "$SUMS_API_URL" ]; then
    auth_curl -H "Accept: application/octet-stream" "$SUMS_API_URL" -o "$TMP_DIR/checksums.txt" || true
  fi
else
  BASE_URL="https://github.com/${REPO}/releases/download/${TAG_NAME}"
  say "  Downloading ${ASSET} (${TAG_NAME})…"
  auth_curl "${BASE_URL}/${ASSET}" -o "$TMP_DIR/$ASSET"
  auth_curl "${BASE_URL}/checksums.txt" -o "$TMP_DIR/checksums.txt" 2>/dev/null || true
fi

if [ "${AEOLUS_SKIP_CHECKSUM:-0}" != "1" ]; then
  if [ ! -s "$TMP_DIR/checksums.txt" ]; then
    err "Failed to download checksums.txt for ${TAG_NAME}. Set AEOLUS_SKIP_CHECKSUM=1 to bypass."
  fi
  EXPECTED="$(grep "  ${ASSET}\$" "$TMP_DIR/checksums.txt" | awk '{print $1}' | head -n1 || true)"
  if [ -z "$EXPECTED" ]; then
    err "No SHA-256 checksum entry found for ${ASSET} in checksums.txt. Set AEOLUS_SKIP_CHECKSUM=1 to bypass."
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL="$(sha256sum "$TMP_DIR/$ASSET" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    ACTUAL="$(shasum -a 256 "$TMP_DIR/$ASSET" | awk '{print $1}')"
  else
    err "Neither sha256sum nor shasum found to verify ${ASSET}. Install coreutils or set AEOLUS_SKIP_CHECKSUM=1."
  fi
  if [ "$ACTUAL" != "$EXPECTED" ]; then
    err "SHA-256 checksum mismatch for ${ASSET}! Expected ${EXPECTED}, got ${ACTUAL}."
  fi
  say "  ✓ Verified SHA-256 checksum"
else
  say "  ⚠ Skipping SHA-256 checksum verification (AEOLUS_SKIP_CHECKSUM=1)"
fi

mkdir -p "$INSTALL_DIR"
tar -xzf "$TMP_DIR/$ASSET" -C "$TMP_DIR"
[ -f "$TMP_DIR/aeolus" ] || err "Archive ${ASSET} did not contain an 'aeolus' binary."

WAS_UPGRADE=0
[ -x "$INSTALL_DIR/aeolus" ] && WAS_UPGRADE=1

install -m 755 "$TMP_DIR/aeolus" "$INSTALL_DIR/aeolus.tmp"
mv -f "$INSTALL_DIR/aeolus.tmp" "$INSTALL_DIR/aeolus"

say "✓ Installed $("$INSTALL_DIR/aeolus" --version) to ${INSTALL_DIR}/aeolus"
if [ "$WAS_UPGRADE" = "1" ]; then
  say "  ℹ If a background daemon is running, reload it with: aeolus daemon restart"
fi

# Auto-install bundled aeolus-guard native plugin if `agy` CLI is already installed
if command -v agy >/dev/null 2>&1; then
  say "  Installing bundled aeolus-guard plugin into Antigravity CLI…"
  "$INSTALL_DIR/aeolus" plugin install || say "  ⚠ Plugin install skipped (run 'aeolus plugin install' after 'agy login')"
else
  say "  ℹ Antigravity CLI ('agy') not found on PATH yet — install 'agy', then run: aeolus plugin install"
fi

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    say ""
    say "Add ${INSTALL_DIR} to your PATH:"
    say "  export PATH=\"${INSTALL_DIR}:\$PATH\""
    ;;
esac

say ""
say "Next steps:"
say "  aeolus                  # Launch interactive Elemental OpenTUI cockpit"
say "  aeolus daemon install   # Start 24/7 background hub (Telegram + iPhone PWA + HTTPS tunnel)"
