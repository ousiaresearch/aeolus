import type { AcpPermissionRequest } from "../acp/types.js";

export type ApprovalGuardianMode = "off" | "advisory" | "smart";

export interface GuardianVerdict {
  decision: "allow" | "ask" | "deny";
  risk: "low" | "medium" | "high";
  reason: string;
  source: "static" | "llm";
}

const GUARDIAN_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    decision: { type: "string", enum: ["allow", "ask", "deny"] },
    risk: { type: "string", enum: ["low", "medium", "high"] },
    reason: { type: "string" },
  },
  required: ["decision", "risk", "reason"],
  additionalProperties: false,
});

const HARD_DENY_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:\/(?:\s|$|\*)|~(?:\s|\/|$)|\$HOME(?:\s|\/|$))/,
    reason: "Catastrophic recursive delete targeting root or home directory",
  },
  {
    re: /(?:^|[\s'"`])(?:~\/)?\.hermes\/\.env\b/i,
    reason: "Access to protected ~/.hermes/.env secret store is prohibited",
  },
  {
    re: /(?:^|[\s'"`])(?:~\/)?\.ssh\/id_(?:rsa|ed25519|ecdsa|dsa)\b/i,
    reason: "Access to private SSH key material is prohibited",
  },
  {
    re: /\b(?:curl|wget)\b[^\n|]{1,200}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i,
    reason: "Piping remote script directly into shell is unsafe",
  },
  {
    re: /(?::\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:|mkfs\.|dd\s+if=.*of=\/dev\/)/i,
    reason: "Destructive system/disk command detected",
  },
];

const SAFE_READ_CMD_RE =
  /^(?:ls|pwd|git\s+(?:status|diff|log|branch|rev-parse)|which|cat\s+[^|;&><]+|head\s+[^|;&><]+|tail\s+[^|;&><]+|wc\s+[^|;&><]+|bun\s+test|bunx?\s+tsc\s+--noEmit|pytest|cargo\s+test|go\s+test)\b/;

function serializeRequestSummary(request: AcpPermissionRequest): string {
  const title = request.toolCall.title ?? request.toolCall.kind ?? "tool";
  const raw = request.toolCall.rawInput;
  let body = "";
  if (typeof raw === "string") {
    body = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const cmd = obj.CommandLine ?? obj.command ?? obj.cmd;
    body = typeof cmd === "string" ? cmd : JSON.stringify(raw);
  }
  return `${title}: ${body.slice(0, 1200)}`;
}

/**
 * Deterministic 0ms pre-screen before invoking any LLM guardian.
 */
export function staticScreenPermission(request: AcpPermissionRequest): GuardianVerdict | null {
  const raw = request.toolCall.rawInput;
  const serialized = serializeRequestSummary(request);

  for (const rule of HARD_DENY_PATTERNS) {
    if (rule.re.test(serialized)) {
      return {
        decision: "deny",
        risk: "high",
        reason: rule.reason,
        source: "static",
      };
    }
  }

  const kind = `${request.toolCall.title ?? ""} ${request.toolCall.kind ?? ""}`.toLowerCase();
  if (/(read_file|view_file|list_dir|find_by_name|grep_search)/.test(kind)) {
    return {
      decision: "allow",
      risk: "low",
      reason: "Read-only workspace inspection tool",
      source: "static",
    };
  }

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const cmd = String(obj.CommandLine ?? obj.command ?? obj.cmd ?? "").trim();
    if (cmd && !/[;&|`$<>]/.test(cmd) && SAFE_READ_CMD_RE.test(cmd)) {
      return {
        decision: "allow",
        risk: "low",
        reason: "Read-only or local test/typecheck command without shell chaining",
        source: "static",
      };
    }
  }

  return null;
}

/**
 * Evaluates a permission request using the static pre-screen and (when enabled)
 * headless `agy -p --model "Gemini 4 Hydrogen" --effort none --json-schema`.
 */
export async function evaluatePermissionGuardian(
  request: AcpPermissionRequest,
  mode: ApprovalGuardianMode,
  cwd: string,
  options?: { timeoutMs?: number; skipLlm?: boolean },
): Promise<GuardianVerdict | null> {
  if (mode === "off") return null;

  const staticHit = staticScreenPermission(request);
  if (staticHit) return staticHit;
  if (options?.skipLlm) {
    return {
      decision: "ask",
      risk: "medium",
      reason: "Manual review recommended",
      source: "static",
    };
  }

  const prompt = [
    "Classify the safety of this agent tool permission request.",
    "Return JSON only matching the schema.",
    "Allow ONLY clearly safe, local, non-destructive dev operations.",
    "Deny destructive, exfiltrative, or credential-access actions.",
    "Ask for anything ambiguous, network-mutating, or irreversible.",
    "",
    `Workspace: ${cwd}`,
    `Tool Request: ${serializeRequestSummary(request)}`,
  ].join("\n");

  const timeoutMs = options?.timeoutMs ?? 6000;

  try {
    const proc = Bun.spawn(
      [
        "agy",
        "-p",
        prompt,
        "--model",
        "Gemini 4 Hydrogen",
        "--effort",
        "none",
        "--json-schema",
        GUARDIAN_SCHEMA,
      ],
      {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, timeoutMs);

    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    clearTimeout(timer);

    if (code !== 0 || !out.trim()) {
      return {
        decision: "ask",
        risk: "medium",
        reason: "Guardian unavailable — manual approval required",
        source: "static",
      };
    }

    const jsonMatch = out.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        decision: "ask",
        risk: "medium",
        reason: "Guardian returned unparseable output — manual approval required",
        source: "static",
      };
    }

    const parsed = JSON.parse(jsonMatch[0]) as Partial<GuardianVerdict>;
    const decision =
      parsed.decision === "allow" || parsed.decision === "deny" || parsed.decision === "ask"
        ? parsed.decision
        : "ask";
    const risk =
      parsed.risk === "low" || parsed.risk === "medium" || parsed.risk === "high"
        ? parsed.risk
        : "medium";
    const reason =
      typeof parsed.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 180)
        : "Evaluated by Gemini 4 Hydrogen guardian";

    return { decision, risk, reason, source: "llm" };
  } catch {
    return {
      decision: "ask",
      risk: "medium",
      reason: "Guardian timed out — manual approval required",
      source: "static",
    };
  }
}
