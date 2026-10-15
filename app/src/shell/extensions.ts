// Mount points so features can plug into the shell without editing App.tsx: keyboard commands
// (which also show in ⌘K), a side panel beside the stage (the agent pane), overlays over the
// stage (the driver pill and ring), and Settings sections. Register at import time from the
// feature's index module; App imports the feature modules once (see shell/features.ts).

import { useSyncExternalStore, type ComponentType } from "react";
import type { Session } from "../omega";

export interface ShellContext {
  session: Session;
  /** Open or close the side panel by id; null closes whatever is open. */
  setPanel(id: string | null): void;
  panel: string | null;
}

export interface ExtCommand {
  id: string;
  title: string;
  icon: string;
  /** Shown in ⌘K; e.g. "⌘E". */
  keys?: string;
  /** Matches a keydown; return true to claim it. Checked before the shell's own keys. */
  match?(e: KeyboardEvent): boolean;
  run(ctx: ShellContext): void;
  /** Hide from ⌘K (keyboard only). */
  hidden?: boolean;
}

export interface ExtPanel {
  id: string;
  /** Default width in px; the user can drag the panel's left edge. */
  width: number;
  minWidth?: number;
  component: ComponentType<{ ctx: ShellContext; onClose(): void }>;
}

export interface ExtOverlay {
  id: string;
  /** Drawn over the stage (pointer-events: none on the container; opt back in per element). */
  component: ComponentType<{ ctx: ShellContext }>;
}

export interface ExtSettingsSection {
  id: string;
  title: string;
  order: number; // Account 5, Look 10, Intelligence 20, Agents 30, Jev 40, Cloud 50, Keyboard 90, …
  component: ComponentType;
}

const reg = {
  commands: [] as ExtCommand[],
  panels: [] as ExtPanel[],
  overlays: [] as ExtOverlay[],
  sections: [] as ExtSettingsSection[],
};
let version = 0;
const listeners = new Set<() => void>();
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const upsert = <T extends { id: string }>(list: T[], item: T) => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = item;
  else list.push(item);
  bump();
};

export const registerCommand = (c: ExtCommand) => upsert(reg.commands, c);
export const registerPanel = (p: ExtPanel) => upsert(reg.panels, p);
export const registerOverlay = (o: ExtOverlay) => upsert(reg.overlays, o);
export const registerSettingsSection = (s: ExtSettingsSection) => upsert(reg.sections, s);

/** The current registrations; re-renders when something registers (hot reload, lazy features). */
export function useExtensions() {
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version,
  );
  return reg;
}
export const extensions = reg;
