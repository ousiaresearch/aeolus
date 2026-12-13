import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { AcpPermissionRequest } from "../acp/types.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

interface PermissionModalProps {
  request: AcpPermissionRequest;
  theme: AgyTheme;
  onRespond: (optionId: string | null) => void;
}

export function PermissionModal({ request, theme, onRespond }: PermissionModalProps) {
  const p = theme.palette;

  const opts = request.options.length > 0
    ? request.options
    : [
        { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject_once", name: "Deny", kind: "reject_once" },
      ];

  useKeyboard((key) => {
    if (key.name === "escape") {
      onRespond(null);
      return;
    }
    const digit = Number.parseInt(key.name, 10);
    if (digit >= 1 && digit <= opts.length) {
      onRespond(opts[digit - 1].optionId);
      return;
    }
    if (key.name === "y") {
      const allow = opts.find((o) => o.kind?.includes("allow") || o.optionId.includes("allow")) ?? opts[0];
      if (allow) onRespond(allow.optionId);
    } else if (key.name === "a") {
      const always = opts.find((o) => o.kind === "allow_always" || o.optionId.includes("always"));
      if (always) onRespond(always.optionId);
    } else if (key.name === "n") {
      const deny = opts.find((o) => o.kind?.includes("reject") || o.optionId.includes("reject"));
      onRespond(deny ? deny.optionId : null);
    }
  });

  const selectOptions: SelectOption[] = opts.map((o, idx) => ({
    name: `[${idx + 1}] ${o.name}`,
    description: o.kind ?? o.optionId,
    value: o.optionId,
  }));

  const rawArgs = request.toolCall.rawInput
    ? truncate(JSON.stringify(request.toolCall.rawInput, null, 2), 360)
    : "";

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
    >
      <box
        flexDirection="column"
        width={68}
        maxWidth="92%"
        backgroundColor={p.bgElevated}
        border
        borderStyle="double"
        borderColor={p.warning}
        padding={1}
        gap={1}
        title=" ▲ TOOL PERMISSION REQUIRED "
        titleColor={p.warning}
      >
        <text>
          <span fg={p.textBright}>
            <strong>{request.toolCall.title || request.toolCall.kind || "Agent Tool Call"}</strong>
          </span>
          {request.toolCall.kind ? (
            <span fg={p.accent}>{` [${request.toolCall.kind}]`}</span>
          ) : null}
        </text>

        {rawArgs ? (
          <box
            backgroundColor={p.bg}
            border
            borderStyle="single"
            borderColor={p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            maxHeight={8}
          >
            <text>
              <span fg={p.text}>{rawArgs}</span>
            </text>
          </box>
        ) : null}

        <box height={Math.min(10, selectOptions.length * 2 + 2)} backgroundColor={p.bgPanel}>
          <select
            flexGrow={1}
            focused
            options={selectOptions}
            showDescription
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElement}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onSelect={(_, opt) => {
              onRespond(opt?.value ? String(opt.value) : null);
            }}
          />
        </box>

        <text>
          <span fg={p.primary}>1-4</span>
          <span fg={p.textMuted}> Quick pick  ·  </span>
          <span fg={p.success}>y</span>
          <span fg={p.textMuted}> Allow  ·  </span>
          <span fg={p.error}>n / Esc</span>
          <span fg={p.textMuted}> Deny</span>
        </text>
      </box>
    </box>
  );
}
