import { EmbeddedTerminalRenderable } from "@opentui/core";
import { extend, useKeyboard } from "@opentui/react";
import { createElement, useEffect, useRef, useState } from "react";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

let registeredEmbeddedTerminal = false;
function ensureEmbeddedTerminalRegistered(): void {
  if (registeredEmbeddedTerminal) return;
  try {
    extend({ "embedded-terminal": EmbeddedTerminalRenderable });
    registeredEmbeddedTerminal = true;
  } catch {
    // already registered or test renderer without native terminal support
  }
}

export interface EmbeddedTerminalDrawerProps {
  cwd: string;
  theme: AgyTheme;
  terminalWidth?: number;
  terminalHeight?: number;
  disableSpawn?: boolean;
  onClose: () => void;
}

export function EmbeddedTerminalDrawer({
  cwd,
  theme,
  terminalWidth = 114,
  terminalHeight = 36,
  disableSpawn = false,
  onClose,
}: EmbeddedTerminalDrawerProps) {
  ensureEmbeddedTerminalRegistered();
  const p = theme.palette;
  const termRef = useRef<EmbeddedTerminalRenderable | null>(null);
  const ptyRef = useRef<{ write: (data: Uint8Array | string) => void; resize?: (c: number, r: number) => void } | null>(null);
  const [status, setStatus] = useState(disableSpawn ? "offline preview" : "spawning shell…");

  const modalW = Math.min(132, Math.max(70, terminalWidth - 6));
  const termCols = Math.max(40, modalW - 6);
  const termRows = Math.max(10, Math.min(24, terminalHeight - 10));

  useKeyboard((key) => {
    // Ctrl+] or Esc closes the interactive PTY drawer cleanly without conflicting with shell Ctrl+C
    if ((key.ctrl && key.name === "]") || key.name === "escape") {
      onClose();
    }
  });

  useEffect(() => {
    const term = termRef.current;
    if (disableSpawn) {
      try {
        term?.write?.(`Aeolus Embedded PTY (${cwd})\r\nPress Esc or Ctrl+] to close.\r\n`);
      } catch {
        // ignore in headless test
      }
      return;
    }

    const shell = process.env.SHELL || "/bin/zsh";
    let proc: ReturnType<typeof Bun.spawn> | null = null;
    try {
      proc = Bun.spawn([shell, "-i"], {
        cwd,
        env: { ...process.env, TERM: "xterm-256color" },
        terminal: {
          cols: termCols,
          rows: termRows,
          data(_t, chunk) {
            try {
              termRef.current?.write(chunk);
            } catch {
              // ignore
            }
          },
        },
      } as Parameters<typeof Bun.spawn>[1]);
      const pty = (proc as unknown as { terminal?: { write: (d: Uint8Array | string) => void; resize?: (c: number, r: number) => void } }).terminal;
      if (pty) {
        ptyRef.current = pty;
        setStatus(`${shell} (pid ${proc.pid})`);
      } else {
        setStatus("PTY unavailable in this Bun runtime");
      }
      void proc.exited.then((code) => {
        setStatus(`exited (${code})`);
      });
    } catch (err) {
      setStatus(`shell error: ${err instanceof Error ? err.message : String(err)}`);
    }

    return () => {
      ptyRef.current = null;
      try {
        proc?.kill();
      } catch {
        // ignore
      }
    };
  }, [cwd, disableSpawn, termCols, termRows]);

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.accent}
      title={` ▸ EMBEDDED PTY TERMINAL (${status}) `}
      bottomTitle=" Interactive shell · Esc or Ctrl+] close "
      onClose={onClose}
    >
      <box
        height={termRows + 2}
        flexShrink={0}
        border
        borderStyle="single"
        borderColor={p.border}
        backgroundColor={p.bg}
      >
        {createElement("embedded-terminal", {
          ref: termRef,
          focused: true,
          cols: termCols,
          rows: termRows,
          maxScrollback: 1000,
          selectable: true,
          onData: (bytes: Uint8Array) => {
            try {
              ptyRef.current?.write(bytes);
            } catch {
              // ignore
            }
          },
          onTerminalResize: (c: number, r: number) => {
            try {
              ptyRef.current?.resize?.(c, r);
            } catch {
              // ignore
            }
          },
        })}
      </box>
    </ModalFrame>
  );
}
