import { RGBA } from "@opentui/core";
import type { ReactNode } from "react";
import type { AgyTheme } from "../themes/types.js";

interface ModalFrameProps {
  theme: AgyTheme;
  title: string;
  bottomTitle?: string;
  width: number;
  maxHeight?: number | `${number}%`;
  height?: number;
  borderColor?: string;
  borderStyle?: "single" | "double" | "rounded" | "heavy";
  onClose?: () => void;
  children: ReactNode;
}

/**
 * Centered floating modal with a real alpha scrim backdrop and click-outside dismissal.
 */
export function ModalFrame({
  theme,
  title,
  bottomTitle,
  width,
  maxHeight = "85%",
  height,
  borderColor,
  borderStyle,
  onClose,
  children,
}: ModalFrameProps) {
  const p = theme.palette;
  const scrim = theme.isLight
    ? RGBA.fromValues(0.08, 0.07, 0.06, 0.42)
    : RGBA.fromValues(0.02, 0.03, 0.05, 0.62);

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      zIndex={40}
      backgroundColor={scrim}
      justifyContent="center"
      alignItems="center"
      onMouseDown={() => {
        if (onClose) onClose();
      }}
    >
      <box
        width={width}
        height={height}
        maxHeight={maxHeight}
        border
        borderStyle={borderStyle ?? theme.borderStyle}
        borderColor={borderColor ?? p.borderActive}
        backgroundColor={p.bgElevated}
        title={title}
        bottomTitle={bottomTitle}
        bottomTitleAlignment="right"
        flexDirection="column"
        padding={1}
        gap={1}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
      >
        {children}
      </box>
    </box>
  );
}
