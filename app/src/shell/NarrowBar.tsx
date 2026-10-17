// Narrow windows: one slim bar above the page — the sidebar's drawer button, the space (a chip that
// opens the spaces menu), and what the tab in front shows. Everything else lives in the drawer.

import { ChevronDown, Menu as MenuIcon, Search, X } from "lucide-react";
import type { Session } from "../omega";
import { keys as shortcut } from "../ui/human";
import { Icon } from "./Icon";
import { TabGlyph } from "./Favicon";
import { TabLabel } from "./TabLabel";
import { activeSpace, activeTab } from "./session";
import { spaceName } from "./spaceName";
import { ConnectionPill } from "./account/ConnectionPill";
import { tabTip, useTabTitle } from "./tabTitle";
import type { Tab } from "../omega";

function Current({ tab, space }: { tab: Tab; space: string }) {
  const t = useTabTitle(tab);
  return (
    <span className="nb-tab" title={tabTip(t, { space })}>
      <TabGlyph tab={tab} />
      <TabLabel t={t} />
    </span>
  );
}

/** The space as a chip that opens the spaces menu. */
function SpaceChip({ session, onSpaces }: { session: Session; onSpaces(e: { clientX: number; clientY: number }): void }) {
  const sp = activeSpace(session);
  return (
    <button
      className="nb-space"
      aria-haspopup="menu"
      title={`${sp.name}: switch space`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSpaces({ clientX: r.left, clientY: r.bottom + 4 });
      }}
    >
      <Icon name={sp.icon} size={14} />
      <span>{spaceName(sp).short}</span>
      <ChevronDown size={12} className="caret" />
    </button>
  );
}

/** Sidebar hidden in a wide window: the strip still says where you are and keeps the field in reach. */
export function HiddenSidebarBar({ session, onSpaces, onSearch }: { session: Session; onSpaces(e: { clientX: number; clientY: number }): void; onSearch(): void }) {
  const sp = activeSpace(session);
  const tab = activeTab(session);
  return (
    <>
      <SpaceChip session={session} onSpaces={onSpaces} />
      {tab ? <Current tab={tab} space={sp.name} /> : <span className="spacer" />}
      <button className="nb-find" onClick={onSearch} title={`Search or open a page, a record or a website (${shortcut("mod+t")})`}>
        <Search size={13} aria-hidden />
        <span>Search or open…</span>
        <kbd>{shortcut("mod+t")}</kbd>
      </button>
    </>
  );
}

export function NarrowBar({
  session,
  open,
  onMenu,
  onSpaces,
}: {
  session: Session;
  open: boolean;
  onMenu(): void;
  onSpaces(e: { clientX: number; clientY: number }): void;
}) {
  const sp = activeSpace(session);
  const tab = activeTab(session);
  return (
    <div className="narrow-bar" data-tauri-drag-region="deep">
      <button
        className="side-icon-btn nb-menu"
        aria-label={open ? "Close the sidebar" : "Show the sidebar"}
        aria-expanded={open}
        title={`${open ? "Close" : "Show"} the sidebar (${shortcut("mod+s")})`}
        onClick={onMenu}
      >
        {open ? <X size={17} /> : <MenuIcon size={17} />}
      </button>
      <SpaceChip session={session} onSpaces={onSpaces} />
      {tab && <Current tab={tab} space={sp.name} />}
      <ConnectionPill />
    </div>
  );
}
