import { useState } from "react";
import { pathToFiletype, type SelectOption, type SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { AcpPermissionRequest } from "../acp/types.js";
import type { GuardianVerdict } from "../store/guardian.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

const STEER_OPTION_ID = "__steer_tell_agy__";

interface PermissionModalProps {
  request: AcpPermissionRequest;
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  guardianVerdict?: GuardianVerdict | null;
  onRespond: (optionId: string | null) => void;
  onSteer?: (instruction: string) => void;
}

function classifyRisk(title?: string, kind?: string): {
  level: "high" | "medium" | "low";
  label: string;
} {
  const hay = `${title ?? ""} ${kind ?? ""}`.toLowerCase();
  if (/(exec|command|shell|bash|run_|delete|remove|kill|sudo|rm\b)/.test(hay)) {
    return { level: "high", label: "EXECUTE" };
  }
  if (/(write|edit|patch|create|modify|save|install)/.test(hay)) {
    return { level: "medium", label: "WRITE" };
  }
  return { level: "low", label: "TOOL" };
}

function formatPermissionPayload(rawInput: unknown): {
  headline?: string;
  body: string;
  filetype: string;
} {
  if (!rawInput) return { body: "", filetype: "json" };
  if (typeof rawInput === "object" && rawInput !== null) {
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
        headline: "Command Preview (full, scrollable):",
        body: `${cmd}${meta}`,
        filetype: "bash",
      };
    }
    const targetPath = obj.Path ?? obj.path ?? obj.TargetFile ?? obj.filePath;
    const codeText = obj.Replacement ?? obj.Content ?? obj.content;
    if (typeof targetPath === "string" && typeof codeText === "string" && codeText.trim()) {
      return {
        headline: `File Preview: ${targetPath}`,
        body: codeText,
        filetype: pathToFiletype(targetPath) ?? "text",
      };
    }
    return {
      body: JSON.stringify(rawInput, null, 2),
      filetype: "json",
    };
  }
  return { body: String(rawInput), filetype: "bash" };
}

export function PermissionModal({
  request,
  theme,
  syntaxStyle = null,
  terminalWidth = 100,
  guardianVerdict = null,
  onRespond,
  onSteer,
}: PermissionModalProps) {
  const p = theme.palette;
  const [steeringMode, setSteeringMode] = useState(false);
  const [steerText, setSteerText] = useState("");

  const opts =
    request.options.length > 0
      ? request.options
      : [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ];

  const hasAlways = opts.some(
    (o) => o.kind === "allow_always" || o.optionId.includes("always"),
  );
  const canSteer = typeof onSteer === "function";

  const submitSteer = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setSteeringMode(false);
      return;
    }
    onSteer?.(trimmed);
  };

  useKeyboard((key) => {
    if (steeringMode) {
      if (key.name === "escape") {
        setSteeringMode(false);
      }
      return;
    }

    if (key.name === "escape") {
      onRespond(null);
      return;
    }
    const digit = Number.parseInt(key.name, 10);
    if (digit >= 1 && digit <= opts.length) {
      onRespond(opts[digit - 1].optionId);
      return;
    }
    if (canSteer && (key.name === "t" || digit === opts.length + 1)) {
      setSteeringMode(true);
      return;
    }
    if (key.name === "y") {
      const allow =
        opts.find((o) => o.kind?.includes("allow") || o.optionId.includes("allow")) ?? opts[0];
      if (allow) onRespond(allow.optionId);
    } else if (key.name === "a") {
      const always = opts.find(
        (o) => o.kind === "allow_always" || o.optionId.includes("always"),
      );
      if (always) onRespond(always.optionId);
    } else if (key.name === "n") {
      const deny = opts.find(
        (o) => o.kind?.includes("reject") || o.optionId.includes("reject"),
      );
      onRespond(deny ? deny.optionId : null);
    }
  });

  const selectOptions: SelectOption[] = opts.map((o, idx) => ({
    name: `[${idx + 1}] ${o.name}`,
    description: o.kind ?? o.optionId,
    value: o.optionId,
  }));
  if (canSteer) {
    selectOptions.push({
      name: `[${opts.length + 1}] No, and tell AGY…`,
      description: "Deny this tool call and steer AGY with an inline instruction (shortcut: t)",
      value: STEER_OPTION_ID,
    });
  }

  const risk = classifyRisk(request.toolCall.title, request.toolCall.kind);
  const borderColor =
    risk.level === "high" ? p.error : risk.level === "medium" ? p.warning : p.info;
  const payload = formatPermissionPayload(request.toolCall.rawInput);
  const modalW = Math.min(76, Math.max(50, terminalWidth - 8));

  const guardianColor =
    guardianVerdict?.risk === "high"
      ? p.error
      : guardianVerdict?.risk === "medium"
        ? p.warning
        : p.success;

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderStyle="double"
      borderColor={borderColor}
      title=" ▲ TOOL PERMISSION REQUIRED "
      bottomTitle={
        steeringMode
          ? " STEER MODE · Enter send instruction · Esc back to options "
          : ` ${risk.label} · 1-${selectOptions.length} pick · y allow${hasAlways ? " · a always" : ""}${canSteer ? " · t tell AGY" : ""} · n/Esc deny `
      }
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text>
          <span fg={p.textBright}>
            <strong>{request.toolCall.title || request.toolCall.kind || "Agent Tool Call"}</strong>
          </span>
          {request.toolCall.kind ? (
            <span fg={p.accent}>{` [${request.toolCall.kind}]`}</span>
          ) : null}
        </text>
        <text wrapMode="none">
          <span fg={borderColor}>
            <strong>{`[${risk.label}]`}</strong>
          </span>
        </text>
      </box>

      {guardianVerdict ? (
        <box
          flexDirection="row"
          width="100%"
          backgroundColor={p.bgElement}
          paddingLeft={1}
          paddingRight={1}
          flexShrink={0}
        >
          <text>
            <span fg={guardianColor}>
              <strong>{`◈ GUARDIAN (${guardianVerdict.decision.toUpperCase()} · ${guardianVerdict.risk}) `}</strong>
            </span>
            <span fg={p.text}>{guardianVerdict.reason}</span>
          </text>
        </box>
      ) : null}

      {/* Full, scrollable payload — never silently truncates risky tail args */}
      {payload.body ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border
          borderStyle="single"
          borderColor={p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          maxHeight={11}
          title={payload.headline ? ` ${payload.headline} ` : " Arguments (scrollable) "}
          titleColor={p.textMuted}
        >
          <scrollbox maxHeight={9} backgroundColor={p.bg}>
            {syntaxStyle ? (
              <code
                content={payload.body}
                filetype={payload.filetype}
                syntaxStyle={syntaxStyle}
                conceal={false}
              />
            ) : (
              payload.body.split("\n").map((line, i) => {
                const isComment = line.trimStart().startsWith("#");
                const color = isComment
                  ? p.syntaxComment
                  : payload.filetype === "bash"
                    ? p.textBright
                    : p.text;
                return (
                  <text key={i}>
                    <span fg={color}>{line}</span>
                  </text>
                );
              })
            )}
          </scrollbox>
        </box>
      ) : null}

      {steeringMode ? (
        <box
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={p.primary}
          backgroundColor={p.bg}
          paddingLeft={1}
          paddingRight={1}
          height={4}
          flexShrink={0}
          title=" No, and tell AGY what to do instead "
          titleColor={p.primary}
        >
          <input
            focused
            value={steerText}
            placeholder="e.g., Use dry-run first, or edit src/foo.ts instead…"
            textColor={p.textBright}
            placeholderColor={p.textMuted}
            backgroundColor={p.bg}
            onInput={(v) => setSteerText(v)}
            onSubmit={(v) => submitSteer(typeof v === "string" ? v : steerText)}
          />
          <text wrapMode="none">
            <span fg={p.primary}>Enter</span>
            <span fg={p.textMuted}> Deny &amp; steer  ·  </span>
            <span fg={p.warning}>Esc</span>
            <span fg={p.textMuted}> Back to options</span>
          </text>
        </box>
      ) : (
        <box
          height={Math.min(12, selectOptions.length * 2 + 2)}
          flexShrink={0}
          backgroundColor={p.bgPanel}
        >
          <select
            flexGrow={1}
            focused
            options={selectOptions}
            showDescription
            wrapSelection
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElement}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onSelect={(_, opt) => {
              const val = opt?.value ? String(opt.value) : null;
              if (val === STEER_OPTION_ID) {
                setSteeringMode(true);
                return;
              }
              onRespond(val);
            }}
          />
        </box>
      )}

      {!steeringMode ? (
        <text wrapMode="none">
          <span fg={p.primary}>{`1-${selectOptions.length}`}</span>
          <span fg={p.textMuted}> Pick · </span>
          <span fg={p.success}>y</span>
          <span fg={p.textMuted}> Allow</span>
          {hasAlways ? (
            <span fg={p.textMuted}>
              {" · "}
              <span fg={p.warning}>a</span>
              {" Always"}
            </span>
          ) : null}
          {canSteer ? (
            <span fg={p.textMuted}>
              {" · "}
              <span fg={p.accent}>t</span>
              {" Tell AGY"}
            </span>
          ) : null}
          <span fg={p.textMuted}>{" · "}</span>
          <span fg={p.error}>n/Esc</span>
          <span fg={p.textMuted}> Deny</span>
        </text>
      ) : null}
    </ModalFrame>
  );
}
