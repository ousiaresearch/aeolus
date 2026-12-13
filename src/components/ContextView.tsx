import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, makeProgressBar } from "../utils/format.js";

interface ContextViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
}

export function ContextView({ state, theme, width }: ContextViewProps) {
  const p = theme.palette;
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
  const cacheRate = inputTok > 0 ? Math.min(100, (cachedTok / inputTok) * 100) : 0;

  const barWidth = Math.max(24, Math.min(68, width - 46));
  const seg = (n: number) => Math.max(n > 0 ? 1 : 0, Math.round((n / size) * barWidth));
  const sCached = seg(cachedTok);
  const sInput = seg(uncachedInput);
  const sThought = seg(thoughtTok);
  const sOutput = seg(outputTok);
  const sUsedTotal = sCached + sInput + sThought + sOutput;
  const sFree = Math.max(0, barWidth - sUsedTotal);

  const maxTurn = Math.max(
    1,
    ...state.turnHistory.map((t) => t.usage.totalTokens || t.usage.inputTokens),
  );

  return (
    <scrollbox
      flexGrow={1}
      height="100%"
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
        {/* Master Stacked Context Window Bar */}
        <box
          flexDirection="column"
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.borderActive}
          padding={1}
          gap={1}
          title={` Window Utilization: ${usedPct.toFixed(1)}% (${fmtTokens(used)} / ${fmtTokens(size)}) `}
          titleColor={p.primary}
        >
          <text>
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
        </box>

        {/* Cache Efficiency & Session Telemetry */}
        <box flexDirection="row" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle="single"
            borderColor={p.border}
            padding={1}
            title=" Prompt Cache Hit Rate "
            titleColor={p.success}
          >
            <text>
              <span fg={p.success}>{makeProgressBar(cacheRate, 24)}</span>
              <span fg={p.textBright}>{` ${cacheRate.toFixed(1)}%`}</span>
            </text>
            <text>
              <span fg={p.textMuted}>
                {`Cached read: ${fmtTokens(cachedTok)} · Cache write: ${fmtTokens(tu?.cachedWriteTokens ?? 0)}`}
              </span>
            </text>
          </box>

          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle="single"
            borderColor={p.border}
            padding={1}
            title=" Session Summary "
            titleColor={p.secondary}
          >
            <text>
              <span fg={p.textMuted}>Session ID: </span>
              <span fg={p.textBright}>{state.sessionId ? state.sessionId.slice(0, 18) + "…" : "none"}</span>
            </text>
            <text>
              <span fg={p.textMuted}>Turns recorded: </span>
              <span fg={p.primary}>{String(state.turnHistory.length)}</span>
              <span fg={p.textMuted}>{"  ·  Messages: "}</span>
              <span fg={p.accent}>{String(state.messages.length)}</span>
            </text>
          </box>
        </box>

        {/* Per-Turn History Bars */}
        <box
          flexDirection="column"
          backgroundColor={p.bgPanel}
          border
          borderStyle="single"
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
                <text key={snap.turn}>
                  <span fg={p.secondary}>{`T${String(snap.turn).padStart(2, "0")} `}</span>
                  <span fg={p.primary}>{makeProgressBar(relPct, 24)}</span>
                  <span fg={p.textBright}>{` ${fmtTokens(tot).padStart(6)} `}</span>
                  <span fg={p.textMuted}>
                    {`(in:${fmtTokens(snap.usage.inputTokens)} out:${fmtTokens(snap.usage.outputTokens)} thk:${fmtTokens(snap.usage.thoughtTokens)})`}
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
