// The admin portal (CONTRACT §6): Visibility, People, Plugins and History over one shared load. Only super admins
// reach it (the host checks `me.can.admin_portal`; every route it calls checks again on the server).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { History, Puzzle, ShieldCheck, Users, X, Eye } from "lucide-react";
import { useAdminData, type AdminData } from "./data";
import { closeAdmin } from "./route";
import { VisibilityTab } from "./visibility/VisibilityTab";
import { PeopleTab } from "./people/PeopleTab";
import { PluginsTab } from "./plugins/PluginsTab";
import { HistoryTab } from "./history/HistoryTab";
import "./admin.css";

export type TabId = "visibility" | "people" | "plugins" | "history";

const TABS: { id: TabId; label: string; icon: typeof Eye; Body(p: { data: AdminData }): React.JSX.Element }[] = [
  { id: "visibility", label: "Visibility", icon: Eye, Body: VisibilityTab },
  { id: "people", label: "People", icon: Users, Body: PeopleTab },
  { id: "plugins", label: "Plugins", icon: Puzzle, Body: PluginsTab },
  { id: "history", label: "History", icon: History, Body: HistoryTab },
];

function TabList({ tab, onTab }: { tab: TabId; onTab(t: TabId): void }) {
  const list = useRef<HTMLDivElement>(null);
  const step = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length].id;
    onTab(next);
    list.current?.querySelector<HTMLElement>(`#adm-tab-${next}`)?.focus();
  };
  return (
    <div className="adm-tabs" role="tablist" aria-label="Admin sections" ref={list} onKeyDown={step}>
      {TABS.map(({ id, label, icon: I }) => (
        <button key={id} id={`adm-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="adm-panel" tabIndex={tab === id ? 0 : -1} className={tab === id ? "on" : undefined} onClick={() => onTab(id)}>
          <I size={15} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

// Escape closes the portal, unless a field or a dialog inside it wants the key.
function onEscape(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (e.key !== "Escape" || e.defaultPrevented || t.closest("input, select, textarea, [role=dialog], [role=alertdialog], dialog")) return;
  e.preventDefault();
  closeAdmin();
}

export default function AdminPage({ initialTab = "visibility" }: { initialTab?: TabId }) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const data = useAdminData();
  useEffect(() => {
    document.getElementById(`adm-tab-${initialTab}`)?.focus({ preventScroll: true });
    return () => document.querySelector<HTMLElement>('[data-nav="admin"]')?.focus({ preventScroll: true });
  }, [initialTab]);
  const Body = TABS.find((t) => t.id === tab)!.Body;
  return (
    <section className="adm" aria-labelledby="adm-title" onKeyDown={onEscape}>
      <header className="adm-head">
        <ShieldCheck className="adm-mark" size={22} aria-hidden />
        <div className="adm-head-text">
          <h1 id="adm-title">Admin</h1>
          <p className="muted">What people see in Omega Star, who can change it, and what changed. Changes reach everyone as they roll out.</p>
        </div>
        <button type="button" className="btn ghost icon adm-close" aria-label="Close Admin" title="Close Admin" onClick={closeAdmin}>
          <X aria-hidden />
        </button>
      </header>
      <TabList tab={tab} onTab={setTab} />
      <div className="adm-panel" id="adm-panel" role="tabpanel" aria-labelledby={`adm-tab-${tab}`}>
        <Body data={data} />
      </div>
    </section>
  );
}
