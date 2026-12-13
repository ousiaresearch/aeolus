import {
  defaultTextareaKeyBindings,
  pathToFiletype,
  type KeyBinding,
  type ScrollBoxRenderable,
  type SyntaxStyle,
  type TextareaRenderable,
} from "@opentui/core";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { AcpToolCall } from "../acp/types.js";
import type { EikonAsset } from "../eikon/types.js";
import type { AppState, ChatDensity, ChatMessage, CockpitTab } from "../store/appStore.js";
import type { ClipboardImageAttachment, PasteChip } from "../store/composerUtils.js";
import { formatBucketSummary } from "../store/quota.js";
import {
  COCKPIT_SLASH_COMMANDS,
  getVisibleSlashWindow,
  type SlashCommandEntry,
  type SlashCommandSource,
} from "../store/slashCommands.js";
import type { AgyTheme } from "../themes/types.js";
import { Accordion } from "../ui/Accordion.js";
import { fmtClockTime, fmtDuration, tintHex, truncate } from "../utils/format.js";
import { EikonStage } from "./EikonStage.js";
import { GoalBar, LoopBar } from "./AutonomyBars.js";

export const LOCAL_SLASH_COMMANDS = COCKPIT_SLASH_COMMANDS;

const COMPOSER_TEXTAREA_KEYBINDINGS: KeyBinding[] = [
  ...defaultTextareaKeyBindings.filter(
    (b) =>
      !(b.name === "return" && !b.shift && !b.meta && !b.ctrl) &&
      !(b.name === "kpenter" && !b.shift && !b.meta && !b.ctrl),
  ),
  { name: "return", action: "submit" },
  { name: "kpenter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
  { name: "j", ctrl: true, action: "newline" },
];

const AMBIENT_TOOL_CHARMS = [
  "✦ resonating",
  "◈ crystallizing",
  "◇ distilling",
  "✧ synthesizing",
];

interface ChatViewProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  paneWidth: number;
  showInlineWelcomeEikon: boolean;
  occluded?: boolean;
  disableAnimation?: boolean;
  syntaxStyle: SyntaxStyle | null;
  draft: string;
  inputFocused: boolean;
  slashMenuOpen: boolean;
  slashMatches: SlashCommandEntry[];
  slashSelectedIdx: number;
  slashTotalCount: number;
  atMenuOpen?: boolean;
  atMatches?: string[];
  atSelectedIdx?: number;
  pasteChips?: PasteChip[];
  pasteChipsExpanded?: boolean;
  attachedImages?: ClipboardImageAttachment[];
  stashCount?: number;
  scrollRef?: RefObject<ScrollBoxRenderable | null>;
  onDraftChange: (val: string) => void;
  onSubmit: (val: string) => void;
  onPickSlash?: (entry: SlashCommandEntry) => void;
  onPickAtFile?: (filePath: string) => void;
  onSelectTab?: (tab: CockpitTab) => void;
  onOpenModelPicker?: () => void;
  onOpenSessionSwitcher?: () => void;
  onVerifyGoal?: () => void;
  onStopGoal?: () => void;
  onStopLoop?: () => void;
}

function sourceBadge(source: SlashCommandSource): string {
  if (source === "cockpit") return "[tui]";
  if (source === "agy") return "[agy]";
  return "[skl]";
}

function ToolCallRow({
  tc,
  isLast,
  theme,
  syntaxStyle,
  paneWidth,
  defaultDetailsExpanded = false,
}: {
  tc: AcpToolCall;
  isLast: boolean;
  theme: AgyTheme;
  syntaxStyle: SyntaxStyle | null;
  paneWidth: number;
  defaultDetailsExpanded?: boolean;
}) {
  const [localExpanded, setLocalExpanded] = useState<boolean | null>(null);
  const expanded =
    localExpanded !== null
      ? localExpanded
      : defaultDetailsExpanded || Boolean(tc.diffText) || tc.status === "failed";
  const p = theme.palette;
  const branchGlyph = isLast ? "└─" : "├─";
  const icon =
    tc.status === "completed"
      ? "●"
      : tc.status === "failed"
        ? "✖"
        : tc.status === "pending"
          ? "◌"
          : "▸";
  const statusColor =
    tc.status === "completed"
      ? p.success
      : tc.status === "failed"
        ? p.error
        : p.accent;

  const durationMs =
    tc.completedAt && tc.startedAt ? Math.max(0, tc.completedAt - tc.startedAt) : undefined;
  const runningElapsedMs =
    !tc.completedAt && tc.status === "in_progress" && tc.startedAt
      ? Math.max(0, Date.now() - tc.startedAt)
      : 0;
  const ambientCharm =
    runningElapsedMs >= 8000
      ? ` · ${AMBIENT_TOOL_CHARMS[Math.floor(runningElapsedMs / 3000) % AMBIENT_TOOL_CHARMS.length]} (${fmtDuration(runningElapsedMs)})`
      : "";
  const durationLabel = durationMs !== undefined ? ` (${fmtDuration(durationMs)})` : "";

  const inputSummary =
    tc.rawInput && typeof tc.rawInput === "object"
      ? truncate(JSON.stringify(tc.rawInput), Math.max(48, paneWidth - 16))
      : tc.rawInput
        ? truncate(String(tc.rawInput), Math.max(48, paneWidth - 16))
        : "";

  const locSummary =
    tc.locations && tc.locations.length > 0
      ? tc.locations
          .slice(0, 3)
          .map((l) => (l.line ? `${l.path}:${l.line}` : l.path))
          .join(", ")
      : "";

  const outputLines = tc.outputText ? tc.outputText.trim().split("\n") : [];
  const hasDetails = Boolean(inputSummary || tc.diffText || outputLines.length > 0 || locSummary);

  const diffFiletype = tc.diffPath ? pathToFiletype(tc.diffPath) : undefined;
  const diffAddedBg = tintHex(p.diffAdd, p.bgElement, theme.isLight ? 0.16 : 0.18);
  const diffRemovedBg = tintHex(p.diffDel, p.bgElement, theme.isLight ? 0.16 : 0.18);
  const diffView = paneWidth >= 132 ? "split" : "unified";

  return (
    <box flexDirection="column" width="100%" marginBottom={0}>
      <box
        flexDirection="row"
        justifyContent="space-between"
        width="100%"
        backgroundColor={tc.status === "failed" ? tintHex(p.error, p.bgElement, 0.15) : p.bgElement}
        paddingLeft={1}
        paddingRight={1}
        onMouseDown={() => {
          if (hasDetails) setLocalExpanded(!expanded);
        }}
      >
        <text wrapMode="none">
          <span fg={p.borderMuted}>{`${branchGlyph} `}</span>
          <span fg={statusColor}>
            <strong>{`${icon} ${tc.title}`}</strong>
          </span>
          {tc.kind ? <span fg={p.textMuted}>{` [${tc.kind}]`}</span> : null}
          {durationLabel ? <span fg={p.textMuted}>{durationLabel}</span> : null}
          {!durationLabel && ambientCharm ? (
            <span fg={p.accent}>{ambientCharm}</span>
          ) : !durationLabel ? (
            <span fg={p.textMuted}>{` · ${tc.status}`}</span>
          ) : null}
        </text>
        {hasDetails ? (
          <text wrapMode="none">
            <span fg={p.textMuted}>{expanded ? "▾" : "▸"}</span>
          </text>
        ) : null}
      </box>

      {expanded && hasDetails ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle="single"
          borderColor={tc.status === "failed" ? p.error : p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          marginLeft={2}
        >
          {locSummary ? (
            <text wrapMode="none">
              <span fg={p.info}>{`@ ${truncate(locSummary, Math.max(40, paneWidth - 14))}`}</span>
            </text>
          ) : null}
          {inputSummary ? (
            <text>
              <span fg={p.textMuted}>{inputSummary}</span>
            </text>
          ) : null}
          {tc.diffText && syntaxStyle ? (
            <box marginTop={0} maxHeight={18} width="100%">
              <diff
                diff={tc.diffText}
                syntaxStyle={syntaxStyle}
                filetype={diffFiletype}
                view={diffView}
                showLineNumbers
                addedBg={diffAddedBg}
                removedBg={diffRemovedBg}
                addedSignColor={p.diffAdd}
                removedSignColor={p.diffDel}
                lineNumberFg={p.textMuted}
              />
            </box>
          ) : outputLines.length > 0 ? (
            <text>
              <span fg={tc.status === "failed" ? p.error : p.text}>
                {outputLines.slice(0, 14).join("\n")}
                {outputLines.length > 14 ? `\n… (+${outputLines.length - 14} more lines)` : ""}
              </span>
            </text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}

function MessageRow({
  msg,
  index,
  isSubsequentUserTurn,
  theme,
  syntaxStyle,
  showThoughtCloud,
  paneWidth,
  density = "comfortable",
  showDetails = false,
}: {
  msg: ChatMessage;
  index: number;
  isSubsequentUserTurn: boolean;
  theme: AgyTheme;
  syntaxStyle: SyntaxStyle | null;
  showThoughtCloud: boolean;
  paneWidth: number;
  density?: ChatDensity;
  showDetails?: boolean;
}) {
  const [thoughtExpanded, setThoughtExpanded] = useState(false);
  const p = theme.palette;
  const seq = String(index + 1).padStart(2, "0");
  const clock = fmtClockTime(msg.timestamp);
  const rowGap = density === "compact" ? 0 : 1;

  if (msg.role === "system") {
    return (
      <box
        backgroundColor={p.bgPanel}
        border={["left"]}
        borderStyle="single"
        borderColor={p.info}
        paddingLeft={1}
        paddingRight={1}
        marginBottom={rowGap}
      >
        <text>
          <span fg={p.info}>{`· ${msg.content}`}</span>
        </text>
      </box>
    );
  }

  if (msg.role === "user") {
    const dividerWidth = Math.max(12, Math.min(44, paneWidth - 8));
    return (
      <box flexDirection="column" marginBottom={rowGap}>
        {isSubsequentUserTurn ? (
          <box height={1} marginBottom={0}>
            <text wrapMode="none">
              <span fg={p.borderMuted}>{"─".repeat(dividerWidth)}</span>
            </text>
          </box>
        ) : null}
        <box
          flexDirection="column"
          backgroundColor={p.bgElement}
          border={["left"]}
          borderStyle="heavy"
          borderColor={p.secondary}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" justifyContent="space-between" width="100%">
            <text wrapMode="none">
              <span fg={p.textMuted}>{`${seq} `}</span>
              <span fg={p.secondary}>
                <strong>USER</strong>
              </span>
            </text>
            {clock ? (
              <text wrapMode="none">
                <span fg={p.textMuted}>{clock}</span>
              </text>
            ) : null}
          </box>
          <text>
            <span fg={p.textBright}>{msg.content}</span>
          </text>
        </box>
      </box>
    );
  }

  const isReasoningLive = Boolean(msg.streaming && msg.thought && !msg.content);
  const showFullThought = isReasoningLive || thoughtExpanded;
  const approxThoughtTokens = msg.thought ? Math.max(1, Math.round(msg.thought.length / 4)) : 0;

  return (
    <box
      flexDirection="column"
      backgroundColor={p.bgPanel}
      border={["left"]}
      borderStyle={theme.borderStyle}
      borderColor={msg.streaming ? p.borderActive : p.primary}
      paddingLeft={1}
      paddingRight={1}
      marginBottom={1}
      gap={0}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text wrapMode="none">
          <span fg={p.textMuted}>{`${seq} `}</span>
          <span fg={p.primary}>
            <strong>{msg.modelBadge || theme.responseLabel}</strong>
          </span>
          {msg.streaming ? <span fg={p.accent}> · streaming</span> : null}
        </text>
        {clock ? (
          <text wrapMode="none">
            <span fg={p.textMuted}>{clock}</span>
          </text>
        ) : null}
      </box>

      {/* Auto-collapsing Thought Block (expanded live while reasoning, full click-to-expand settled) */}
      {showThoughtCloud && msg.thought ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle="single"
          borderColor={p.accent}
          paddingLeft={1}
          paddingRight={1}
          marginBottom={1}
          onMouseDown={() => setThoughtExpanded((v) => !v)}
        >
          <text wrapMode="none">
            <span fg={p.accent}>
              <em>
                {showFullThought
                  ? `▾ ☁ reasoning (~${approxThoughtTokens} tok)`
                  : `▸ ☁ reasoning (~${approxThoughtTokens} tok · click to expand)`}
              </em>
            </span>
          </text>
          {showFullThought ? (
            <text>
              <span fg={p.textMuted}>
                <em>
                  {msg.thought.trim()}
                  {isReasoningLive ? " ▍" : ""}
                </em>
              </span>
            </text>
          ) : null}
        </box>
      ) : null}

      {/* Tree-Rail Tool Calls */}
      {msg.toolCalls && msg.toolCalls.length > 0 ? (
        <box flexDirection="column" gap={0} marginBottom={msg.content ? rowGap : 0}>
          {msg.toolCalls.map((tc, idx) => (
            <ToolCallRow
              key={tc.toolCallId}
              tc={tc}
              isLast={idx === (msg.toolCalls?.length ?? 1) - 1}
              theme={theme}
              syntaxStyle={syntaxStyle}
              paneWidth={paneWidth}
              defaultDetailsExpanded={showDetails}
            />
          ))}
        </box>
      ) : null}

      {msg.content ? (
        syntaxStyle ? (
          <markdown
            content={msg.content}
            syntaxStyle={syntaxStyle}
            streaming={Boolean(msg.streaming)}
            conceal
            tableOptions={{
              style: "grid",
              borderStyle: theme.borderStyle,
              borderColor: p.borderMuted,
              cellPaddingX: 1,
            }}
          />
        ) : (
          <text>
            <span fg={p.text}>{msg.content}</span>
          </text>
        )
      ) : msg.streaming ? (
        <text>
          <span fg={p.textMuted}>
            <em>Streaming...</em>
          </span>
        </text>
      ) : null}
    </box>
  );
}

export function ChatView({
  state,
  theme,
  eikonAsset,
  paneWidth,
  showInlineWelcomeEikon,
  occluded = false,
  disableAnimation = false,
  syntaxStyle,
  draft,
  inputFocused,
  slashMenuOpen,
  slashMatches,
  slashSelectedIdx,
  slashTotalCount,
  atMenuOpen = false,
  atMatches = [],
  atSelectedIdx = 0,
  pasteChips = [],
  pasteChipsExpanded = false,
  attachedImages = [],
  stashCount = 0,
  scrollRef,
  onDraftChange,
  onSubmit,
  onPickSlash,
  onPickAtFile,
  onSelectTab,
  onOpenModelPicker,
  onOpenSessionSwitcher,
  onVerifyGoal,
  onStopGoal,
  onStopLoop,
}: ChatViewProps) {
  const textareaRef = useRef<TextareaRenderable | null>(null);
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (ta && ta.plainText !== draft) {
      ta.setText(draft);
      ta.gotoBufferEnd();
    }
  }, [draft]);
  const [capsExpanded, setCapsExpanded] = useState(false);
  const p = theme.palette;
  const slashWindow = slashMenuOpen ? getVisibleSlashWindow(slashMatches, slashSelectedIdx, 8) : null;
  const slashMenuHeight =
    slashMenuOpen && slashWindow
      ? 2 +
        (slashMatches.length === 0
          ? 1
          : slashWindow.items.length +
            (slashWindow.hasAbove ? 1 : 0) +
            (slashWindow.hasBelow ? 1 : 0))
      : 0;

  const firstUserIdx = state.messages.findIndex((m) => m.role === "user");
  const lastUserMsg = [...state.messages].reverse().find((m) => m.role === "user");
  const descBudget = Math.max(18, paneWidth - 42);
  const queryLower = draft.trim().toLowerCase();

  return (
    <box flexDirection="column" flexGrow={1} height="100%" gap={0}>
      {state.goalContract ? (
        <GoalBar
          goal={state.goalContract}
          theme={theme}
          width={paneWidth}
          onVerify={onVerifyGoal}
          onStop={onStopGoal}
        />
      ) : null}
      {state.loopState ? (
        <LoopBar
          loop={state.loopState}
          theme={theme}
          width={paneWidth}
          onStop={onStopLoop}
        />
      ) : null}
      {/* Main Conversation Stream */}
      <scrollbox
        ref={scrollRef}
        flexGrow={1}
        flexShrink={1}
        minHeight={3}
        stickyScroll
        stickyStart="bottom"
        backgroundColor={p.bg}
        paddingLeft={2}
        paddingRight={2}
        verticalScrollbarOptions={{
          trackOptions: {
            foregroundColor: p.primary,
            backgroundColor: p.bgElement,
          },
        }}
      >
        {state.messages.length === 0 ? (
          <box
            flexDirection="column"
            alignItems="center"
            justifyContent="center"
            paddingTop={1}
            paddingBottom={1}
            gap={1}
          >
            {showInlineWelcomeEikon ? (
              <EikonStage
                asset={eikonAsset}
                theme={theme}
                activity={state.activity}
                animate={!disableAnimation}
                occluded={occluded}
                maxWidth={48}
                maxHeight={20}
                showCaption
                borderColor={p.borderActive}
                title={` ${theme.elementBadge} · ${theme.name} `}
                onPress={() => {
                  if (onSelectTab) onSelectTab("eikons");
                }}
              />
            ) : null}

            <box flexDirection="column" alignItems="center" gap={0}>
              <text>
                <span fg={p.primary}>
                  <strong>{`ANTIGRAVITY  //  ${theme.name.toUpperCase()}`}</strong>
                </span>
              </text>
              <text>
                <span fg={p.textMuted}>
                  {`${state.agentInfo} · Risomorphism-1911 (${state.eikonPreset}) · ${state.autoThemeByModel ? "auto-morph ON" : "theme pinned"}`}
                </span>
              </text>
              {state.activity === "connecting" ? (
                <text>
                  <span fg={p.info}>
                    <em>◌ Handshaking with agy acp…</em>
                  </span>
                </text>
              ) : null}
            </box>

            {/* Hermes-inspired compact capability & quick-action panel */}
            <box
              flexDirection="column"
              width={Math.min(76, Math.max(46, paneWidth - 6))}
              backgroundColor={p.bgPanel}
              border
              borderStyle={theme.borderStyle}
              borderColor={p.border}
              paddingLeft={2}
              paddingRight={2}
              paddingTop={0}
              paddingBottom={0}
              gap={0}
            >
              <box flexDirection="row" justifyContent="space-between" width="100%">
                <text wrapMode="none">
                  <span fg={p.accent}>/model</span>
                  <span fg={p.textMuted}> · </span>
                  <span fg={p.accent}>/pivot</span>
                  <span fg={p.textMuted}> · </span>
                  <span fg={p.accent}>/pin</span>
                  <span fg={p.textMuted}> · </span>
                  <span fg={p.accent}>/eikon</span>
                </text>
                <box
                  flexDirection="row"
                  gap={1}
                  onMouseDown={() => {
                    if (onOpenModelPicker) onOpenModelPicker();
                  }}
                >
                  <text wrapMode="none">
                    <span fg={p.primary}>[Ctrl+O Models]</span>
                  </text>
                </box>
              </box>

              <box flexDirection="row" justifyContent="space-between" width="100%">
                <text wrapMode="none">
                  <span fg={p.accent}>Alt+1..6</span>
                  <span fg={p.textMuted}> tabs · </span>
                  <span fg={p.accent}>Ctrl+X</span>
                  <span fg={p.textMuted}> sessions · </span>
                  <span fg={p.accent}>Ctrl+K</span>
                  <span fg={p.textMuted}> palette</span>
                </text>
                <box
                  onMouseDown={() => {
                    if (onOpenSessionSwitcher) onOpenSessionSwitcher();
                  }}
                >
                  <text wrapMode="none">
                    <span fg={p.secondary}>[Ctrl+X Sessions]</span>
                  </text>
                </box>
              </box>

              <Accordion
                theme={theme}
                title="Local Harness Surface"
                meta={`${state.customizations.skills.length} skills · ${state.customizations.agents.length} agents · ${state.customizations.mcpServers.length} MCP`}
                expanded={capsExpanded}
                onToggle={() => setCapsExpanded((v) => !v)}
              >
                <text>
                  <span fg={p.textMuted}>
                    {`Context Pin: soft ${Math.round(state.tokenGuard.softContextPinTokens / 1000)}k / hard ${Math.round(state.tokenGuard.hardContextPinTokens / 1000)}k · Read cap: ${state.tokenGuard.maxUnboundedReadLines} lines`}
                  </span>
                </text>
                {state.quota && state.quota.groups.length > 0 ? (
                  <text>
                    <span fg={p.info}>
                      {`Gemini 5h: ${formatBucketSummary(state.quota.gemini?.fiveHour)} · Claude/GPT 5h: ${formatBucketSummary(state.quota.thirdParty?.fiveHour)}`}
                    </span>
                  </text>
                ) : null}
              </Accordion>
            </box>
          </box>
        ) : (
          <box flexDirection="column" paddingTop={1} paddingBottom={1}>
            {state.messages.map((msg, i) => (
              <MessageRow
                key={msg.id}
                msg={msg}
                index={i}
                isSubsequentUserTurn={msg.role === "user" && firstUserIdx >= 0 && i > firstUserIdx}
                theme={theme}
                syntaxStyle={syntaxStyle}
                showThoughtCloud={state.showThoughtCloud && !state.focusMode}
                paneWidth={paneWidth}
                density={state.density}
                showDetails={state.showDetails}
              />
            ))}
          </box>
        )}
      </scrollbox>

      {/* Interactive Slash-Command Autocomplete Menu */}
      {slashMenuOpen && slashWindow ? (
        <box
          flexDirection="column"
          height={slashMenuHeight}
          flexShrink={0}
          backgroundColor={p.bgElevated}
          border={["top", "left"]}
          borderStyle="single"
          borderColor={p.primary}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" justifyContent="space-between" width="100%" height={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={p.primary}>
                <strong>SLASH COMMANDS</strong>
              </span>
              <span fg={p.textMuted}>
                {draft === "/"
                  ? ` · ${slashMatches.length} available`
                  : ` · ${slashMatches.length}/${slashTotalCount} matching "${draft}"`}
              </span>
            </text>
            {paneWidth >= 78 ? (
              <text wrapMode="none">
                <span fg={p.textMuted}>↑↓ select · Tab fill · Enter run · Esc hide</span>
              </text>
            ) : null}
          </box>

          {slashMatches.length === 0 ? (
            <box flexDirection="row" width="100%" height={1} flexShrink={0}>
              <text wrapMode="none">
                <span fg={p.warning}>{`  No commands match "${draft}"`}</span>
                <span fg={p.textMuted}>{` — edit filter or press Esc to dismiss`}</span>
              </text>
            </box>
          ) : null}

          {slashMatches.length > 0 && slashWindow.hasAbove ? (
            <box flexDirection="row" width="100%" height={1} flexShrink={0}>
              <text wrapMode="none">
                <span fg={p.textMuted}>{`  ▲ ${slashWindow.aboveCount} more above`}</span>
              </text>
            </box>
          ) : null}

          {slashMatches.length > 0
            ? slashWindow.items.map((m, idx) => {
                const absIdx = slashWindow.start + idx;
                const isSelected = absIdx === slashSelectedIdx;
                const badgeColor =
                  m.source === "cockpit"
                    ? p.primary
                    : m.source === "agy"
                      ? p.accent
                      : p.secondary;
                const paddedCmd = m.cmd.padEnd(14);
                const matchIdx =
                  queryLower.length > 1 ? paddedCmd.toLowerCase().indexOf(queryLower) : -1;

                return (
                  <box
                    key={m.cmd}
                    flexDirection="row"
                    width="100%"
                    height={1}
                    flexShrink={0}
                    backgroundColor={isSelected ? p.bgElement : p.bgElevated}
                    onMouseDown={() => {
                      if (onPickSlash) onPickSlash(m);
                    }}
                  >
                    <text wrapMode="none">
                      <span fg={isSelected ? p.primary : p.textMuted}>
                        {isSelected ? "▸ " : "  "}
                      </span>
                      {matchIdx >= 0 ? (
                        <span fg={isSelected ? p.textBright : p.primary}>
                          {paddedCmd.slice(0, matchIdx)}
                          <span fg={p.accent}>
                            <strong>{paddedCmd.slice(matchIdx, matchIdx + queryLower.length)}</strong>
                          </span>
                          {paddedCmd.slice(matchIdx + queryLower.length)}
                        </span>
                      ) : (
                        <span fg={isSelected ? p.textBright : p.primary}>
                          <strong>{paddedCmd}</strong>
                        </span>
                      )}
                      <span fg={isSelected ? p.accent : p.textMuted}>
                        {(m.usage ?? "").padEnd(12)}
                      </span>
                      <span fg={badgeColor}>{`${sourceBadge(m.source)} `}</span>
                      <span fg={isSelected ? p.textBright : p.textMuted}>
                        {truncate(m.desc, descBudget)}
                      </span>
                    </text>
                  </box>
                );
              })
            : null}

          {slashMatches.length > 0 && slashWindow.hasBelow ? (
            <box flexDirection="row" width="100%" height={1} flexShrink={0}>
              <text wrapMode="none">
                <span fg={p.textMuted}>{`  ▼ ${slashWindow.belowCount} more below`}</span>
              </text>
            </box>
          ) : null}
        </box>
      ) : null}

      {/* @file Fuzzy Autocomplete Menu */}
      {!slashMenuOpen && atMenuOpen && atMatches.length > 0 ? (
        <box
          flexDirection="column"
          height={Math.min(6, atMatches.length) + 2}
          flexShrink={0}
          backgroundColor={p.bgElevated}
          border={["top", "left"]}
          borderStyle="single"
          borderColor={p.accent}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" justifyContent="space-between" width="100%" height={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={p.accent}>
                <strong>@FILE AUTOCOMPLETE</strong>
              </span>
              <span fg={p.textMuted}>{` · ${atMatches.length} matches`}</span>
            </text>
            <text wrapMode="none">
              <span fg={p.textMuted}>↑↓ select · Tab/Enter insert · Esc hide</span>
            </text>
          </box>
          {atMatches.slice(0, 6).map((file, idx) => {
            const selected = idx === atSelectedIdx;
            return (
              <box
                key={file}
                flexDirection="row"
                width="100%"
                height={1}
                flexShrink={0}
                backgroundColor={selected ? p.bgElement : p.bgElevated}
                onMouseDown={() => onPickAtFile?.(file)}
              >
                <text wrapMode="none">
                  <span fg={selected ? p.accent : p.textMuted}>{selected ? "▸ " : "  "}</span>
                  <span fg={selected ? p.textBright : p.text}>{file}</span>
                </text>
              </box>
            );
          })}
        </box>
      ) : null}

      {/* Live Queued Prompts Strip (while busy) */}
      {state.queuedPrompts.length > 0 ? (
        <box
          flexDirection="row"
          justifyContent="space-between"
          height={1}
          flexShrink={0}
          width="100%"
          backgroundColor={p.bgElement}
          paddingLeft={2}
          paddingRight={2}
        >
          <text wrapMode="none">
            <span fg={p.warning}>
              <strong>{`⏳ QUEUED (${state.queuedPrompts.length}) `}</strong>
            </span>
            <span fg={p.text}>
              {truncate(state.queuedPrompts[0].replace(/\s+/g, " "), Math.max(24, paneWidth - 36))}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={p.textMuted}>/steer to interrupt</span>
          </text>
        </box>
      ) : null}

      {/* Paste Chips & Attached Images Strip */}
      {pasteChips.length > 0 || attachedImages.length > 0 ? (
        <box
          flexDirection="column"
          height={
            (pasteChipsExpanded ? Math.min(4, pasteChips.length) + 1 : 1)
          }
          flexShrink={0}
          width="100%"
          backgroundColor={p.bgElement}
          paddingLeft={2}
          paddingRight={2}
        >
          <box flexDirection="row" justifyContent="space-between" height={1} flexShrink={0}>
            <text wrapMode="none">
              {pasteChips.length > 0 ? (
                <span fg={p.accent}>
                  {`📎 ${pasteChips.map((c) => c.token).join(" ")}`}
                </span>
              ) : null}
              {attachedImages.length > 0 ? (
                <span fg={p.secondary}>
                  {`${pasteChips.length > 0 ? "  " : ""}🖼 ${attachedImages.map((img) => img.label).join(", ")}`}
                </span>
              ) : null}
            </text>
            <text wrapMode="none">
              <span fg={p.textMuted}>Ctrl+P toggle chips</span>
            </text>
          </box>
          {pasteChipsExpanded
            ? pasteChips.slice(0, 4).map((chip) => (
                <text key={chip.id} wrapMode="none">
                  <span fg={p.textMuted}>{`  #${chip.id}: ${chip.preview}`}</span>
                </text>
              ))
            : null}
        </box>
      ) : null}

      {/* Hermes-inspired 1-row Sticky Prompt / Composer Hint Row (explicit height=1 for Yoga safety) */}
      {!slashMenuOpen && !atMenuOpen ? (
        <box
          flexDirection="row"
          justifyContent="space-between"
          height={1}
          flexShrink={0}
          width="100%"
          backgroundColor={p.bg}
          paddingLeft={2}
          paddingRight={2}
        >
          <text wrapMode="none">
            {lastUserMsg ? (
              <span fg={p.textMuted}>
                {`↳ ${truncate(lastUserMsg.content.replace(/\s+/g, " "), Math.max(24, paneWidth - 44))}`}
              </span>
            ) : (
              <span fg={p.textMuted}>
                / cmds · @file · !sh · Shift+Enter newline · Ctrl+S stash · Ctrl+G editor
              </span>
            )}
          </text>
          {paneWidth >= 72 ? (
            <text wrapMode="none">
              <span fg={p.borderMuted}>
                {state.wakeActive ? "☕ wake · " : ""}
                {state.focusMode ? "focus · " : ""}
                {state.density === "compact" ? "compact · " : ""}
                {stashCount > 0 ? `stash(${stashCount}) · ` : ""}
                {state.approvalGuardianMode !== "off" ? `guard:${state.approvalGuardianMode} · ` : ""}
                {state.effort ? `effort:${state.effort}` : ""}
                {state.stderrLogs.length > 0 ? ` · Alt+L(${state.stderrLogs.length})` : ""}
              </span>
            </text>
          ) : null}
        </box>
      ) : null}

      {/* Editorial Hairline Multiline Power Composer (1→6 lines auto-grow) */}
      {(() => {
        const lineCount = Math.max(1, Math.min(6, draft.split("\n").length));
        return (
          <box
            flexDirection="row"
            alignItems="flex-start"
            height={lineCount + 2}
            flexShrink={0}
            backgroundColor={p.bgPanel}
            border={["top", "bottom"]}
            borderStyle="single"
            borderColor={inputFocused ? p.borderActive : p.borderMuted}
            paddingLeft={2}
            paddingRight={2}
            gap={1}
          >
            <text wrapMode="none">
              <span fg={p.primary}>
                <strong>{`${theme.elementBadge} ${theme.promptSymbol}`}</strong>
              </span>
            </text>
            <textarea
              ref={textareaRef}
              flexGrow={1}
              height={lineCount}
              initialValue={draft}
              focused={inputFocused}
              keyBindings={COMPOSER_TEXTAREA_KEYBINDINGS}
              placeholder={
                state.activity === "idle"
                  ? "Prompt Antigravity, / cmd, @file, !sh (Shift+Enter newline)..."
                  : `${state.statusNote} (Enter queues · /steer interrupts · Esc cancels)`
              }
              backgroundColor={p.bgPanel}
              focusedBackgroundColor={p.bgPanel}
              textColor={p.textBright}
              focusedTextColor={p.textBright}
              placeholderColor={p.textMuted}
              onKeyDown={(key) => {
                if (
                  (slashMenuOpen || atMenuOpen) &&
                  (key.name === "tab" ||
                    key.name === "up" ||
                    key.name === "down" ||
                    key.name === "escape")
                ) {
                  key.preventDefault();
                }
              }}
              onContentChange={() => {
                const next = textareaRef.current?.plainText ?? "";
                if (next !== draft) {
                  onDraftChange(next);
                }
              }}
              onSubmit={() => {
                const current = textareaRef.current?.plainText ?? draft;
                onSubmit(current);
              }}
            />
          </box>
        );
      })()}
    </box>
  );
}
