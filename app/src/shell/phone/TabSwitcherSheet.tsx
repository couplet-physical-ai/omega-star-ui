import { Plus, X } from "lucide-react";
import type { Session, Space, Tab } from "../../omega";
import { activeSpace, orderedTabs } from "../session";
import { tabTitleFor } from "../tabTitle";
import { TabGlyph } from "../Favicon";

interface Props {
  session: Session;
  onClose(): void;
  onSelect(id: string): void;
  onCloseTab(id: string): void;
  onNewTab(): void;
}

function SpaceTabs({
  space, tabs, activeId, onSelect, onCloseTab,
}: { space: Space; tabs: Tab[]; activeId: string | null; onSelect(id: string): void; onCloseTab(id: string): void }) {
  if (!tabs.length) return null;
  return (
    <section className="phone-tab-group" aria-label={`${space.name} tabs`}>
      <h3>{space.name}</h3>
      <div className="phone-tab-list" role="list">
        {tabs.map((tab) => {
          const current = tab.id === activeId;
          const title = tabTitleFor(tab).title;
          return (
            <div className={`phone-tab-row${current ? " current" : ""}`} key={tab.id} data-tab-id={tab.id} role="listitem">
              <button
                type="button"
                className="phone-tab-select"
                aria-current={current ? "page" : undefined}
                onClick={() => onSelect(tab.id)}
              >
                <TabGlyph tab={tab} size={17} className="phone-tab-icon" />
                <span className="phone-tab-title">{title}</span>
                {current && <span className="phone-tab-current">Current</span>}
              </button>
              <button
                type="button"
                className="phone-tab-close"
                aria-label={`Close ${title}`}
                title={`Close ${title}`}
                onClick={() => onCloseTab(tab.id)}
              >
                <X size={17} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** All open pages, grouped by space, with a direct close action and a path to create another tab. */
export function TabSwitcherSheet({ session, onClose, onSelect, onCloseTab, onNewTab }: Props) {
  const active = activeSpace(session);
  const groups = [...session.spaces].sort((a, b) => Number(b.id === active.id) - Number(a.id === active.id));
  const count = groups.reduce((n, space) => n + orderedTabs(session, space).length, 0);

  return (
    <div className="phone-sheet-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="phone-tab-sheet" role="dialog" aria-modal="true" aria-labelledby="phone-tabs-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="phone-sheet-head">
          <div>
            <p className="phone-sheet-eyebrow">Omega Star</p>
            <h2 id="phone-tabs-title">Open tabs <span>{count}</span></h2>
          </div>
          <button type="button" className="phone-sheet-close" aria-label="Close tabs" onClick={onClose}>
            <X size={19} aria-hidden />
          </button>
        </header>
        <div className="phone-tabs-scroll">
          {count ? groups.map((space) => (
            <SpaceTabs
              key={space.id}
              space={space}
              tabs={orderedTabs(session, space)}
              activeId={space.id === active.id ? space.activeTab : null}
              onSelect={onSelect}
              onCloseTab={onCloseTab}
            />
          )) : <p className="phone-tabs-empty">Nothing open yet.</p>}
        </div>
        <footer className="phone-sheet-foot">
          <button type="button" className="phone-new-tab" onClick={onNewTab}>
            <Plus size={17} aria-hidden /> New tab
          </button>
        </footer>
      </section>
    </div>
  );
}
