import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import type { AppState } from "../store/appStore.js";
import type { DiscoveredItem } from "../store/discovery.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

type Section = "all" | "skills" | "agents" | "rules" | "hooks" | "mcp";

interface CustomizationsViewProps {
  state: AppState;
  theme: AgyTheme;
  focused: boolean;
  onRescan: () => void;
}

function SectionBlock({
  title,
  items,
  theme,
}: {
  title: string;
  items: DiscoveredItem[];
  theme: AgyTheme;
}) {
  const p = theme.palette;
  return (
    <box
      flexDirection="column"
      backgroundColor={p.bgPanel}
      border
      borderStyle="single"
      borderColor={p.border}
      paddingLeft={1}
      paddingRight={1}
      marginBottom={1}
      title={` ${title} (${items.length}) `}
      titleColor={p.primary}
    >
      {items.length === 0 ? (
        <text>
          <span fg={p.textMuted}>None discovered in ~/.gemini/config or workspace .agents/</span>
        </text>
      ) : (
        items.map((item, i) => (
          <box key={`${item.name}-${i}`} flexDirection="column" marginBottom={0}>
            <text>
              <span fg={p.textBright}>
                <strong>{item.name}</strong>
              </span>
              <span fg={item.scope === "workspace" ? p.success : p.info}>
                {` [${item.scope}]`}
              </span>
              {item.meta ? <span fg={p.accent}>{` (${item.meta})`}</span> : null}
            </text>
            <text>
              <span fg={p.textMuted}>{`  ${truncate(item.description, 88)}`}</span>
            </text>
          </box>
        ))
      )}
    </box>
  );
}

export function CustomizationsView({
  state,
  theme,
  focused,
  onRescan,
}: CustomizationsViewProps) {
  const p = theme.palette;
  const [section, setSection] = useState<Section>("all");

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "a") setSection("all");
    else if (key.name === "s") setSection("skills");
    else if (key.name === "g") setSection("agents");
    else if (key.name === "u") setSection("rules");
    else if (key.name === "h") setSection("hooks");
    else if (key.name === "m") setSection("mcp");
    else if (key.name === "r") onRescan();
  });

  const c = state.customizations;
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
      <box flexDirection="row" justifyContent="space-between" height={1} backgroundColor={p.bgPanel} paddingLeft={1} paddingRight={1}>
        <box flexDirection="row" gap={1}>
          {filters.map((f) => {
            const active = section === f.id;
            return (
              <box
                key={f.id}
                backgroundColor={active ? p.bgElevated : p.bgPanel}
                paddingLeft={1}
                paddingRight={1}
                onMouseDown={() => setSection(f.id)}
              >
                <text>
                  <span fg={active ? p.primary : p.textMuted}>
                    {`${f.key}:${f.label}(${f.count})`}
                  </span>
                </text>
              </box>
            );
          })}
        </box>
        <text>
          <span fg={p.info}>r</span>
          <span fg={p.textMuted}> Rescan disk</span>
        </text>
      </box>

      <scrollbox flexGrow={1} focused={focused}>
        {section === "all" || section === "skills" ? (
          <SectionBlock title="Skills (/slash commands)" items={c.skills} theme={theme} />
        ) : null}
        {section === "all" || section === "agents" ? (
          <SectionBlock title="Custom Agents" items={c.agents} theme={theme} />
        ) : null}
        {section === "all" || section === "rules" ? (
          <SectionBlock title="Rules (GEMINI.md / AGENTS.md)" items={c.rules} theme={theme} />
        ) : null}
        {section === "all" || section === "hooks" ? (
          <SectionBlock title="Lifecycle Hooks (hooks.json)" items={c.hooks} theme={theme} />
        ) : null}
        {section === "all" || section === "mcp" ? (
          <SectionBlock title="MCP Servers (mcp_config.json)" items={c.mcpServers} theme={theme} />
        ) : null}
      </scrollbox>
    </box>
  );
}
