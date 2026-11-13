// A feature = Tiptap extensions + an optional overlay (menus, popovers) rendered beside the editor.
// Each lives in its own folder under impl/features/ and is registered once in impl/features/index.ts.
import type { ComponentType } from "react";
import type { Editor, Extensions } from "@tiptap/core";
import type { DocServices, DocUser } from "../../types";

export interface FeatureCtx {
  services: DocServices;
  pageId: string;
  user: DocUser;
  /** Read-only callers still get read features (find, copy link to block, shortcuts). */
  readOnly: () => boolean;
  /** Overlays register UI openers here (find bar, shortcut sheet) so the public API can open them. */
  ui: FeatureUi;
}

export interface FeatureUi {
  openFind(): void;
  openShortcuts(): void;
  /** Opens the link editor for the selection (Mod-K with a selection or inside a link). */
  openLink(): boolean;
}

export interface OverlayProps {
  editor: Editor;
  ctx: FeatureCtx;
  /** False while the tab is hidden: overlays render nothing and keep no timers. */
  visible: boolean;
  /** Where the fixed toolbar goes (a reserved slot above the content), when the host asked for one. */
  toolbarSlot: HTMLElement | null;
}

export interface Feature {
  name: string;
  extensions?(ctx: FeatureCtx): Extensions;
  Overlay?: ComponentType<OverlayProps>;
}
