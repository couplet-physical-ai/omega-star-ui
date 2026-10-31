// The one prompt the update area shows (CONTRACT §4), in this order: a newer web build (Reload), the desktop app's update,
// someone else's layout changes (Update; a reload or restart applies those too), which wait out a Customize session.
import { useCustomizing } from "../../platform/customize/state";
import { useStagedLayout } from "../../platform/layout/hooks";
import type { StagedChange } from "../../platform/layout/store";
import { useNewerRelease } from "./release";
import { useUpdates, type UpdateCue } from "./state";

export type Prompt = { kind: "web"; id: string } | { kind: "app"; cue: UpdateCue } | { kind: "workspace"; change: StagedChange };

export function pickPrompt(web: string | null, app: UpdateCue | null, workspace: StagedChange | null, customizing: boolean): Prompt | null {
  if (web) return { kind: "web", id: web };
  if (app) return { kind: "app", cue: app };
  return workspace && !customizing ? { kind: "workspace", change: workspace } : null;
}

export function usePrompt(): Prompt | null {
  const web = useNewerRelease();
  const { cue } = useUpdates();
  const staged = useStagedLayout();
  const customizing = useCustomizing();
  return pickPrompt(web, cue, staged, customizing);
}

/** The workspace prompt's second line: what changed, else what the button does. */
export const workspaceLine = (c: StagedChange): string => (c.summary.length ? c.summary.join(" · ") : "Update to see the changes");
