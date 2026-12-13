import type { CockpitTab } from "../store/appStore.js";

/**
 * Ordered modal/input focus priority stack.
 * Higher-priority layers completely absorb global shortcuts so modals and
 * overlays never leak keystrokes into underlying tabs or chat composers.
 */
export type FocusLayer =
  | "permission"
  | "overlay"
  | "palette"
  | "slash"
  | "composer"
  | "tab";

export interface FocusLayerInput {
  hasPendingPermission: boolean;
  activeOverlay:
    | "model_picker"
    | "session_switcher"
    | "diagnostics"
    | "setup"
    | "remote"
    | "doctor"
    | "diff_drawer"
    | "pending_writes"
    | null;
  commandPaletteOpen: boolean;
  activeTab: CockpitTab;
  slashMenuOpen: boolean;
}

export function resolveActiveFocusLayer(input: FocusLayerInput): FocusLayer {
  if (input.hasPendingPermission) return "permission";
  if (input.activeOverlay !== null) return "overlay";
  if (input.commandPaletteOpen) return "palette";
  if (input.activeTab === "chat" && input.slashMenuOpen) return "slash";
  if (input.activeTab === "chat") return "composer";
  return "tab";
}

export function isModalLayer(layer: FocusLayer): boolean {
  return layer === "permission" || layer === "overlay" || layer === "palette";
}
