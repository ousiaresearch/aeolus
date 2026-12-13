import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useState } from "react";
import {
  formatDoctorReportText,
  runCockpitDoctor,
  type DoctorReport,
} from "../store/doctor.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { truncate } from "../utils/format.js";

export interface DoctorModalProps {
  cwd: string;
  theme: AgyTheme;
  terminalWidth: number;
  initialReport?: DoctorReport;
  onRunDoctor?: () => Promise<DoctorReport>;
  onCopyReport?: (text: string) => void;
  onClose: () => void;
}

export function DoctorModal({
  cwd,
  theme,
  terminalWidth,
  initialReport,
  onRunDoctor,
  onCopyReport,
  onClose,
}: DoctorModalProps) {
  const p = theme.palette;
  const [report, setReport] = useState<DoctorReport | null>(initialReport ?? null);
  const [loading, setLoading] = useState(!initialReport);
  const [notice, setNotice] = useState<string | null>(null);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const next = onRunDoctor ? await onRunDoctor() : await runCockpitDoctor({ cwd });
      setReport(next);
    } catch (err) {
      setNotice(`Doctor error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [cwd, onRunDoctor]);

  useEffect(() => {
    if (initialReport) return;
    void runCheck();
  }, [initialReport, runCheck]);

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r" && !loading) {
      void runCheck();
      return;
    }
    if (key.name === "c" && report) {
      onCopyReport?.(formatDoctorReportText(report));
      setNotice("Copied redacted /doctor report to clipboard");
    }
  });

  const modalW = Math.max(68, Math.min(104, terminalWidth - 6));
  const innerW = modalW - 6;

  return (
    <ModalFrame
      theme={theme}
      title=" ✦ Antigravity Cockpit Doctor (/doctor) "
      bottomTitle=" r Re-run · c Copy Report · Esc Close "
      width={modalW}
      maxHeight="88%"
      onClose={onClose}
    >
      {loading || !report ? (
        <box padding={1}>
          <text>
            <span fg={p.primary}>◐ Auditing CLI, quota pools, plugin hook SHA-256 drift, MCP security &amp; configs…</span>
          </text>
        </box>
      ) : (
        <box flexDirection="column" gap={1}>
          {/* Summary Pill Row */}
          <box
            flexDirection="row"
            justifyContent="space-between"
            backgroundColor={p.bgPanel}
            paddingLeft={1}
            paddingRight={1}
            height={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={p.success}>✓ {report.passCount} pass</span>
              <span fg={p.textMuted}>  ·  </span>
              <span fg={report.warnCount > 0 ? p.warning : p.textMuted}>
                ⚠ {report.warnCount} warn
              </span>
              <span fg={p.textMuted}>  ·  </span>
              <span fg={report.failCount > 0 ? p.error : p.textMuted}>
                ✖ {report.failCount} fail
              </span>
            </text>
            <text wrapMode="none">
              <span fg={p.textMuted}>Secret-free audit</span>
            </text>
          </box>

          {/* Diagnostic Rows */}
          <scrollbox flexGrow={1} flexShrink={1} minHeight={10} maxHeight={20} focused>
            <box flexDirection="column" gap={0}>
              {report.checks.map((item) => {
                const icon =
                  item.severity === "pass" ? "✓" : item.severity === "warn" ? "⚠" : "✖";
                const color =
                  item.severity === "pass"
                    ? p.success
                    : item.severity === "warn"
                      ? p.warning
                      : p.error;
                return (
                  <box
                    key={item.id}
                    flexDirection="column"
                    paddingLeft={1}
                    paddingRight={1}
                    marginBottom={1}
                    flexShrink={0}
                  >
                    <text wrapMode="none">
                      <span fg={color}>{icon} </span>
                      <span fg={p.accent}>[{item.category}] </span>
                      <span fg={p.textBright}>{item.label}</span>
                    </text>
                    <text wrapMode="none">
                      <span fg={p.text}>  {truncate(item.detail, innerW - 4)}</span>
                    </text>
                    {item.fixHint ? (
                      <text wrapMode="none">
                        <span fg={p.textMuted}>  → {truncate(item.fixHint, innerW - 6)}</span>
                      </text>
                    ) : null}
                  </box>
                );
              })}
            </box>
          </scrollbox>

          {notice ? (
            <text wrapMode="none">
              <span fg={p.success}>{truncate(notice, innerW)}</span>
            </text>
          ) : null}
        </box>
      )}
    </ModalFrame>
  );
}
