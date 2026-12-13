import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AppState } from "../store/appStore.js";
import type { DiscoveredItem } from "../store/discovery.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, truncate } from "../utils/format.js";

type Section = "all" | "skills" | "agents" | "rules" | "hooks" | "mcp";

interface TaggedItem extends DiscoveredItem {
  category: Exclude<Section, "all">;
}

interface CustomizationsViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  focused: boolean;
  onRescan: () => void;
  onInvokeSkill?: (skillName: string) => void;
  onToggleMcp?: (serverName: string, currentlyDisabled: boolean) => void;
}

const CATEGORY_LABEL: Record<Exclude<Section, "all">, string> = {
  skills: "skill",
  agents: "agent",
  rules: "rule",
  hooks: "hook",
  mcp: "mcp",
};

export function CustomizationsView({
  state,
  theme,
  width,
  focused,
  onRescan,
  onInvokeSkill,
  onToggleMcp,
}: CustomizationsViewProps) {
  const p = theme.palette;
  const [section, setSection] = useState<Section>("all");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const c = state.customizations;
  const items = useMemo<TaggedItem[]>(() => {
    const out: TaggedItem[] = [];
    if (section === "all" || section === "skills") {
      for (const i of c.skills) out.push({ ...i, category: "skills" });
    }
    if (section === "all" || section === "agents") {
      for (const i of c.agents) out.push({ ...i, category: "agents" });
    }
    if (section === "all" || section === "rules") {
      for (const i of c.rules) out.push({ ...i, category: "rules" });
    }
    if (section === "all" || section === "hooks") {
      for (const i of c.hooks) out.push({ ...i, category: "hooks" });
    }
    if (section === "all" || section === "mcp") {
      for (const i of c.mcpServers) out.push({ ...i, category: "mcp" });
    }
    return out;
  }, [c, section]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, items.length - 1));
  const selectedItem = items[safeIdx];

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "a") {
      setSection("all");
      setSelectedIdx(0);
    } else if (key.name === "s") {
      setSection("skills");
      setSelectedIdx(0);
    } else if (key.name === "g") {
      setSection("agents");
      setSelectedIdx(0);
    } else if (key.name === "u") {
      setSection("rules");
      setSelectedIdx(0);
    } else if (key.name === "h") {
      setSection("hooks");
      setSelectedIdx(0);
    } else if (key.name === "m") {
      setSection("mcp");
      setSelectedIdx(0);
    } else if (key.name === "r") {
      onRescan();
    } else if (key.name === "space" && selectedItem?.category === "mcp" && onToggleMcp) {
      const disabled = (selectedItem.meta ?? "").toLowerCase().includes("disabled");
      onToggleMcp(selectedItem.name, disabled);
    }
  });

  const filters: Array<{ id: Section; key: string; label: string; count: number }> = [
    {
      id: "all",
      key: "a",
      label: "All",
      count:
        c.skills.length + c.agents.length + c.rules.length + c.hooks.length + c.mcpServers.length,
    },
    { id: "skills", key: "s", label: "Skills", count: c.skills.length },
    { id: "agents", key: "g", label: "Agents", count: c.agents.length },
    { id: "rules", key: "u", label: "Rules", count: c.rules.length },
    { id: "hooks", key: "h", label: "Hooks", count: c.hooks.length },
    { id: "mcp", key: "m", label: "MCP", count: c.mcpServers.length },
  ];

  const compactPills = width < 96;
  const options: SelectOption[] = items.map((item) => ({
    name: `[${CATEGORY_LABEL[item.category]}] ${item.name} (${item.scope})`,
    description: truncate(
      item.meta ? `${item.meta} · ${item.description}` : item.description,
      Math.max(36, Math.floor(width * 0.45)),
    ),
    value: `${item.category}:${item.name}:${item.path}`,
  }));

  const sideBySide = width >= 92;

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      height="100%"
      backgroundColor={p.bg}
      border
      borderStyle={theme.borderStyle}
      borderColor={p.border}
      padding={1}
      gap={1}
      title=" ❖ Skills, Custom Agents, Rules, Hooks & MCP "
      titleColor={p.primary}
    >
      {/* Filter Pill Strip */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        height={1}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        <box flexDirection="row" gap={compactPills ? 0 : 1}>
          {filters.map((f) => {
            const active = section === f.id;
            const text = compactPills ? `${f.key}:${f.count}` : `${f.key}:${f.label}(${f.count})`;
            return (
              <box
                key={f.id}
                backgroundColor={active ? p.bgElevated : p.bgPanel}
                paddingLeft={1}
                paddingRight={1}
                onMouseDown={() => {
                  setSection(f.id);
                  setSelectedIdx(0);
                }}
              >
                <text wrapMode="none">
                  <span fg={active ? p.primary : p.textMuted}>{text}</span>
                </text>
              </box>
            );
          })}
        </box>
        <box onMouseDown={onRescan}>
          <text wrapMode="none">
            <span fg={p.info}>r</span>
            <span fg={p.textMuted}> Rescan</span>
          </text>
        </box>
      </box>

      {/* Master-Detail Body */}
      <box flexDirection={sideBySide ? "row" : "column"} flexGrow={1} gap={1}>
        <box
          flexDirection="column"
          flexGrow={3}
          flexBasis={0}
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.borderActive}
          paddingLeft={1}
          paddingRight={1}
          title={` Discovered (${items.length}) `}
          titleColor={p.primary}
        >
          {options.length === 0 ? (
            <box flexGrow={1} alignItems="center" justifyContent="center">
              <text>
                <span fg={p.textMuted}>None discovered in ~/.gemini/config or workspace .agents/</span>
              </text>
            </box>
          ) : (
            <select
              flexGrow={1}
              focused={focused}
              options={options}
              selectedIndex={safeIdx}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onChange={(idx) => setSelectedIdx(idx)}
              onSelect={(idx) => {
                const picked = items[idx];
                if (picked?.category === "skills" && onInvokeSkill) {
                  onInvokeSkill(picked.name);
                }
              }}
            />
          )}
        </box>

        {/* Right/Bottom Inspector + Token Guard Card */}
        <box flexDirection="column" flexGrow={2} flexBasis={0} gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={theme.borderStyle}
            borderColor={p.border}
            padding={1}
            gap={1}
            title=" Inspector "
            titleColor={p.secondary}
          >
            {selectedItem ? (
              <box flexDirection="column" gap={1}>
                <text>
                  <span fg={p.textBright}>
                    <strong>{selectedItem.name}</strong>
                  </span>
                  <span fg={selectedItem.scope === "workspace" ? p.success : p.info}>
                    {` [${selectedItem.scope}]`}
                  </span>
                  {selectedItem.meta ? (
                    <span fg={p.accent}>{` (${selectedItem.meta})`}</span>
                  ) : null}
                </text>
                <text>
                  <span fg={p.text}>{selectedItem.description}</span>
                </text>
                <text>
                  <span fg={p.textMuted}>Path: </span>
                  <span fg={p.info}>{selectedItem.path}</span>
                </text>
                {selectedItem.category === "skills" ? (
                  <text>
                    <span fg={p.success}>Enter</span>
                    <span fg={p.textMuted}>{` insert /${selectedItem.name} into Chat`}</span>
                  </text>
                ) : selectedItem.category === "mcp" ? (
                  <text>
                    <span fg={p.warning}>Space</span>
                    <span fg={p.textMuted}> toggle MCP server via agy mcp enable/disable</span>
                  </text>
                ) : null}
              </box>
            ) : (
              <text>
                <span fg={p.textMuted}>Select an item to inspect path and actions.</span>
              </text>
            )}
          </box>

          {/* Native agy-token-guard Status Summary */}
          <box
            flexDirection="column"
            flexShrink={0}
            backgroundColor={p.bgPanel}
            border
            borderStyle={theme.borderStyle}
            borderColor={state.tokenGuard.enabled ? p.success : p.warning}
            paddingLeft={1}
            paddingRight={1}
            title=" agy-token-guard "
            titleColor={state.tokenGuard.enabled ? p.success : p.warning}
          >
            <text wrapMode="none">
              <span fg={state.tokenGuard.enabled ? p.success : p.warning}>
                {state.tokenGuard.enabled ? "● Active" : "○ Disabled"}
              </span>
              <span fg={p.textMuted}>
                {` · read≤${state.tokenGuard.maxUnboundedReadLines}L · pin ${fmtTokens(state.tokenGuard.softContextPinTokens)}/${fmtTokens(state.tokenGuard.hardContextPinTokens)}`}
              </span>
            </text>
          </box>
        </box>
      </box>
    </box>
  );
}
