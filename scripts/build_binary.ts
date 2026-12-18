#!/usr/bin/env bun
/**
 * Builds a single zero-dependency standalone `aeolus` binary using `bun build --compile`
 * with all `plugins/aeolus-guard/` hooks/rules and `assets/eikons/` sprites embedded directly
 * inside the executable. Always restores the lightweight dev stub in `src/runtime/embeddedBundle.ts`
 * on exit so git stays clean.
 *
 * Usage:
 *   bun run build:binary
 *   bun run build:binary --outfile dist/aeolus --target bun-linux-x64
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const repoRoot = resolve(dirname(import.meta.path), "..");
const bundleModulePath = join(repoRoot, "src", "runtime", "embeddedBundle.ts");
const pkgJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
  version?: string;
};
const version = pkgJson.version ?? "0.1.0";

let outfile = join(repoRoot, "dist", "aeolus");
let target: string | undefined;

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if ((argv[i] === "--outfile" || argv[i] === "-o") && argv[i + 1]) {
    outfile = resolve(argv[++i]);
  } else if (argv[i] === "--target" && argv[i + 1]) {
    target = argv[++i];
  }
}

function collectFiles(rootDir: string, filter: (rel: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        if (entry === "__pycache__" || entry === ".git") continue;
        walk(full);
      } else if (st.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, "/");
        if (filter(rel)) {
          out[rel] = readFileSync(full, "utf8");
        }
      }
    }
  };
  walk(rootDir);
  return out;
}

const originalStub = readFileSync(bundleModulePath, "utf8");
let restored = false;
const restoreStub = () => {
  if (restored) return;
  restored = true;
  try {
    writeFileSync(bundleModulePath, originalStub, "utf8");
  } catch {
    // ignore cleanup error
  }
};
const handleSignal = (sig: NodeJS.Signals) => {
  restoreStub();
  process.exit(sig === "SIGINT" ? 130 : 143);
};
process.once("SIGINT", handleSignal);
process.once("SIGTERM", handleSignal);

try {
  const pluginFiles = collectFiles(
    join(repoRoot, "plugins", "aeolus-guard"),
    (rel) => !rel.endsWith(".pyc") && !rel.endsWith(".DS_Store") && !rel.includes("/__pycache__/"),
  );
  const optionalSkillsRoot = join(repoRoot, "optional-skills");
  const optionalSkillFiles = existsSync(optionalSkillsRoot)
    ? collectFiles(
        optionalSkillsRoot,
        (rel) => !rel.endsWith(".pyc") && !rel.endsWith(".DS_Store") && !rel.includes("/__pycache__/"),
      )
    : {};
  const eikonFiles = collectFiles(
    join(repoRoot, "assets", "eikons"),
    (rel) => rel.endsWith(".eikon") || rel.endsWith(".diagnostics.json"),
  );

  const hash = createHash("sha256");
  hash.update(version);
  for (const [k, v] of Object.entries(pluginFiles)) {
    hash.update(`p:${k}\0${v}\0`);
  }
  for (const [k, v] of Object.entries(optionalSkillFiles)) {
    hash.update(`o:${k}\0${v}\0`);
  }
  for (const [k, v] of Object.entries(eikonFiles)) {
    hash.update(`e:${k}\0${v}\0`);
  }
  const bundleHash = hash.digest("hex").slice(0, 12);

  const generated = `// Auto-generated temporarily during \`bun run build:binary\`
export const AEOLUS_VERSION = ${JSON.stringify(version)};
export const AEOLUS_BUNDLE_HASH = ${JSON.stringify(bundleHash)};
export const EMBEDDED_PLUGIN_FILES: Record<string, string> = ${JSON.stringify(pluginFiles)};
export const EMBEDDED_OPTIONAL_SKILL_FILES: Record<string, string> = ${JSON.stringify(optionalSkillFiles)};
export const EMBEDDED_EIKON_FILES: Record<string, string> = ${JSON.stringify(eikonFiles)};
`;

  writeFileSync(bundleModulePath, generated, "utf8");
  mkdirSync(dirname(outfile), { recursive: true });

  const OPTIONAL_OPENTUI_PLATFORM_PKGS = [
    "@opentui/core-darwin-arm64",
    "@opentui/core-darwin-x64",
    "@opentui/core-linux-arm64",
    "@opentui/core-linux-arm64-musl",
    "@opentui/core-linux-x64",
    "@opentui/core-linux-x64-musl",
    "@opentui/core-win32-arm64",
    "@opentui/core-win32-x64",
  ];

  const buildCmd = [
    process.execPath,
    "build",
    "--compile",
    "--minify",
    join(repoRoot, "src", "index.tsx"),
    "--outfile",
    outfile,
  ];
  for (const pkg of OPTIONAL_OPENTUI_PLATFORM_PKGS) {
    if (!existsSync(join(repoRoot, "node_modules", pkg))) {
      buildCmd.push("--external", pkg);
    }
  }
  if (target) buildCmd.push("--target", target);

  console.log(
    `Compiling Aeolus v${version} (${Object.keys(pluginFiles).length} plugin files, ${Object.keys(optionalSkillFiles).length} optional-skill files, ${Object.keys(eikonFiles).length} eikon assets, hash ${bundleHash})…`,
  );
  const res = Bun.spawnSync(buildCmd, {
    cwd: repoRoot,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (res.exitCode !== 0) {
    process.exit(res.exitCode);
  }

  const sizeMb = (statSync(outfile).size / (1024 * 1024)).toFixed(1);
  const binSha = createHash("sha256").update(readFileSync(outfile)).digest("hex");
  console.log(`✓ Built standalone binary: ${outfile} (${sizeMb} MB)`);
  console.log(`  SHA-256: ${binSha}`);
} finally {
  // Always restore the lean dev stub
  restoreStub();
}
