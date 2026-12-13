import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

export type ToastLevel = "info" | "success" | "warning" | "error";

export interface ToastNotice {
  id: string;
  message: string;
  level: ToastLevel;
  createdAt: number;
}

interface ToastHostProps {
  toast: ToastNotice | null;
  theme: AgyTheme;
  terminalWidth: number;
  onDismiss?: () => void;
}

export function ToastHost({ toast, theme, terminalWidth, onDismiss }: ToastHostProps) {
  if (!toast) return null;
  const p = theme.palette;
  const accent =
    toast.level === "error"
      ? p.error
      : toast.level === "warning"
        ? p.warning
        : toast.level === "success"
          ? p.success
          : p.primary;
  const icon =
    toast.level === "error"
      ? "✖"
      : toast.level === "warning"
        ? "▲"
        : toast.level === "success"
          ? "✓"
          : "◈";

  const maxW = Math.max(24, Math.min(68, terminalWidth - 6));
  const msg = truncate(toast.message, maxW - 6);

  return (
    <box
      position="absolute"
      bottom={2}
      right={2}
      zIndex={35}
      border
      borderStyle={theme.borderStyle}
      borderColor={accent}
      backgroundColor={p.bgElevated}
      paddingLeft={1}
      paddingRight={1}
      height={3}
      justifyContent="center"
      onMouseDown={() => {
        if (onDismiss) onDismiss();
      }}
    >
      <text wrapMode="none">
        <span fg={accent}>
          <strong>{`${icon} `}</strong>
        </span>
        <span fg={p.textBright}>{msg}</span>
      </text>
    </box>
  );
}
