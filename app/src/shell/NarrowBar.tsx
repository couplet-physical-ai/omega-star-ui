// Narrow windows: one slim bar above the page, like a phone app's: the menu button (the sidebar
// as a drawer), who we are, and Search. Where you are is the stage bar's breadcrumb, under it.
// Also the strip left in a wide window with the sidebar hidden: Search, still in reach.

import { Menu as MenuIcon, Search, X } from "lucide-react";
import { keys as shortcut } from "../ui/human";
import { asset } from "../omega/platform";
import { ConnectionPill } from "./account/ConnectionPill";

function SearchButton({ onSearch }: { onSearch(): void }) {
  return (
    <button className="nb-find" onClick={onSearch} title={`Search pages and records (${shortcut("mod+k")})`}>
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

export function NarrowBar({ open, onMenu, onSearch }: { open: boolean; onMenu(): void; onSearch(): void }) {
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
      <span className="side-id">
        <img className="side-id-mark" src={asset("/brand/logo-mark-small.svg")} alt="" width={18} height={17} draggable={false} />
        <span className="side-id-name">Omega Star</span>
      </span>
      <span className="spacer" />
      <ConnectionPill />
      <SearchButton onSearch={onSearch} />
    </div>
  );
}
