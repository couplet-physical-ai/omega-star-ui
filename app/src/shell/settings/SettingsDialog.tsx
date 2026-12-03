// The Settings window: a rail on the left with a search field and the sections under group
// headers (General, Advanced, Omega Star), each
// with its icon; on the right the chosen section under its title and a line saying what it is
// for. Sections register through ../extensions registerSettingsSection (see ./index.ts) with a
// group, icon, blurb and search words. `omega:open-settings` {section} opens one by id or alias.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, Search, X } from "lucide-react";
import { omega } from "../../omega";
import { asset } from "../../omega/platform";
import { useExtensions, type ExtSettingsSection } from "../extensions";
import { Scrim } from "../Menus";
import { useNarrow } from "../narrow";
import "./settings.css";

/** The rail's groups, in order: the everyday ones, then the setup ones, then the app itself. */
export const SETTINGS_GROUPS = ["General", "Advanced", "Omega Star"] as const;

export interface SectionGroup {
  group: string;
  sections: ExtSettingsSection[];
}

/** Sections under their headers: known groups in SETTINGS_GROUPS order, then any others (and
 * ungrouped sections under "More"), each sorted by `order`. */
export function groupSections(sections: ExtSettingsSection[]): SectionGroup[] {
  const by = new Map<string, ExtSettingsSection[]>();
  for (const s of [...sections].sort((a, b) => a.order - b.order)) {
    const g = s.group ?? "More";
    by.set(g, [...(by.get(g) ?? []), s]);
  }
  const known = SETTINGS_GROUPS.filter((g) => by.has(g)).map((g) => ({ group: g as string, sections: by.get(g)! }));
  const rest = [...by.keys()].filter((g) => !(SETTINGS_GROUPS as readonly string[]).includes(g)).map((g) => ({ group: g, sections: by.get(g)! }));
  return [...known, ...rest];
}

/** A section by id or alias ("appearance" opens Look). */
export function resolveSection(sections: ExtSettingsSection[], id: string | undefined): ExtSettingsSection | undefined {
  if (!id) return undefined;
  const k = id.toLowerCase();
  return sections.find((s) => s.id === k) ?? sections.find((s) => s.aliases?.includes(k));
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** The rail's search: every word must appear in the title, blurb, group or search words. */
export function matchSections(sections: ExtSettingsSection[], query: string): ExtSettingsSection[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return sections;
  return sections.filter((s) => {
    const hay = norm([s.title, s.blurb ?? "", s.group ?? "", ...(s.keywords ?? [])].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

export function SettingsDialog({ onClose, initial }: { onClose(): void; initial?: string }) {
  const phone = useNarrow();
  const ext = useExtensions();
  const groups = useMemo(() => groupSections(ext.sections), [ext.sections, ext.sections.length]);
  const flat = groups.flatMap((g) => g.sections);
  const [current, setCurrent] = useState(initial ?? flat[0]?.id ?? "");
  const [phoneDetail, setPhoneDetail] = useState(!!initial);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (initial) {
      setCurrent(initial);
      setPhoneDetail(true);
    }
  }, [initial]);
  const shown = resolveSection(flat, current) ?? flat[0];
  const matches = useMemo(() => new Set(matchSections(flat, query).map((s) => s.id)), [flat, query]);
  const visible = groups.map((g) => ({ ...g, sections: g.sections.filter((s) => matches.has(s.id)) })).filter((g) => g.sections.length);
  const visibleFlat = visible.flatMap((g) => g.sections);
  const scroll = useRef<HTMLDivElement>(null);

  const open = (id: string) => {
    setCurrent(id);
    if (phone) setPhoneDetail(true);
    scroll.current?.scrollTo?.({ top: 0 });
  };
  // While searching, the first match is shown; ↑/↓ walk the rail, Return opens.
  useEffect(() => {
    if (query && visibleFlat.length && !visibleFlat.some((s) => s.id === shown?.id)) setCurrent(visibleFlat[0].id);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = visibleFlat.length ? visibleFlat : flat;
    const i = list.findIndex((s) => s.id === shown?.id);
    const next = list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length];
    if (next) open(next.id);
  };

  return (
    <Scrim onClose={onClose}>
      <div className={`dialog settings-dialog${phone ? " is-phone" : ""}${phone && phoneDetail ? " is-detail" : ""}`} role="dialog" aria-modal={phone || undefined} aria-label="Settings">
        <aside className="settings-rail">
          <div className="settings-rail-head">
            <img className="dialog-mark" src={asset("/brand/logo-tile.svg")} alt="" draggable={false} />
            <h2>Settings</h2>
            <button type="button" className="settings-mobile-close" aria-label="Close Settings" onClick={onClose}><X size={19} aria-hidden /></button>
          </div>
          <label className="settings-search">
            <Search size={13} aria-hidden />
            <input
              type="search"
              placeholder="Search settings"
              aria-label="Search settings"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                step(e);
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  setQuery("");
                }
              }}
            />
          </label>
          <nav className="settings-nav" role="tablist" aria-label="Settings sections" aria-orientation="vertical" onKeyDown={step}>
            {visible.map((g) => (
              <div key={g.group} className="settings-group" role="presentation">
                <div className="settings-group-title" role="presentation">
                  {g.group}
                </div>
                {g.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    data-section={s.id}
                    aria-selected={s.id === shown?.id}
                    tabIndex={s.id === shown?.id ? 0 : -1}
                    className={s.id === shown?.id ? "on" : ""}
                    onClick={() => open(s.id)}
                  >
                    {s.icon ? <s.icon size={15} strokeWidth={1.75} aria-hidden /> : <span className="settings-nav-dot" aria-hidden />}
                    <span>{s.title}</span>
                  </button>
                ))}
              </div>
            ))}
            {!visible.length && <p className="settings-none">Nothing matches “{query.trim()}”.</p>}
          </nav>
          <p className="settings-rail-foot muted">{omega.isDesktop ? "Saved as you change them." : "In a browser: settings stay in this browser."}</p>
        </aside>
        <section className="settings-page" role="tabpanel" aria-label={shown?.title}>
          <header className="settings-page-head">
            {phone && <button type="button" className="settings-back" onClick={() => setPhoneDetail(false)}><ChevronLeft size={18} aria-hidden /> Settings</button>}
            <div>
              <h2>{shown?.title}</h2>
              {shown?.lede && <p className="muted">{shown.lede}</p>}
            </div>
            <button type="button" className="btn icon ghost" title="Close (Esc)" aria-label="Close Settings" onClick={onClose}>
              <X />
            </button>
          </header>
          <div className="settings-scroll" ref={scroll} key={shown?.id}>
            {shown && <shown.component />}
          </div>
        </section>
      </div>
    </Scrim>
  );
}
