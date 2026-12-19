import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");

function readRepoFile(relPath: string): string {
  const fullPath = join(REPO_ROOT, relPath);
  expect(existsSync(fullPath)).toBe(true);
  return readFileSync(fullPath, "utf8");
}

function assertValidYamlSanity(content: string, label: string): void {
  const lines = content.split(/\r?\n/);
  expect(lines.length).toBeGreaterThan(3);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.trim().startsWith("#")) continue;
    expect(line.includes("\t"), `${label} line ${i + 1} must not contain tabs`).toBe(false);
    const leadingSpaces = line.length - line.trimStart().length;
    expect(leadingSpaces % 2, `${label} line ${i + 1} indentation should be a multiple of 2`).toBe(0);
    const trimmed = line.trim();
    const isListItem = trimmed.startsWith("- ");
    const isKeyVal = /^[A-Za-z0-9_.-]+:\s*(.*)?$/.test(trimmed);
    const isQuotedPath = /^desktop\/dist\/.+/.test(trimmed);
    const isShellLine = /^(npm |npx |cat |echo )/.test(trimmed);
    expect(
      isListItem || isKeyVal || isQuotedPath || isShellLine,
      `${label} line ${i + 1} unexpected YAML syntax: ${trimmed}`,
    ).toBe(true);
  }
}

describe("v0.3.0 Track 3 — Electron Desktop Shell, CI Matrix & Living Worlds Docs", () => {
  test("desktop/package.json is standalone with zero runtime dependencies", () => {
    const pkg = JSON.parse(readRepoFile("desktop/package.json"));
    expect(pkg.name).toBe("aeolus-desktop");
    expect(pkg.version).toBe("0.3.0");
    expect(pkg.license).toBe("MIT");
    expect(pkg.main).toBe("main.cjs");
    expect(pkg.dependencies === undefined || Object.keys(pkg.dependencies).length === 0).toBe(true);
    expect(typeof pkg.devDependencies?.electron).toBe("string");
    expect(typeof pkg.devDependencies?.["electron-builder"]).toBe("string");
    for (const scriptName of ["start", "build", "build:mac", "build:linux", "build:win"]) {
      expect(typeof pkg.scripts?.[scriptName]).toBe("string");
    }
  });

  test("root package.json remains untouched without Electron runtime dependencies", () => {
    const rootPkg = JSON.parse(readRepoFile("package.json"));
    expect(rootPkg.dependencies?.electron).toBeUndefined();
    expect(rootPkg.dependencies?.["electron-builder"]).toBeUndefined();
    expect(rootPkg.devDependencies?.electron).toBeUndefined();
  });

  test("desktop/main.cjs parses as valid CommonJS and enforces security hardening", () => {
    const src = readRepoFile("desktop/main.cjs");
    expect(() => new Function("require", "module", "exports", "__filename", "__dirname", src)).not.toThrow();

    // Window & renderer hardening
    expect(src).toContain("contextIsolation: true");
    expect(src).toContain("nodeIntegration: false");
    expect(src).toContain("sandbox: true");
    expect(src).toContain("webSecurity: true");
    expect(src).toContain("allowRunningInsecureContent: false");
    expect(src).toContain('backgroundColor: APP_BG');
    expect(src).toContain('"#101A16"');
    expect(src).toContain('titleBarStyle: "hiddenInset"');
    expect(src).toContain('vibrancy: "under-window"');
    expect(src).toContain("requestSingleInstanceLock()");
    expect(src).toContain("CommandOrControl+Shift+A");

    // Persistence & encryption
    expect(src).toContain("0o600");
    expect(src).toContain("safeStorage.isEncryptionAvailable()");
    expect(src).toContain("safeStorage.encryptString(");
    expect(src).toContain("safeStorage.decryptString(");

    // URL scheme validation & external link guard
    expect(src).toContain('parsed.protocol === "https:"');
    expect(src).toContain('parsed.protocol === "http:"');
    expect(src).toContain("isLoopbackHost");
    expect(src).toContain("setWindowOpenHandler");
    expect(src).toContain("shell.openExternal");
    expect(src).toContain('will-attach-webview');

    // No shell injection helpers
    expect(src).not.toMatch(/\bexecSync\s*\(|\bexec\s*\(/);
    expect(src).toContain("shell: false");

    // Strict IPC channel surface
    for (const channel of [
      "aeolus:get-config",
      "aeolus:connect",
      "aeolus:start-local",
      "aeolus:open-connect",
      "aeolus:win-minimize",
      "aeolus:win-maximize",
      "aeolus:win-close",
    ]) {
      expect(src).toContain(`"${channel}"`);
    }
  });

  test("desktop/preload.cjs parses cleanly and exposes minimal sandboxed bridge", () => {
    const src = readRepoFile("desktop/preload.cjs");
    expect(() => new Function("require", "module", "exports", "__filename", "__dirname", src)).not.toThrow();

    expect(src).toContain('contextBridge.exposeInMainWorld("aeolusDesktop"');
    expect(src).not.toContain("node:fs");
    expect(src).not.toContain("child_process");
    expect(src).not.toContain("shell");
    expect(src).not.toMatch(/return\s+ipcRenderer\b/);
  });

  test("desktop/connect.html has valid inline JS, zero CDNs, CSP, and Ousia palette", () => {
    const html = readRepoFile("desktop/connect.html");
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).not.toMatch(/<(?:script|link|img|iframe|source)\b[^>]*(?:src|href)\s*=\s*["']?https?:\/\//i);
    expect(html).not.toMatch(/(?:@import|url\()\s*["']?https?:\/\//i);
    expect(html).not.toMatch(/\b(?:fetch|XMLHttpRequest)\b/);

    for (const color of ["#101A16", "#15231D", "#E5DED1", "#45A384", "#E5BE8B"]) {
      expect(html.toUpperCase()).toContain(color.toUpperCase());
    }

    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThanOrEqual(1);
    for (const match of scripts) {
      expect(() => new Function(match[1]!)).not.toThrow();
    }
  });

  test("desktop/electron-builder.yml and .github/workflows/desktop.yml are structurally valid", () => {
    const builderYml = readRepoFile("desktop/electron-builder.yml");
    assertValidYamlSanity(builderYml, "electron-builder.yml");
    expect(builderYml).toContain("appId: xyz.ousiaresearch.aeolus");
    expect(builderYml).toContain("productName: Aeolus");
    expect(builderYml).toContain("Aeolus-${version}-${os}-${arch}.${ext}");
    expect(builderYml).toContain("target: dmg");
    expect(builderYml).toContain("target: AppImage");
    expect(builderYml).toContain("target: deb");
    expect(builderYml).toContain("target: nsis");

    const workflowYml = readRepoFile(".github/workflows/desktop.yml");
    assertValidYamlSanity(workflowYml, "desktop.yml");
    expect(workflowYml).toContain("workflow_dispatch:");
    expect(workflowYml).toContain('"v0.3.*"');
    expect(workflowYml).toContain('"desktop-v*"');
    expect(workflowYml).toContain("working-directory: desktop");
    expect(workflowYml).toContain("--publish never");
    for (const runner of ["macos-15", "macos-15-intel", "ubuntu-latest", "windows-latest"]) {
      expect(workflowYml).toContain(`runner: ${runner}`);
    }
  });

  test("desktop/README.md covers local/remote attach, security, and shortcuts", () => {
    const readme = readRepoFile("desktop/README.md");
    expect(readme).toContain("safeStorage");
    expect(readme).toContain("CommandOrControl+Shift+A");
    expect(readme).toContain("Tailscale");
    expect(readme).toContain("aeolus remote --tunnel none");
  });

  test("docs/LIVING_WORLDS.md documents all 8 worlds, meadow-32 drop-in spec, and valid JSON schemas", () => {
    const doc = readRepoFile("docs/LIVING_WORLDS.md");
    for (const worldId of [
      "far-watch",
      "nouns-square",
      "orrery-1911",
      "wind-atlas",
      "scriptorium",
      "rain-greenhouse",
      "meadow-32",
      "field-instrument",
    ]) {
      expect(doc).toContain(`\`${worldId}\``);
    }

    expect(doc).toContain("~/.gemini/aeolus/worlds/<pack-id>/");
    expect(doc).toContain("world.json");
    expect(doc).toContain("sprites/");
    expect(doc).toContain("32×32");
    expect(doc).toContain("64×64");
    expect(doc).toContain("idle");
    expect(doc).toContain("walk");
    expect(doc).toContain("happy");
    expect(doc).toContain("dawn");
    expect(doc).toContain("day");
    expect(doc).toContain("dusk");
    expect(doc).toContain("night");
    expect(doc).toContain("Pokémon");
    expect(doc).toContain("MIT");
    expect(doc).toContain("git:owner/repo[@ref]");
    expect(doc).toContain("aeolus world list");
    expect(doc).toContain("aeolus world use");
    expect(doc).toContain("aeolus world install");

    const jsonBlocks = [...doc.matchAll(/```json\s*\n([\s\S]*?)```/g)];
    expect(jsonBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of jsonBlocks) {
      expect(() => JSON.parse(block[1]!)).not.toThrow();
    }
  });
});
