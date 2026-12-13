import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import type { CuratedSkillEntry, CuratorInventory } from "../store/skillsHygiene.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

export interface CuratorModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  inventory: CuratorInventory;
  onArchiveSkill: (entry: CuratedSkillEntry) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export function CuratorModal({
  theme,
  terminalWidth,
  inventory,
  onArchiveSkill,
  onRefresh,
  onClose,
}: CuratorModalProps) {
  const p = theme.palette;
  const [selectedIdx, setSelectedIdx] = useState(0);
  const skills = inventory.skills;
  const clamped = Math.min(selectedIdx, Math.max(0, skills.length - 1));
  const selected = skills[clamped] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "down" || key.name === "j") {
      setSelectedIdx((i) => Math.min(Math.max(0, skills.length - 1), i + 1));
      return;
    }
    if (key.name === "up" || key.name === "k") {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "r") {
      onRefresh();
      return;
    }
    if (key.name === "a" && selected) {
      onArchiveSkill(selected);
    }
  });

  const modalWidth = Math.min(Math.max(70, terminalWidth - 8), 108);

  return (
    <ModalFrame
      theme={theme}
      title=" Skills Hygiene & Lifecycle Curator "
      bottomTitle=" ↑↓ select · a archive (.tar.gz backup) · r rescan · Esc close "
      width={modalWidth}
      maxHeight="85%"
      onClose={onClose}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} height={1}>
        <text fg={p.accent}>
          <strong>
            {`Skills: ${inventory.summary.total}  Healthy: ${inventory.summary.healthy}  Review: ${inventory.summary.needsReview}  Critical: ${inventory.summary.flaggedCritical}`}
          </strong>
        </text>
        <text fg={p.textMuted}>
          {`~${inventory.summary.totalEstimatedTokens} tok · Archived: ${inventory.archived.length}`}
        </text>
      </box>

      <box flexDirection="row" gap={1} flexGrow={1} flexShrink={1} minHeight={8}>
        <scrollbox width="48%" flexShrink={0} minHeight={6}>
          {skills.length === 0 ? (
            <text fg={p.textMuted}>No installed skills found in project or global dirs.</text>
          ) : (
            skills.map((s, idx) => {
              const active = idx === clamped;
              const gradeColor =
                s.audit.grade === "A"
                  ? p.success
                  : s.audit.grade === "B" || s.audit.grade === "C"
                    ? p.warning
                    : p.error;
              return (
                <box
                  key={s.dir}
                  flexDirection="row"
                  justifyContent="space-between"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={active ? p.bgElement : undefined}
                  onMouseDown={() => setSelectedIdx(idx)}
                >
                  <text fg={active ? p.accent : p.textBright}>
                    {`${active ? "▸ " : "  "}${s.name.slice(0, 26)}`}
                  </text>
                  <box flexDirection="row" gap={1}>
                    <text fg={gradeColor}>
                      <strong>{`[${s.audit.grade}]`}</strong>
                    </text>
                    <text fg={p.textMuted}>{`${s.estimatedTokens}t`}</text>
                  </box>
                </box>
              );
            })
          )}
        </scrollbox>

        <scrollbox flexGrow={1} flexShrink={1} minHeight={6} border borderStyle="single" borderColor={p.border} padding={1}>
          {!selected ? (
            <text fg={p.textMuted}>Select a skill to inspect audit & lint details.</text>
          ) : (
            <box flexDirection="column" gap={1}>
              <text fg={p.accent}>
                <strong>{`${selected.name} (${selected.scope}) · Grade ${selected.audit.grade} · ${selected.recommendation.toUpperCase()}`}</strong>
              </text>
              <text fg={p.textMuted}>{selected.dir}</text>
              {selected.description ? (
                <text fg={p.text}>{selected.description.slice(0, 220)}</text>
              ) : null}
              <text fg={p.secondary}>
                <strong>{`Security Findings (${selected.audit.findings.length})`}</strong>
              </text>
              {selected.audit.findings.length === 0 ? (
                <text fg={p.success}>✓ No security findings</text>
              ) : (
                selected.audit.findings.slice(0, 8).map((f, i) => (
                  <text key={`${f.ruleId}-${i}`} fg={f.severity === "critical" || f.severity === "high" ? p.error : p.warning}>
                    {`[${f.severity.toUpperCase()} ${f.ruleId}] ${f.file}${f.line ? `:${f.line}` : ""} — ${f.message}`}
                  </text>
                ))
              )}

              <text fg={p.secondary}>
                <strong>{`Authoring Lint (${selected.lint.issues.length})`}</strong>
              </text>
              {selected.lint.issues.length === 0 ? (
                <text fg={p.success}>✓ Clean SKILL.md frontmatter & structure</text>
              ) : (
                selected.lint.issues.slice(0, 8).map((issue, i) => (
                  <text key={`${issue.code}-${i}`} fg={issue.severity === "error" ? p.error : p.warning}>
                    {`[${issue.code}] ${issue.message}`}
                  </text>
                ))
              )}
            </box>
          )}
        </scrollbox>
      </box>
    </ModalFrame>
  );
}
