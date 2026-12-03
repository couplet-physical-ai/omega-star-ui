// Narrow windows: one slim bar above the page, like a phone app's: the menu button (the sidebar
// as a drawer), who we are, and Search. Where you are is the stage bar's breadcrumb, under it.
// Also the strip left in a wide window with the sidebar hidden: Search, still in reach.

import { ChevronDown, Menu as MenuIcon, Search, X } from "lucide-react";
import { keys as shortcut } from "../ui/human";
import { DemoChip } from "../demo/DemoChip";
import { isDemoMode } from "../demo/mode";
import { ConnectionPill } from "./account/ConnectionPill";

function SearchButton({ onSearch }: { onSearch(): void }) {
  return (
    <button className="nb-find" onClick={onSearch} aria-label="Search pages and records" title={`Search pages and records (${shortcut("mod+k")})`}>
      <Search size={13} aria-hidden />
      <span>Search</span>
      <kbd>{shortcut("mod+k")}</kbd>
    </button>
  );
}

/** Sidebar hidden in a wide window: the strip keeps Search in reach (the breadcrumb says where you are). */
export function HiddenSidebarBar({ onSearch }: { onSearch(): void }) {
  return (
    <>
      <span className="spacer" />
      <SearchButton onSearch={onSearch} />
    </>
  );
}

export function NarrowBar({ open, title, onMenu, onTabs, onSearch }: { open: boolean; title: string; onMenu(): void; onTabs(): void; onSearch(): void }) {
  return (
    <div className="narrow-bar" data-tauri-drag-region="deep">
      <button
        className="side-icon-btn nb-menu"
        aria-label={open ? "Close the menu" : "Menu"}
        aria-expanded={open}
        title={`${open ? "Close the menu" : "Menu"} (${shortcut("mod+s")})`}
        onClick={onMenu}
      >
        {open ? <X size={17} /> : <MenuIcon size={17} />}
      </button>
      <button type="button" className="nb-current" aria-haspopup="dialog" aria-label={`Open tabs. Current page: ${title}`} title="Switch tabs" onClick={onTabs}>
        <span className="nb-current-title">{title}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      <span className="spacer" />
      {isDemoMode() ? <DemoChip inline /> : <ConnectionPill />}
      <SearchButton onSearch={onSearch} />
    </div>
  );
}
