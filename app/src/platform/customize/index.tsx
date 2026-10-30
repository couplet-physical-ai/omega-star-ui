// owned by T-19
// Customize mode (CONTRACT §6.5): chrome for sections, tabs, columns and the sidebar; gestures become ops (./session).
import "./customize.css";
import { registerCommand, registerOverlay } from "../../shell/extensions";
import { CustomizeBanner } from "./Banner";
import { finish } from "./session";
import { customizeState, startCustomize } from "./state";

export { customizeState, startCustomize, stopCustomize, useCustomizing, type CustomizeTarget } from "./state";
export { ColumnHeaderChrome, SectionChrome, TabChrome, type ChromeProps } from "./chrome";
export { AddSectionSlot } from "./AddSection";
export { CustomizeBanner } from "./Banner";

/** Starts Customize on my layout, or finishes it when it's on (⌘K, the account menu). */
export function toggleCustomize(): void {
  if (customizeState().active) void finish();
  else startCustomize({ kind: "me" });
}

registerCommand({ id: "customize", title: "Customize layout", icon: "pencil", run: toggleCustomize });
registerOverlay({ id: "customize", component: CustomizeBanner });
