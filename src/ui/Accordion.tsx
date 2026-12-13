import type { ReactNode } from "react";
import type { AgyTheme } from "../themes/types.js";

interface AccordionProps {
  theme: AgyTheme;
  title: string;
  meta?: string;
  expanded: boolean;
  onToggle: () => void;
  accentColor?: string;
  children?: ReactNode;
}

export function Accordion({
  theme,
  title,
  meta,
  expanded,
  onToggle,
  accentColor,
  children,
}: AccordionProps) {
  const p = theme.palette;
  const chevron = expanded ? "▾" : "▸";

  return (
    <box flexDirection="column" width="100%">
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        height={1}
        onMouseDown={onToggle}
      >
        <text wrapMode="none">
          <span fg={accentColor ?? p.primary}>
            <strong>{`${chevron} `}</strong>
          </span>
          <span fg={p.textBright}>
            <strong>{title}</strong>
          </span>
          {meta ? <span fg={p.textMuted}>{`  ${meta}`}</span> : null}
        </text>
      </box>
      {expanded && children ? (
        <box flexDirection="column" paddingLeft={2} width="100%">
          {children}
        </box>
      ) : null}
    </box>
  );
}
