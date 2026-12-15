import { useState } from "react";
import { type SelectOption, type SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { AcpPermissionRequest } from "../acp/types.js";
import { buildApprovalDetailPreview, classifyBlastRadius } from "../store/blastRadius.js";
import type { GuardianVerdict } from "../store/guardian.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

const STEER_OPTION_ID = "__steer_tell_agy__";

interface PermissionModalProps {
  request: AcpPermissionRequest;
  cwd?: string;
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  guardianVerdict?: GuardianVerdict | null;
  onRespond: (optionId: string | null) => void;
  onSteer?: (instruction: string) => void;
}

function classifyActionBadge(title?: string, kind?: string): string {
  const hay = `${title ?? ""} ${kind ?? ""}`.toLowerCase();
  if (/(exec|command|shell|bash|run_|delete|remove|kill|sudo|rm\b)/.test(hay)) {
    return "EXECUTE";
  }
  if (/(write|edit|patch|create|modify|save|install)/.test(hay)) {
    return "WRITE";
  }
  return "TOOL";
}

export function PermissionModal({
  request,
  cwd = process.cwd(),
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
  const [showDetails, setShowDetails] = useState(true);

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
    if (key.name === "d") {
      setShowDetails((v) => !v);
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

  const blast = guardianVerdict?.blastRadius ?? classifyBlastRadius(request, cwd);
  const actionBadge = classifyActionBadge(request.toolCall.title, request.toolCall.kind);
  const riskLevel =
    guardianVerdict?.risk === "high" || blast.severity === "high"
      ? "high"
      : guardianVerdict?.risk === "medium" || blast.severity === "medium"
        ? "medium"
        : "low";
  const borderColor =
    riskLevel === "high" ? p.error : riskLevel === "medium" ? p.warning : p.success;
  const payload = buildApprovalDetailPreview(request.toolCall.rawInput, cwd);
  const modalW = Math.min(80, Math.max(54, terminalWidth - 8));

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
          : ` ${actionBadge} · 1-${selectOptions.length} pick · y allow${hasAlways ? " · a always" : ""}${canSteer ? " · t tell AGY" : ""} · d ${showDetails ? "hide" : "show"} patch · n/Esc deny `
      }
    >
      <box flexDirection="column" width="100%" gap={0} flexShrink={0}>
        <box flexDirection="row" justifyContent="space-between" width="100%" flexShrink={0}>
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
              <strong>{`[${actionBadge}]`}</strong>
            </span>
          </text>
        </box>

        {/* Primary 1-line Blast Radius summary — read first under approval fatigue */}
        <box
          flexDirection="row"
          width="100%"
          backgroundColor={p.bgElement}
          paddingLeft={1}
          paddingRight={1}
          flexShrink={0}
        >
          <text wrapMode="none">
            <span fg={borderColor}>
              <strong>{blast.oneLine}</strong>
            </span>
          </text>
        </box>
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

      {/* Full, scrollable patch/command payload — toggleable with `d` */}
      {payload.body && showDetails ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border
          borderStyle="single"
          borderColor={p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          maxHeight={11}
          title={payload.headline ? ` ${payload.headline} (d to hide) ` : " Arguments (scrollable) "}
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
                const color =
                  payload.filetype === "diff" && line.startsWith("+")
                    ? p.success
                    : payload.filetype === "diff" && line.startsWith("-")
                      ? p.error
                      : isComment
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
      ) : payload.body ? (
        <text>
          <span fg={p.textMuted}>{`▸ ${payload.headline} hidden — press d to inspect`}</span>
        </text>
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
          height={Math.min(10, selectOptions.length * 2)}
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
