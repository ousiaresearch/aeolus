/**
 * Secret & credential redactor (`src/store/redact.ts`).
 * Scrubs common API keys, bearer tokens, private key blocks, database URLs,
 * and Telegram bot tokens before clipboard copies, exports, or mobile/Telegram relays.
 */

const REDACTION_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  {
    name: "private_key_block",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED:PRIVATE_KEY]",
  },
  {
    name: "openai_anthropic_key",
    regex: /\bsk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED:API_KEY]",
  },
  {
    name: "tooling_provider_key",
    regex: /\b(?:sk_(?:live|test)_[A-Za-z0-9]{20,}|sk_[a-f0-9]{24,}|tvly-[A-Za-z0-9_-]{16,}|fc-[A-Za-z0-9_-]{16,}|re_[A-Za-z0-9_-]{16,}|lin_api_[A-Za-z0-9_-]{16,})\b/g,
    replacement: "[REDACTED:TOOL_KEY]",
  },
  {
    name: "google_api_key",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: "[REDACTED:GOOGLE_KEY]",
  },
  {
    name: "github_token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g,
    replacement: "[REDACTED:GITHUB_TOKEN]",
  },
  {
    name: "github_pat",
    regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
    replacement: "[REDACTED:GITHUB_PAT]",
  },
  {
    name: "aws_access_key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED:AWS_KEY]",
  },
  {
    name: "slack_token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    replacement: "[REDACTED:SLACK_TOKEN]",
  },
  {
    name: "telegram_bot_token",
    regex: /(?:bot)?\d{8,11}:[A-Za-z0-9_-]{30,}\b/g,
    replacement: "[REDACTED:TELEGRAM_TOKEN]",
  },
  {
    name: "bearer_token",
    regex: /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
    replacement: "$1[REDACTED:BEARER]",
  },
  {
    name: "url_credentials",
    regex: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/g,
    replacement: "$1[REDACTED]$3",
  },
  {
    name: "env_secret_assignment",
    regex:
      /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*\s*[:=]\s*["']?)([^\s"']{8,})(["']?)/g,
    replacement: "$1[REDACTED]$3",
  },
];

export interface RedactionResult {
  text: string;
  redactedCount: number;
}

export function redactSecretsWithCount(input: string): RedactionResult {
  if (!input) return { text: input, redactedCount: 0 };
  let out = input;
  let redactedCount = 0;
  for (const rule of REDACTION_PATTERNS) {
    out = out.replace(rule.regex, (...args) => {
      redactedCount++;
      const fullMatch = args[0] as string;
      // Preserve regex capture group backreferences ($1, $3) cleanly
      return rule.replacement.replace(/\$(\d+)/g, (_, idxStr) => {
        const idx = Number.parseInt(idxStr, 10);
        return typeof args[idx] === "string" ? (args[idx] as string) : fullMatch;
      });
    });
  }
  return { text: out, redactedCount };
}

export function redactSecrets(input: string): string {
  return redactSecretsWithCount(input).text;
}

/**
 * Recursively redacts secrets from arbitrary JSON-like values (strings, arrays, objects)
 * so structured payloads such as `PendingApproval.rawInput` never leak credentials
 * over WebSockets, Telegram, or logs.
 */
export function redactUnknownSecrets(value: unknown, maxDepth = 8): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactSecrets(value);
  if (typeof value !== "object" || maxDepth <= 0) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknownSecrets(item, maxDepth - 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = redactUnknownSecrets(v, maxDepth - 1);
  }
  return out;
}
