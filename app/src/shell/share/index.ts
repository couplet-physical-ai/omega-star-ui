// Links to exactly what you're looking at: the builder, ⌘⇧C, the toast, the address bar, the handoff.
// Importing this registers "Copy link to this page" (⌘K, Settings › Keyboard, the key itself).

import { registerCommand } from "../extensions";
import { isMac } from "../session";
import { copyViewLink, focusedTab, isCopyLinkKey } from "./copy";
import { setLinkPref, type LinkPref } from "./handoff";
import { COPY_LINK_KEYS } from "./keys";

export { copyViewLink, focusedTab, spaceOf, setShareServer, setShareSession, shareServer, writeClipboard } from "./copy";
export { addressFor, appLinkFor, linkFor, type LinkTab } from "./linkFor";
export { useAddressSync } from "./addressBar";
export { interceptLinkClicks, withOurLinks } from "./intercept";
export { getLinkPref, onLinkPref, setLinkPref, type LinkPref } from "./handoff";
export { startPresence } from "./presence";

export { COPY_LINK_KEYS };

registerCommand({
  id: "share.copy-view-link",
  title: "Copy link to this page",
  icon: "link",
  keys: COPY_LINK_KEYS,
  match: (e) => isCopyLinkKey(e, isMac),
  run: (ctx) => {
    const tab = focusedTab(ctx.session);
    void copyViewLink(tab && { ...tab, space: ctx.session?.activeSpace });
  },
});

// Settings › About › This browser's link choice as commands, so ⌘K and agents (omega_command_run) can set it too (R4a-30).
const OPEN_IN: [string, LinkPref, string][] = [
  ["auto", null, "Open Omega Star links automatically"],
  ["app", "app", "Open Omega Star links in the desktop app"],
  ["browser", "browser", "Open Omega Star links in this browser"],
];
for (const [id, pref, title] of OPEN_IN) registerCommand({ id: `links.open-in.${id}`, title, icon: "link", run: () => setLinkPref(pref) });
