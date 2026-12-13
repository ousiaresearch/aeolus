import { useKeyboard } from "@opentui/react";
import type { SessionInsightsReport } from "../store/sessionIndex.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

function renderBar(value: number, max: number, width = 18): string {
  if (max <= 0 || value <= 0) return "░".repeat(width);
  const filled = Math.max(1, Math.min(width, Math.round((value / max) * width)));
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export interface InsightsModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  report: SessionInsightsReport;
  onRefresh: () => void;
  onExportMd: () => void;
  onClose: () => void;
}

export function InsightsModal({
  theme,
  terminalWidth,
  report,
  onRefresh,
  onExportMd,
  onClose,
}: InsightsModalProps) {
  const p = theme.palette;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r") {
      onRefresh();
      return;
    }
    if (key.name === "s") {
      onExportMd();
    }
  });

  const modalWidth = Math.min(Math.max(66, terminalWidth - 8), 96);
  const maxPool = Math.max(
    1,
    report.poolBreakdown.gemini.sessions,
    report.poolBreakdown.thirdParty.sessions,
    report.poolBreakdown.other.sessions,
  );
  const maxTool = Math.max(1, ...report.topTools.map((t) => t.count));

  return (
    <ModalFrame
      theme={theme}
      title=" Session Insights & Telemetry "
      bottomTitle=" r re-sync · s export current session · Esc close "
      width={modalWidth}
      maxHeight="85%"
      onClose={onClose}
    >
      <scrollbox flexGrow={1} flexShrink={1} minHeight={8}>
        <box flexDirection="column" gap={1}>
          <box flexDirection="row" justifyContent="space-between">
            <text fg={p.accent}>
              <strong>{`Sessions: ${report.totalSessions} · Messages: ${report.totalMessages}`}</strong>
            </text>
            <text fg={p.success}>
              <strong>{`Cache Hit: ${report.tokens.cacheHitPct}%`}</strong>
            </text>
          </box>

          <text fg={p.text}>
            {`Sources: agy=${report.bySource.agy}  hermes=${report.bySource.hermes}  claude=${report.bySource.claude}  codex=${report.bySource.codex}`}
          </text>

          <text fg={p.textMuted}>
            {`Tokens: in=${fmtCompact(report.tokens.input)}  out=${fmtCompact(report.tokens.output)}  cache_read=${fmtCompact(report.tokens.cacheRead)}`}
          </text>

          <box flexDirection="column">
            <text fg={p.secondary}>
              <strong>First-Party Pool Mix</strong>
            </text>
            <text fg={p.textBright}>
              {`Gemini     ${renderBar(report.poolBreakdown.gemini.sessions, maxPool)} ${report.poolBreakdown.gemini.sessions} sess (${fmtCompact(report.poolBreakdown.gemini.tokens)} tok)`}
            </text>
            <text fg={p.textBright}>
              {`Claude/GPT ${renderBar(report.poolBreakdown.thirdParty.sessions, maxPool)} ${report.poolBreakdown.thirdParty.sessions} sess (${fmtCompact(report.poolBreakdown.thirdParty.tokens)} tok)`}
            </text>
            <text fg={p.textMuted}>
              {`Other/Unk  ${renderBar(report.poolBreakdown.other.sessions, maxPool)} ${report.poolBreakdown.other.sessions} sess`}
            </text>
          </box>

          <box flexDirection="column">
            <text fg={p.secondary}>
              <strong>Top Tools</strong>
            </text>
            {report.topTools.length === 0 ? (
              <text fg={p.textMuted}>No tool usage recorded in indexed transcripts yet.</text>
            ) : (
              report.topTools.slice(0, 6).map((t) => (
                <text key={t.name} fg={p.textBright}>
                  {`${t.name.slice(0, 18).padEnd(18, " ")} ${renderBar(t.count, maxTool, 14)} ${t.count}`}
                </text>
              ))
            )}
          </box>

          {report.topWorkspaces.length > 0 ? (
            <box flexDirection="column">
              <text fg={p.secondary}>
                <strong>Top Workspaces</strong>
              </text>
              {report.topWorkspaces.slice(0, 4).map((w) => (
                <text key={w.cwd} fg={p.text}>
                  {`${String(w.sessions).padStart(3, " ")}×  ${w.cwd}`}
                </text>
              ))}
            </box>
          ) : null}
        </box>
      </scrollbox>
    </ModalFrame>
  );
}
