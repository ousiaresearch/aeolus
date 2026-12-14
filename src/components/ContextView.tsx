import { useKeyboard } from "@opentui/react";
import type { AppState } from "../store/appStore.js";
import { getCacheWarmth } from "../store/cacheClock.js";
import {
  computeQuotaBurnForecast,
  formatBucketSummary,
  recordQuotaSample,
} from "../store/quota.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, makeProgressBar } from "../utils/format.js";

interface ContextViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  focused?: boolean;
  onQuickCompact?: () => void;
  onRefreshQuota?: () => void;
  onPivot?: () => void;
}

function normalizeSegments(counts: number[], totalWidth: number): number[] {
  const sum = counts.reduce((a, b) => a + b, 0);
  if (sum <= totalWidth) return counts;
  // Scale down proportionally so rendered characters never exceed totalWidth
  const out = counts.map((c) => (c > 0 ? Math.max(1, Math.floor((c / sum) * totalWidth)) : 0));
  let cur = out.reduce((a, b) => a + b, 0);
  while (cur > totalWidth) {
    let maxIdx = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i] > out[maxIdx]) maxIdx = i;
    }
    if (out[maxIdx] <= 0) break;
    out[maxIdx]--;
    cur--;
  }
  return out;
}

export function ContextView({
  state,
  theme,
  width,
  focused = false,
  onQuickCompact,
  onRefreshQuota,
  onPivot,
}: ContextViewProps) {
  const p = theme.palette;

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "c" && onQuickCompact) onQuickCompact();
    else if (key.name === "r" && onRefreshQuota) onRefreshQuota();
    else if (key.name === "p" && onPivot) onPivot();
  });

  const ctx = state.contextUsage;
  const size = Math.max(1, ctx.size);
  const used = Math.max(0, ctx.used);
  const free = Math.max(0, size - used);
  const usedPct = Math.min(100, (used / size) * 100);

  const tu = ctx.turnUsage;
  const inputTok = tu?.inputTokens ?? used;
  const cachedTok = tu?.cachedReadTokens ?? 0;
  const thoughtTok = tu?.thoughtTokens ?? 0;
  const outputTok = tu?.outputTokens ?? 0;
  const uncachedInput = Math.max(0, inputTok - cachedTok);
  const denom = inputTok + cachedTok;
  const cacheRate = denom > 0 ? Math.min(100, (cachedTok / denom) * 100) : 0;

  // Compute bar width from actual pane width so segments never wrap/overflow
  const barWidth = Math.max(20, Math.min(68, width - 12));
  const rawSeg = (n: number) => (n > 0 ? Math.max(1, Math.round((n / size) * barWidth)) : 0);
  const [sCached, sInput, sThought, sOutput] = normalizeSegments(
    [rawSeg(cachedTok), rawSeg(uncachedInput), rawSeg(thoughtTok), rawSeg(outputTok)],
    barWidth,
  );
  const sFree = Math.max(0, barWidth - (sCached + sInput + sThought + sOutput));

  // Context Pin bar (synced live with ~/.gemini/aeolus/token-guard.json)
  const softPin = Math.max(1, state.tokenGuard.softContextPinTokens);
  const hardPin = Math.max(softPin + 1, state.tokenGuard.hardContextPinTokens);
  const pinPct = Math.min(100, (used / hardPin) * 100);
  const pinColor =
    used >= hardPin ? p.error : used >= softPin ? p.warning : p.success;
  const pinStatus =
    used >= hardPin
      ? "HARD PIN REACHED — compact now"
      : used >= softPin
        ? "SOFT PIN — consider /compact"
        : "within budget";

  // Cumulative session totals
  const cumulative = state.turnHistory.reduce(
    (acc, t) => ({
      input: acc.input + t.usage.inputTokens,
      cached: acc.cached + t.usage.cachedReadTokens,
      output: acc.output + t.usage.outputTokens,
      thought: acc.thought + t.usage.thoughtTokens,
    }),
    { input: 0, cached: 0, output: 0, thought: 0 },
  );
  const cumDenom = cumulative.input + cumulative.cached;
  const cumCachePct = cumDenom > 0 ? (cumulative.cached / cumDenom) * 100 : cacheRate;

  const warmth = getCacheWarmth(state.cacheClock);
  const warmthColor =
    warmth.status === "warm"
      ? p.success
      : warmth.status === "expiring" || warmth.status === "cold"
        ? p.warning
        : p.textMuted;

  const maxTurn = Math.max(
    1,
    ...state.turnHistory.map((t) => t.usage.totalTokens || t.usage.inputTokens),
  );

  const twoCol = width >= 88;
  const quotaBarW = twoCol ? 18 : 24;

  return (
    <scrollbox
      flexGrow={1}
      height="100%"
      focused={focused}
      backgroundColor={p.bg}
      border
      borderStyle={theme.borderStyle}
      borderColor={p.border}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      title=" ◔ Context & Token Visualizer "
      titleColor={p.primary}
    >
      <box flexDirection="column" gap={1}>
        {/* Action Bar */}
        <box
          flexDirection="row"
          justifyContent="space-between"
          height={1}
          backgroundColor={p.bgPanel}
          paddingLeft={1}
          paddingRight={1}
        >
          <text wrapMode="none">
            <span fg={p.primary}>c</span>
            <span fg={p.textMuted}> Compact  ·  </span>
            <span fg={p.info}>r</span>
            <span fg={p.textMuted}> Refresh Quota  ·  </span>
            <span fg={p.accent}>p</span>
            <span fg={p.textMuted}> Smart /pivot  ·  </span>
            <span fg={p.secondary}>/pin &lt;softK&gt;</span>
            <span fg={p.textMuted}> Tune Pin</span>
          </text>
          <text wrapMode="none">
            <span fg={warmthColor}>{warmth.label}</span>
          </text>
        </box>

        {/* Master Stacked Context Window Bar + Effective Context Pin */}
        <box
          flexDirection="column"
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.borderActive}
          padding={1}
          gap={0}
          title={` Window Utilization: ${usedPct.toFixed(1)}% (${fmtTokens(used)} / ${fmtTokens(size)}) `}
          titleColor={p.primary}
        >
          <text wrapMode="none">
            <span fg={p.success}>{"█".repeat(sCached)}</span>
            <span fg={p.info}>{"█".repeat(sInput)}</span>
            <span fg={p.accent}>{"█".repeat(sThought)}</span>
            <span fg={p.primary}>{"█".repeat(sOutput)}</span>
            <span fg={p.borderMuted}>{"░".repeat(sFree)}</span>
          </text>
          <text>
            <span fg={p.success}>■ Cached </span>
            <span fg={p.textBright}>{`${fmtTokens(cachedTok)}  `}</span>
            <span fg={p.info}>■ Fresh </span>
            <span fg={p.textBright}>{`${fmtTokens(uncachedInput)}  `}</span>
            <span fg={p.accent}>■ Thought </span>
            <span fg={p.textBright}>{`${fmtTokens(thoughtTok)}  `}</span>
            <span fg={p.primary}>■ Out </span>
            <span fg={p.textBright}>{`${fmtTokens(outputTok)}  `}</span>
            <span fg={p.textMuted}>□ Free </span>
            <span fg={p.text}>{fmtTokens(free)}</span>
          </text>
          <text wrapMode="none">
            <span fg={p.textMuted}>Context Pin </span>
            <span fg={pinColor}>{makeProgressBar(pinPct, Math.min(28, Math.max(12, barWidth - 36)))}</span>
            <span fg={pinColor}>{` ${fmtTokens(used)}/${fmtTokens(hardPin)}`}</span>
            <span fg={p.textMuted}>
              {` (soft ${fmtTokens(softPin)} · ${pinStatus})`}
            </span>
          </text>
        </box>

        {/* First-Party Dual-Pool Quota Monitor (agy usage --json) */}
        <box
          flexDirection="column"
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.border}
          padding={1}
          gap={0}
          title=" First-Party Quota Pools (agy usage --json) "
          titleColor={p.info}
        >
          {state.quota && state.quota.groups.length > 0 ? (
            <box flexDirection="column" gap={1}>
            <box flexDirection={twoCol ? "row" : "column"} gap={2}>
              {/* Gemini Pool */}
              <box flexDirection="column" flexGrow={1} gap={0}>
                <text wrapMode="none">
                  <span fg={p.primary}>
                    <strong>Gemini Models</strong>
                  </span>
                </text>
                <text wrapMode="none">
                  <span fg={p.textMuted}>5h     </span>
                  <span
                    fg={
                      (state.quota.gemini?.fiveHour?.remainingPct ?? 100) <= 20
                        ? p.error
                        : (state.quota.gemini?.fiveHour?.remainingPct ?? 100) <= 45
                          ? p.warning
                          : p.success
                    }
                  >
                    {makeProgressBar(state.quota.gemini?.fiveHour?.remainingPct ?? 100, quotaBarW)}
                  </span>
                  <span fg={p.textBright}>
                    {` ${formatBucketSummary(state.quota.gemini?.fiveHour)}`}
                  </span>
                </text>
                <text wrapMode="none">
                  <span fg={p.textMuted}>Weekly </span>
                  <span fg={p.info}>
                    {makeProgressBar(state.quota.gemini?.weekly?.remainingPct ?? 100, quotaBarW)}
                  </span>
                  <span fg={p.textBright}>
                    {` ${formatBucketSummary(state.quota.gemini?.weekly)}`}
                  </span>
                </text>
              </box>

              {/* Claude & GPT Pool */}
              <box flexDirection="column" flexGrow={1} gap={0}>
                <text wrapMode="none">
                  <span fg={p.secondary}>
                    <strong>Claude & GPT Models</strong>
                  </span>
                </text>
                <text wrapMode="none">
                  <span fg={p.textMuted}>5h     </span>
                  <span
                    fg={
                      (state.quota.thirdParty?.fiveHour?.remainingPct ?? 100) <= 20
                        ? p.error
                        : (state.quota.thirdParty?.fiveHour?.remainingPct ?? 100) <= 45
                          ? p.warning
                          : p.success
                    }
                  >
                    {makeProgressBar(state.quota.thirdParty?.fiveHour?.remainingPct ?? 100, quotaBarW)}
                  </span>
                  <span fg={p.textBright}>
                    {` ${formatBucketSummary(state.quota.thirdParty?.fiveHour)}`}
                  </span>
                </text>
                <text wrapMode="none">
                  <span fg={p.textMuted}>Weekly </span>
                  <span fg={p.info}>
                    {makeProgressBar(state.quota.thirdParty?.weekly?.remainingPct ?? 100, quotaBarW)}
                  </span>
                  <span fg={p.textBright}>
                    {` ${formatBucketSummary(state.quota.thirdParty?.weekly)}`}
                  </span>
                </text>
              </box>
            </box>
              {(() => {
                recordQuotaSample(state.quota);
                const gBurn = computeQuotaBurnForecast("gemini");
                const cBurn = computeQuotaBurnForecast("third_party");
                if (!gBurn && !cBurn) return null;
                return (
                  <text wrapMode="none">
                    <span fg={p.textMuted}>
                      {`Burn ETA · Gemini: ${gBurn?.summary ?? "n/a"} · Claude/GPT: ${cBurn?.summary ?? "n/a"}`}
                    </span>
                  </text>
                );
              })()}
            </box>
          ) : (
            <text>
              <span fg={p.textMuted}>
                {state.quota?.error
                  ? `Quota poll error: ${state.quota.error} — press 'r' to retry.`
                  : "Polling agy usage --json… press 'r' to refresh dual-pool limits."}
              </span>
            </text>
          )}
        </box>

        {/* Cache Efficiency & Session Summary */}
        <box flexDirection={twoCol ? "row" : "column"} gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={theme.borderStyle}
            borderColor={p.border}
            padding={1}
            title=" Prompt Cache Hit Rate & Warmth Clock "
            titleColor={p.success}
          >
            <text wrapMode="none">
              <span fg={p.success}>{makeProgressBar(cumCachePct, 20)}</span>
              <span fg={p.textBright}>{` ${cumCachePct.toFixed(1)}%`}</span>
              <span fg={warmthColor}>{`  ${warmth.label}`}</span>
            </text>
            <text>
              <span fg={p.textMuted}>
                {`Last turn cached: ${fmtTokens(cachedTok)} · write: ${fmtTokens(tu?.cachedWriteTokens ?? 0)} · TTL: ${Math.round(state.cacheClock.warmTtlSeconds / 60 * 10) / 10}m`}
              </span>
            </text>
          </box>

          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={theme.borderStyle}
            borderColor={p.border}
            padding={1}
            title=" Session Summary "
            titleColor={p.secondary}
          >
            <text wrapMode="none">
              <span fg={p.textMuted}>Session: </span>
              <span fg={p.textBright}>
                {state.sessionId ? `${state.sessionId.slice(0, 18)}…` : "none"}
              </span>
              <span fg={p.textMuted}>{"  ·  Turns: "}</span>
              <span fg={p.primary}>{String(state.turnHistory.length)}</span>
            </text>
            <text>
              <span fg={p.textMuted}>
                {`Totals: in ${fmtTokens(cumulative.input)} · cached ${fmtTokens(cumulative.cached)} · out ${fmtTokens(cumulative.output)} · thk ${fmtTokens(cumulative.thought)}`}
              </span>
            </text>
          </box>
        </box>

        {/* Per-Turn History Bars */}
        <box
          flexDirection="column"
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.border}
          padding={1}
          title=" Per-Turn Token Breakdown "
          titleColor={p.accent}
        >
          {state.turnHistory.length === 0 ? (
            <text>
              <span fg={p.textMuted}>
                Send a message in Tab 1 (Chat) to record live turn-by-turn token telemetry from agy acp.
              </span>
            </text>
          ) : (
            state.turnHistory.slice(-12).map((snap) => {
              const tot = snap.usage.totalTokens || snap.usage.inputTokens;
              const relPct = Math.min(100, (tot / maxTurn) * 100);
              return (
                <text key={snap.turn} wrapMode="none">
                  <span fg={p.secondary}>{`T${String(snap.turn).padStart(2, "0")} `}</span>
                  <span fg={p.primary}>{makeProgressBar(relPct, 20)}</span>
                  <span fg={p.textBright}>{` ${fmtTokens(tot).padStart(6)} `}</span>
                  <span fg={p.textMuted}>
                    {`(in:${fmtTokens(snap.usage.inputTokens)} cache:${fmtTokens(snap.usage.cachedReadTokens)} out:${fmtTokens(snap.usage.outputTokens)} thk:${fmtTokens(snap.usage.thoughtTokens)})`}
                  </span>
                </text>
              );
            })
          )}
        </box>
      </box>
    </scrollbox>
  );
}
