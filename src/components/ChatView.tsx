import type { SyntaxStyle } from "@opentui/core";
import type { AcpToolCall } from "../acp/types.js";
import type { EikonAsset } from "../eikon/types.js";
import type { AppState, ChatMessage } from "../store/appStore.js";
import {
  COCKPIT_SLASH_COMMANDS,
  getVisibleSlashWindow,
  type SlashCommandEntry,
  type SlashCommandSource,
} from "../store/slashCommands.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";
import { EikonStage } from "./EikonStage.js";

export const LOCAL_SLASH_COMMANDS = COCKPIT_SLASH_COMMANDS;

interface ChatViewProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  tick: number;
  showInlineWelcomeEikon: boolean;
  syntaxStyle: SyntaxStyle | null;
  draft: string;
  inputFocused: boolean;
  slashMenuOpen: boolean;
  slashMatches: SlashCommandEntry[];
  slashSelectedIdx: number;
  slashTotalCount: number;
  onDraftChange: (val: string) => void;
  onSubmit: (val: string) => void;
}

function sourceBadge(source: SlashCommandSource): string {
  if (source === "cockpit") return "[tui]";
  if (source === "agy") return "[agy]";
  return "[skl]";
}

function ToolCallCard({
  tc,
  theme,
  syntaxStyle,
}: {
  tc: AcpToolCall;
  theme: AgyTheme;
  syntaxStyle: SyntaxStyle | null;
}) {
  const p = theme.palette;
  const icon =
    tc.status === "completed"
      ? "✔"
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

  const inputSummary =
    tc.rawInput && typeof tc.rawInput === "object"
      ? truncate(JSON.stringify(tc.rawInput), 96)
      : tc.rawInput
        ? truncate(String(tc.rawInput), 96)
        : "";

  const outputPreview = tc.outputText
    ? tc.outputText.trim().split("\n").slice(0, 6).join("\n")
    : "";

  return (
    <box
      flexDirection="column"
      backgroundColor={p.bgElement}
      border={["left"]}
      borderStyle="single"
      borderColor={tc.status === "failed" ? p.error : statusColor}
      paddingLeft={1}
      paddingRight={1}
      marginTop={0}
      marginBottom={0}
    >
      <text>
        <span fg={statusColor}>
          <strong>{`${icon} ${tc.title}`}</strong>
        </span>
        {tc.kind ? <span fg={p.textMuted}>{` [${tc.kind}]`}</span> : null}
        <span fg={p.textMuted}>{` · ${tc.status}`}</span>
      </text>
      {inputSummary ? (
        <text>
          <span fg={p.textMuted}>{`  ${inputSummary}`}</span>
        </text>
      ) : null}
      {tc.diffText && syntaxStyle ? (
        <box marginTop={0} maxHeight={12}>
          <diff diff={tc.diffText} syntaxStyle={syntaxStyle} />
        </box>
      ) : outputPreview ? (
        <text>
          <span fg={p.text}>{truncate(outputPreview, 240)}</span>
        </text>
      ) : null}
    </box>
  );
}

function MessageRow({
  msg,
  index,
  theme,
  syntaxStyle,
  showThoughtCloud,
}: {
  msg: ChatMessage;
  index: number;
  theme: AgyTheme;
  syntaxStyle: SyntaxStyle | null;
  showThoughtCloud: boolean;
}) {
  const p = theme.palette;
  const seq = String(index + 1).padStart(2, "0");

  if (msg.role === "system") {
    return (
      <box
        backgroundColor={p.bgPanel}
        border={["left"]}
        borderStyle="single"
        borderColor={p.info}
        paddingLeft={1}
        paddingRight={1}
        marginBottom={1}
      >
        <text>
          <span fg={p.info}>{`· ${msg.content}`}</span>
        </text>
      </box>
    );
  }

  if (msg.role === "user") {
    return (
      <box
        flexDirection="column"
        backgroundColor={p.bgElement}
        border={["left"]}
        borderStyle="heavy"
        borderColor={p.secondary}
        paddingLeft={1}
        paddingRight={1}
        marginBottom={1}
      >
        <text>
          <span fg={p.textMuted}>{`${seq} `}</span>
          <span fg={p.secondary}>
            <strong>USER</strong>
          </span>
        </text>
        <text>
          <span fg={p.textBright}>{msg.content}</span>
        </text>
      </box>
    );
  }

  return (
    <box
      flexDirection="column"
      backgroundColor={p.bgPanel}
      border={["left"]}
      borderStyle="single"
      borderColor={msg.streaming ? p.borderActive : p.primary}
      paddingLeft={1}
      paddingRight={1}
      marginBottom={1}
      gap={0}
    >
      <text>
        <span fg={p.textMuted}>{`${seq} `}</span>
        <span fg={p.primary}>
          <strong>{msg.modelBadge || theme.responseLabel}</strong>
        </span>
        {msg.streaming ? <span fg={p.accent}> · streaming</span> : null}
      </text>

      {showThoughtCloud && msg.thought ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle="single"
          borderColor={p.accent}
          paddingLeft={1}
          marginBottom={1}
        >
          <text>
            <span fg={p.accent}>
              <em>☁ reasoning</em>
            </span>
          </text>
          <text>
            <span fg={p.textMuted}>
              <em>{truncate(msg.thought.trim(), 520)}</em>
            </span>
          </text>
        </box>
      ) : null}

      {msg.toolCalls && msg.toolCalls.length > 0 ? (
        <box flexDirection="column" gap={0} marginBottom={msg.content ? 1 : 0}>
          {msg.toolCalls.map((tc) => (
            <ToolCallCard key={tc.toolCallId} tc={tc} theme={theme} syntaxStyle={syntaxStyle} />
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
  tick,
  showInlineWelcomeEikon,
  syntaxStyle,
  draft,
  inputFocused,
  slashMenuOpen,
  slashMatches,
  slashSelectedIdx,
  slashTotalCount,
  onDraftChange,
  onSubmit,
}: ChatViewProps) {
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

  return (
    <box flexDirection="column" flexGrow={1} height="100%" gap={0}>
      {/* Main Conversation Stream */}
      <scrollbox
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
                tick={tick}
                maxWidth={48}
                maxHeight={20}
                showCaption
                borderColor={p.borderActive}
                title={` ${theme.elementBadge} · ${theme.name} `}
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
            </box>

            <box
              flexDirection="column"
              backgroundColor={p.bgPanel}
              border={["left"]}
              borderStyle="single"
              borderColor={p.primary}
              paddingLeft={2}
              paddingRight={2}
            >
              <text>
                <span fg={p.accent}>/model</span>
                <span fg={p.textMuted}> auto-morphs element · </span>
                <span fg={p.accent}>/preset</span>
                <span fg={p.textMuted}> braille↔d30 · </span>
                <span fg={p.accent}>/eikon</span>
                <span fg={p.textMuted}> Eikon Studio</span>
              </text>
              <text>
                <span fg={p.accent}>Alt+1..6</span>
                <span fg={p.textMuted}> tabs  ·  </span>
                <span fg={p.accent}>Ctrl+T</span>
                <span fg={p.textMuted}> thought cloud  ·  </span>
                <span fg={p.accent}>Ctrl+B</span>
                <span fg={p.textMuted}> stage rail  ·  </span>
                <span fg={p.accent}>Ctrl+K</span>
                <span fg={p.textMuted}> palette</span>
              </text>
            </box>
          </box>
        ) : (
          <box flexDirection="column" paddingTop={1} paddingBottom={1}>
            {state.messages.map((msg, i) => (
              <MessageRow
                key={msg.id}
                msg={msg}
                index={i}
                theme={theme}
                syntaxStyle={syntaxStyle}
                showThoughtCloud={state.showThoughtCloud}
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
            <text wrapMode="none">
              <span fg={p.textMuted}>↑↓ select · Tab fill · Enter run · Esc hide</span>
            </text>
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
                return (
                  <box
                    key={m.cmd}
                    flexDirection="row"
                    width="100%"
                    height={1}
                    flexShrink={0}
                    backgroundColor={isSelected ? p.bgElement : p.bgElevated}
                  >
                    <text wrapMode="none">
                      <span fg={isSelected ? p.primary : p.textMuted}>
                        {isSelected ? "▸ " : "  "}
                      </span>
                      <span fg={isSelected ? p.textBright : p.primary}>
                        <strong>{m.cmd.padEnd(14)}</strong>
                      </span>
                      <span fg={isSelected ? p.accent : p.textMuted}>
                        {(m.usage ?? "").padEnd(12)}
                      </span>
                      <span fg={badgeColor}>{`${sourceBadge(m.source)} `}</span>
                      <span fg={isSelected ? p.textBright : p.textMuted}>
                        {truncate(m.desc, 64)}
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

      {/* Editorial Hairline Composer */}
      <box
        flexDirection="row"
        alignItems="center"
        height={3}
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
        <input
          flexGrow={1}
          value={draft}
          focused={inputFocused}
          placeholder={
            state.activity === "idle"
              ? "Prompt Antigravity, or type / for all commands..."
              : `${state.statusNote} (Esc to cancel)`
          }
          backgroundColor={p.bgPanel}
          textColor={p.textBright}
          placeholderColor={p.textMuted}
          onInput={onDraftChange}
          onSubmit={onSubmit}
        />
      </box>
    </box>
  );
}
