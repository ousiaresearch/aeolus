import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve } from "node:path";
import type { AcpPermissionRequest } from "../acp/types.js";
import { buildUnifiedDiff } from "../utils/format.js";
import { stripShellComments } from "./guardian.js";

export type BlastReversibility = "reversible" | "irreversible" | "unknown";
export type BlastBoundary = "in_workspace" | "outside_workspace" | "external";
export type BlastSeverity = "low" | "medium" | "high";

export interface BlastRadiusAssessment {
  /** Concise scope target, e.g. "Edit src/store/guardian.ts" or "Run git push". */
  what: string;
  /** Deterministic reversibility rating. "unknown" triggers ask-by-default in smart guardian. */
  reversibility: BlastReversibility;
  /** Workspace / external boundary of the tool call. */
  boundary: BlastBoundary;
  /** True when the tool call targets credential/secret files or sensitive env vars. */
  touchesCredentials: boolean;
  /** Short human labels for matched credential/secret indicators. */
  credentialHints: string[];
  /** Paths resolved outside the workspace root (if any). */
  outsidePaths: string[];
  /** Aggregate visual severity for UI styling. */
  severity: BlastSeverity;
  /** True when smart guardian should NOT auto-approve (unless explicitly allow-ruled). */
  requiresManualAsk: boolean;
  /** Short reason when requiresManualAsk is true. */
  askReason?: string;
  /** Pre-formatted single-line blast-radius summary for Telegram / TUI / Web PWA. */
  oneLine: string;
}

export interface ApprovalDetailPreview {
  headline: string;
  body: string;
  filetype: string;
  isPatch: boolean;
}

const READ_TOOL_RE =
  /(?:^|[\s._-])(read_file|view_file|view_file_outline|view_code_item|list_dir|find_by_name|grep_search|glob|ls|search_files)(?:$|[\s._-])/i;
const EDIT_TOOL_RE =
  /(?:^|[\s._-])(edit_file|replace_file_content|multi_replace_file_content|write_file|write_to_file|create_file|patch_file|apply_patch|update_file)(?:$|[\s._-])/i;
const DELETE_TOOL_RE =
  /(?:^|[\s._-])(delete_file|remove_file|rm_file|unlink_file|delete_dir)(?:$|[\s._-])/i;
const SHELL_TOOL_RE =
  /(?:^|[\s._-])(run_command|bash|shell|exec|terminal|command|sh|zsh)(?:$|[\s._-])/i;
const WEB_READ_TOOL_RE =
  /(?:^|[\s._-])(search_web|web_search|read_url_content|fetch_url|web_fetch)(?:$|[\s._-])/i;
const EXTERNAL_MUTATE_TOOL_RE =
  /(?:^|[\s._-])(send_|post_|publish_|deploy_|create_pr|merge_pr|push_|upload_|delete_remote)/i;

const SAFE_READ_SHELL_RE =
  /^(?:ls|ll|pwd|whoami|date|uname|which|whereis|cat|head|tail|wc|file|stat|du|df|find|fd|rg|grep|ag|tree|git\s+(?:status|diff|log|branch|show|rev-parse|describe|remote\s+-v|tag|ls-files)|bun\s+(?:test|run\s+(?:typecheck|lint|check|test)|--version)|bunx\s+tsc\s+--noEmit|npm\s+(?:test|run\s+(?:typecheck|lint|check|test)|--version)|pnpm\s+(?:test|typecheck|lint)|yarn\s+(?:test|typecheck|lint)|pytest|cargo\s+(?:test|check)|go\s+test|tsc\s+--noEmit|eslint|biome\s+check|ruff\s+check)(?:\s|$)/i;

const IRREVERSIBLE_SHELL_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:rm|rmdir|shred|unlink)\b/i, label: "deletes files" },
  { re: /\b(?:mkfs|fdisk|parted|wipefs)\b|\bdd\s+[^\n]*\bof=/i, label: "destructive disk write" },
  { re: /\bgit\s+push\b/i, label: "pushes to remote" },
  { re: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*f|branch\s+-D|rebase\b|checkout\s+--\s|restore\b)/i, label: "discards git state" },
  { re: /\b(?:npm|bun|pnpm|yarn|cargo)\s+publish\b/i, label: "publishes package" },
  { re: /\bgh\s+(?:release\s+create|pr\s+merge|issue\s+close|repo\s+delete)\b/i, label: "mutates remote GitHub state" },
  { re: /\b(?:docker\s+(?:rm|rmi|system\s+prune|push)|kubectl\s+(?:delete|apply|patch)|terraform\s+(?:apply|destroy))\b/i, label: "mutates infrastructure" },
  { re: /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i, label: "destructive SQL mutation" },
  { re: /\b(?:curl|wget)\b[^\n]*(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--request\s+(?:POST|PUT|PATCH|DELETE)|(?:\s|^)(?:-d|--data|--data-raw|--data-binary|-F|--form|-T|--upload-file)\b)/i, label: "outbound HTTP mutation" },
  { re: /\b(?:sudo|chmod|chown|kill|pkill|killall|systemctl|launchctl|reboot|shutdown)\b/i, label: "system/process mutation" },
];

const EXTERNAL_SHELL_RE =
  /\b(?:curl|wget|ssh|scp|sftp|rsync|git\s+(?:push|pull|fetch|clone)|gh\s+|npm\s+(?:install|i|publish|add)|bun\s+(?:install|add|publish)|pnpm\s+(?:install|add)|pip3?\s+install|uv\s+(?:pip|add|sync)|docker\s+(?:pull|push|login))\b/i;

const CREDENTIAL_PATH_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\\/])\.env(?:\.[a-z0-9_.-]+)?$/i, label: ".env" },
  { re: /(?:^|[\\/])\.ssh(?:[\\/]|$)/i, label: "~/.ssh" },
  { re: /(?:^|[\\/])\.aws(?:[\\/]|$)/i, label: "~/.aws" },
  { re: /(?:^|[\\/])\.gnupg(?:[\\/]|$)/i, label: "~/.gnupg" },
  { re: /(?:^|[\\/])(?:\.netrc|\.npmrc|\.pypirc|\.docker[\\/]config\.json)$/i, label: "rc/auth config" },
  { re: /(?:^|[\\/])(?:kubeconfig|\.kube[\\/]config)$/i, label: "kubeconfig" },
  { re: /(?:^|[\\/])(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\.pub)?$/i, label: "SSH key" },
  { re: /\.(?:pem|key|p12|pfx|jks|keystore)$/i, label: "private key" },
  { re: /(?:^|[\\/])(?:telegram\.token|remote\.json|auth\.json|mcp_config\.json|credentials\.json|google_credentials\.json|secrets?\.(?:json|ya?ml|toml|env))$/i, label: "credential file" },
  { re: /(?:^|[\\/])(?:\.hermes|\.gemini[\\/](?:aeolus|agy-tui|config|antigravity))[\\/].*(?:token|auth|cred|remote\.json|mcp_config\.json|pairing)/i, label: "harness credentials" },
  { re: /^\/etc\/(?:shadow|gshadow|sudoers)/i, label: "system auth" },
];

const CREDENTIAL_CMD_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\$\{?(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE|GITHUB|GH|AWS|STRIPE|SLACK|TELEGRAM|BOT|API|AUTH|ACCESS|SECRET|PRIVATE)[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|CREDENTIAL)\}?/, label: "secret env var" },
  { re: /(?:^|[;&|]\s*)(?:printenv|env)(?:\s*$|\s*[;&|])/, label: "env dump" },
  { re: /(?:~|\$HOME)\/\.(?:ssh|aws|gnupg|netrc|npmrc|hermes\/\.env|gemini\/(?:aeolus|agy-tui)\/(?:profiles\/[^/]+\/)?(?:telegram\.token|remote\.json|tool-secrets\.json))/i, label: "home credentials" },
  { re: /(?:^|\s)\S*(?:\.env(?:\.[a-z0-9_.-]+)?|id_rsa|id_ed25519|telegram\.token|tool-secrets\.json|mcp_config\.json|auth\.json|\.pem|\.key)(?:\s|$|["'])/i, label: "credential file" },
];

const IGNORED_SYSTEM_PATHS = new Set(["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/stdin"]);

function safeRealpath(target: string): string {
  const abs = resolve(target);
  try {
    return realpathSync(abs);
  } catch {
    // Walk up to the nearest existing ancestor so symlinked prefixes
    // (e.g. macOS /var -> /private/var or /tmp -> /private/tmp) normalize
    // identically even for not-yet-created files.
    const tail: string[] = [];
    let cur = abs;
    while (true) {
      const parent = resolve(cur, "..");
      if (parent === cur) return abs;
      tail.unshift(basename(cur));
      cur = parent;
      if (existsSync(cur)) {
        try {
          return resolve(realpathSync(cur), ...tail);
        } catch {
          return abs;
        }
      }
    }
  }
}

function expandUserPath(raw: string, baseDir: string): string {
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, "");
  if (!trimmed) return "";
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/")) return resolve(homedir(), trimmed.slice(2));
  if (trimmed.startsWith("$HOME/")) return resolve(homedir(), trimmed.slice(6));
  if (trimmed.startsWith("${HOME}/")) return resolve(homedir(), trimmed.slice(8));
  return isAbsolute(trimmed) ? resolve(trimmed) : resolve(baseDir, trimmed);
}

function isInsideDir(targetPath: string, rootDir: string): boolean {
  const realRoot = safeRealpath(rootDir);
  const resolvedTarget = safeRealpath(targetPath);
  const rel = relative(realRoot, resolvedTarget);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isInsideGitRepo(dir: string): boolean {
  let cur = resolve(dir);
  for (let i = 0; i < 12; i++) {
    if (existsSync(resolve(cur, ".git"))) return true;
    const parent = resolve(cur, "..");
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

function shortenPathForDisplay(rawPath: string, cwd: string): string {
  const abs = expandUserPath(rawPath, cwd);
  if (!abs) return rawPath;
  if (isInsideDir(abs, cwd)) {
    const rel = relative(safeRealpath(cwd), existsSync(abs) ? safeRealpath(abs) : abs);
    return rel || ".";
  }
  const home = homedir();
  if (abs === home) return "~";
  if (abs.startsWith(`${home}/`)) return `~/${abs.slice(home.length + 1)}`;
  return abs;
}

function extractRawInputPaths(rawInput: unknown): string[] {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) return [];
  const obj = rawInput as Record<string, unknown>;
  const keys = [
    "Path",
    "path",
    "TargetFile",
    "targetFile",
    "file_path",
    "filePath",
    "AbsolutePath",
    "absolutePath",
    "SearchPath",
    "DirectoryPath",
    "Cwd",
    "cwd",
    "Destination",
    "Source",
    "target",
  ];
  const out: string[] = [];
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) {
      out.push(v.trim());
    }
  }
  if (Array.isArray(obj.files)) {
    for (const f of obj.files) {
      if (typeof f === "string" && f.trim()) out.push(f.trim());
    }
  }
  return out;
}

function extractShellCommand(rawInput: unknown): string {
  if (typeof rawInput === "string") return rawInput.trim();
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const obj = rawInput as Record<string, unknown>;
    const cmd = obj.CommandLine ?? obj.command ?? obj.cmd;
    if (typeof cmd === "string") return cmd.trim();
  }
  return "";
}

/**
 * Extracts explicit path-like tokens from a shell command (absolute paths, ~/, $HOME/, ../, and `cd <dir>`).
 */
function extractShellPathCandidates(cmd: string, cwd: string): string[] {
  const out: string[] = [];
  // Track effective working dir if the command starts with `cd <dir>`
  let effectiveDir = cwd;
  const cdMatch = /(?:^|[;&|]\s*)cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
  let m: RegExpExecArray | null;
  while ((m = cdMatch.exec(cmd)) !== null) {
    const dirTok = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (dirTok && dirTok !== "-") {
      const expanded = expandUserPath(dirTok, effectiveDir);
      if (expanded) {
        out.push(expanded);
        effectiveDir = expanded;
      }
    }
  }

  // Match path tokens: ~/..., $HOME/..., ${HOME}/..., ../..., or /foo/... (ignoring URLs like https://...)
  const tokenRe = /(?:^|[\s=:"'])(~(?:\/[^\s"'`;&|<>]*)?|\$\{?HOME\}?\/[^\s"'`;&|<>]*|\.\.(?:\/[^\s"'`;&|<>]*)?|\/[A-Za-z0-9._@+-][^\s"'`;&|<>]*)/g;
  while ((m = tokenRe.exec(cmd)) !== null) {
    const fullIdx = m.index;
    const prefixSlice = cmd.slice(Math.max(0, fullIdx - 8), fullIdx + 1);
    if (/https?:\/\/?$/i.test(prefixSlice) || /:\/$/.test(prefixSlice)) continue;
    const tok = (m[1] ?? "").replace(/[,;:)]+$/, "");
    if (!tok || IGNORED_SYSTEM_PATHS.has(tok)) continue;
    // Skip short regex/flag-like tokens such as `/g` or `/i`
    if (/^\/[a-z]{1,2}$/i.test(tok)) continue;
    const expanded = expandUserPath(tok, effectiveDir);
    if (expanded && !IGNORED_SYSTEM_PATHS.has(expanded)) {
      out.push(expanded);
    }
  }
  return out;
}

function detectCredentialHints(paths: string[], shellCmd: string): string[] {
  const hints = new Set<string>();
  for (const p of paths) {
    for (const pat of CREDENTIAL_PATH_PATTERNS) {
      if (pat.re.test(p)) hints.add(pat.label);
    }
  }
  if (shellCmd) {
    for (const pat of CREDENTIAL_CMD_PATTERNS) {
      if (pat.re.test(shellCmd)) hints.add(pat.label);
    }
  }
  return Array.from(hints);
}

function compactCommandLabel(cmd: string): string {
  const oneLine = cmd.replace(/\s+/g, " ").trim();
  if (oneLine.length <= 32) return oneLine;
  return `${oneLine.slice(0, 31).trimEnd()}…`;
}

export function formatBlastRadiusLine(a: Omit<BlastRadiusAssessment, "oneLine">): string {
  const icon = a.severity === "high" ? "⚠" : a.severity === "medium" ? "⚡" : "✓";
  const revLabel =
    a.reversibility === "reversible"
      ? "reversible"
      : a.reversibility === "irreversible"
        ? "irreversible"
        : "reversibility unknown";
  const boundaryLabel =
    a.boundary === "outside_workspace"
      ? "outside workspace"
      : a.boundary === "external"
        ? "external"
        : "in workspace";
  const credSuffix = a.touchesCredentials
    ? ` · 🔑 ${a.credentialHints[0] ? `credentials (${a.credentialHints[0]})` : "credentials"}`
    : "";
  return `${icon} ${a.what} · ${revLabel} · ${boundaryLabel}${credSuffix}`;
}

/**
 * Deterministic, 0ms blast-radius classifier answering three questions in one scannable line:
 * 1. What this changes
 * 2. Whether it is reversible (`reversible` | `irreversible` | `unknown`)
 * 3. Whether it leaves the workspace / hits external systems or touches credentials
 */
export function classifyBlastRadius(
  request: Pick<AcpPermissionRequest, "toolCall">,
  cwd: string,
): BlastRadiusAssessment {
  const title = (request.toolCall.title ?? "").trim();
  const kind = (request.toolCall.kind ?? "").trim();
  const hay = `${title} ${kind}`.trim();
  const rawInput = request.toolCall.rawInput;
  const rawShell = extractShellCommand(rawInput);
  const isShell = Boolean(rawShell) || SHELL_TOOL_RE.test(hay);
  const sanitizedShell = rawShell ? stripShellComments(rawShell).trim() : "";

  // Gather all target paths and check workspace boundary + credential touches
  const rawPaths = extractRawInputPaths(rawInput);
  const expandedPaths: string[] = [];
  for (const p of rawPaths) {
    const abs = expandUserPath(p, cwd);
    if (abs && !IGNORED_SYSTEM_PATHS.has(abs)) expandedPaths.push(abs);
  }
  if (sanitizedShell) {
    for (const p of extractShellPathCandidates(sanitizedShell, cwd)) {
      if (!expandedPaths.includes(p)) expandedPaths.push(p);
    }
  }

  const outsidePaths = expandedPaths.filter((p) => !isInsideDir(p, cwd));
  const credentialHints = detectCredentialHints(
    [...rawPaths, ...expandedPaths],
    sanitizedShell,
  );
  const touchesCredentials = credentialHints.length > 0;

  let what = title || kind || "Run tool";
  let reversibility: BlastReversibility = "unknown";
  let boundary: BlastBoundary = outsidePaths.length > 0 ? "outside_workspace" : "in_workspace";

  const primaryPath = rawPaths[0] ? shortenPathForDisplay(rawPaths[0], cwd) : "";

  if (isShell && sanitizedShell) {
    what = `Run ${compactCommandLabel(sanitizedShell)}`;
    const hasChainingOrRedirect = /[;&|`$<>\n]/.test(sanitizedShell);
    const irreversibleHit = IRREVERSIBLE_SHELL_PATTERNS.find((p) => p.re.test(sanitizedShell));
    const isExternalShell = EXTERNAL_SHELL_RE.test(sanitizedShell);

    if (irreversibleHit) {
      reversibility = "irreversible";
    } else if (!hasChainingOrRedirect && SAFE_READ_SHELL_RE.test(sanitizedShell)) {
      reversibility = "reversible";
    } else {
      reversibility = "unknown";
    }

    if (outsidePaths.length > 0) {
      boundary = "outside_workspace";
    } else if (isExternalShell) {
      boundary = "external";
    }
  } else if (DELETE_TOOL_RE.test(hay)) {
    what = primaryPath ? `Delete ${primaryPath}` : `Delete ${title || "file"}`;
    reversibility = "irreversible";
  } else if (READ_TOOL_RE.test(hay)) {
    const verb = /grep|find|search/i.test(hay) ? "Search" : /list/i.test(hay) ? "List" : "Read";
    what = primaryPath ? `${verb} ${primaryPath}` : `${verb} workspace`;
    reversibility = "reversible";
  } else if (EDIT_TOOL_RE.test(hay)) {
    const verb = /edit|replace|patch|update/i.test(title)
      ? "Edit"
      : /write|create/i.test(hay)
        ? "Write"
        : "Edit";
    what = primaryPath ? `${verb} ${primaryPath}` : `${verb} file`;
    if (outsidePaths.length > 0) {
      reversibility = "unknown";
    } else if (isInsideGitRepo(cwd)) {
      reversibility = "reversible";
    } else if (rawPaths[0] && !existsSync(expandUserPath(rawPaths[0], cwd))) {
      reversibility = "reversible";
    } else {
      reversibility = "unknown";
    }
  } else if (WEB_READ_TOOL_RE.test(hay)) {
    const obj = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
    const target = String(obj.url ?? obj.Url ?? obj.query ?? obj.Query ?? "").trim();
    what = target ? `Fetch ${target.slice(0, 38)}${target.length > 38 ? "…" : ""}` : `Fetch ${title || "web"}`;
    reversibility = "reversible";
    boundary = "external";
  } else if (EXTERNAL_MUTATE_TOOL_RE.test(hay)) {
    what = title || "External action";
    reversibility = "irreversible";
    boundary = "external";
  } else {
    what = primaryPath ? `${title || "Tool"} (${primaryPath})` : title || kind || "Run tool";
    reversibility = "unknown";
  }

  // Decide manual-ask requirement and visual severity
  const askReasons: string[] = [];
  if (touchesCredentials) {
    askReasons.push(`touches credentials (${credentialHints[0] ?? "secrets"})`);
  }
  if (boundary === "outside_workspace") {
    const sample = outsidePaths[0] ? shortenPathForDisplay(outsidePaths[0], cwd) : "workspace";
    askReasons.push(`outside workspace (${sample})`);
  }
  if (reversibility === "irreversible") {
    askReasons.push("action is irreversible");
  } else if (reversibility === "unknown") {
    askReasons.push("reversibility unknown — defaulting to ask");
  }

  const requiresManualAsk = askReasons.length > 0;
  const severity: BlastSeverity =
    reversibility === "irreversible" ||
    touchesCredentials ||
    (boundary === "outside_workspace" && reversibility !== "reversible")
      ? "high"
      : reversibility === "unknown" || boundary === "outside_workspace" || boundary === "external"
        ? "medium"
        : "low";

  const base: Omit<BlastRadiusAssessment, "oneLine"> = {
    what,
    reversibility,
    boundary,
    touchesCredentials,
    credentialHints,
    outsidePaths: outsidePaths.map((p) => shortenPathForDisplay(p, cwd)),
    severity,
    requiresManualAsk,
    ...(askReasons.length > 0 ? { askReason: askReasons.join("; ") } : {}),
  };

  return {
    ...base,
    oneLine: formatBlastRadiusLine(base),
  };
}

/**
 * Builds an expandable patch / command / JSON detail view for approval modals and Telegram/PWA expansion.
 */
export function buildApprovalDetailPreview(
  rawInput: unknown,
  cwd?: string,
): ApprovalDetailPreview {
  if (!rawInput) return { headline: "Details", body: "", filetype: "json", isPatch: false };
  if (typeof rawInput === "string") {
    return { headline: "Command", body: rawInput, filetype: "bash", isPatch: false };
  }
  if (typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const obj = rawInput as Record<string, unknown>;
    const cmd = obj.CommandLine ?? obj.command ?? obj.cmd;
    if (typeof cmd === "string" && cmd.trim()) {
      const rest = Object.entries(obj).filter(
        ([k]) => k !== "CommandLine" && k !== "command" && k !== "cmd",
      );
      const meta =
        rest.length > 0
          ? "\n# " + rest.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("  ")
          : "";
      return {
        headline: "Command Preview",
        body: `${cmd}${meta}`,
        filetype: "bash",
        isPatch: false,
      };
    }

    const rawPath = obj.Path ?? obj.path ?? obj.TargetFile ?? obj.filePath ?? obj.file_path;
    const targetPath = typeof rawPath === "string" ? rawPath : "";
    const label = targetPath ? (cwd ? shortenPathForDisplay(targetPath, cwd) : basename(targetPath)) : "file";

    // Single edit (Target -> Replacement)
    if (typeof obj.Target === "string" && typeof obj.Replacement === "string") {
      const diff = buildUnifiedDiff(obj.Target, obj.Replacement, label);
      return {
        headline: `Proposed Patch: ${label}`,
        body: diff || obj.Replacement,
        filetype: "diff",
        isPatch: true,
      };
    }

    // Multi-edit (Edits: [{ Target, Replacement }])
    if (Array.isArray(obj.Edits) && obj.Edits.length > 0) {
      const chunks: string[] = [];
      for (const edit of obj.Edits) {
        if (edit && typeof edit === "object") {
          const e = edit as Record<string, unknown>;
          if (typeof e.Target === "string" && typeof e.Replacement === "string") {
            const d = buildUnifiedDiff(e.Target, e.Replacement, label);
            if (d) chunks.push(d);
          }
        }
      }
      if (chunks.length > 0) {
        return {
          headline: `Proposed Patch (${chunks.length} hunk${chunks.length === 1 ? "" : "s"}): ${label}`,
          body: chunks.join("\n\n"),
          filetype: "diff",
          isPatch: true,
        };
      }
    }

    // Full file write (compare against existing file on disk if readable & small)
    const contentText = obj.Replacement ?? obj.Content ?? obj.content;
    if (targetPath && typeof contentText === "string" && contentText.trim()) {
      const absPath = cwd ? expandUserPath(targetPath, cwd) : targetPath;
      if (absPath && existsSync(absPath)) {
        try {
          const before = readFileSync(absPath, "utf8");
          if (before.length <= 64_000) {
            const diff = buildUnifiedDiff(before, contentText, label);
            if (diff) {
              return {
                headline: `Proposed Patch: ${label}`,
                body: diff,
                filetype: "diff",
                isPatch: true,
              };
            }
          }
        } catch {
          // fall back to full content preview
        }
      }
      return {
        headline: `Proposed File: ${label}`,
        body: contentText,
        filetype: "text",
        isPatch: true,
      };
    }

    return {
      headline: "Tool Arguments",
      body: JSON.stringify(rawInput, null, 2),
      filetype: "json",
      isPatch: false,
    };
  }

  return { headline: "Details", body: String(rawInput), filetype: "text", isPatch: false };
}
