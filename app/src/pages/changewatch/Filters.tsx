// The filter bar: search, one Who control (Everyone · People · Agents & sims), the record kind, the
// simulation, and "Hide simulations". Counts come from what's loaded; the page also asks the server
// with the same filters, so a filter reaches older history too. On a narrow feed the menus fold
// behind one "Filters" button.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown, FlaskConical, Search, SlidersHorizontal, X } from "lucide-react";
import { scenarioName, Segmented } from "../../ui/human";
import { ACTOR_KINDS, CHANGE_OPS } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { isFiltered, NO_FILTERS, type Facets, type ViewFilters, type Who } from "./model";
import { useOverflow } from "./Header";

function Popover({ label, active, children, width = 260 }: { label: ReactNode; active: boolean; children: (close: () => void) => ReactNode; width?: number }) {
  const [open, setOpen] = useState(false);
  const { ref, right } = useOverflow(open, width);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) {
        e.stopPropagation();
        setOpen(false);
      }
    };
    addEventListener("mousedown", off, true);
    addEventListener("keydown", off, true);
    return () => {
      removeEventListener("mousedown", off, true);
      removeEventListener("keydown", off, true);
    };
  }, [open, ref]);
  return (
    <div className="cw-pop" ref={ref}>
      <button type="button" className={`btn cw-fbtn${active ? " on" : ""}`} aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((o) => !o)}>
        {label}
        <ChevronDown className="chev" />
      </button>
      {open && (
        <div className={`cw-pop-panel${right ? " right" : ""}`} style={{ width }} role="listbox" aria-multiselectable>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Opt({ on, onClick, children, count }: { on: boolean; onClick(): void; children: ReactNode; count?: number }) {
  return (
    <button type="button" role="option" aria-selected={on} className={`cw-opt${on ? " on" : ""}`} onClick={onClick}>
      <span className="ck" aria-hidden>{on && <Check />}</span>
      <span className="lbl">{children}</span>
      {count !== undefined && <span className="cnt">{count.toLocaleString("en-US")}</span>}
    </button>
  );
}

const toggle = <T,>(s: ReadonlySet<T>, v: T): Set<T> => {
  const n = new Set(s);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
};

export interface FilterBarProps {
  f: ViewFilters;
  set(f: ViewFilters): void;
  facets: Facets;
  search: React.RefObject<HTMLInputElement | null>;
  /** Shown changes when filtered ("12 match"). */
  matching: number | null;
}

/** The hue a simulation's dot gets (stable per name). */
export function scenarioHue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

function SearchBox({ f, patch, search }: { f: ViewFilters; patch(p: Partial<ViewFilters>): void; search: FilterBarProps["search"] }) {
  return (
    <label className="cw-search">
      <Search aria-hidden />
      <input
        ref={search}
        className="cw-search-in"
        placeholder="Find a unit, lot, part or person"
        value={f.q}
        onChange={(e) => patch({ q: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (f.q) patch({ q: "" });
            else e.currentTarget.blur();
            e.stopPropagation();
          }
          if (e.key === "Enter" || e.key === "ArrowDown") e.currentTarget.blur();
        }}
        aria-label="Search changes"
        spellCheck={false}
      />
      {f.q ? (
        <button type="button" className="cw-x" aria-label="Clear search" onClick={() => patch({ q: "" })}>
          <X />
        </button>
      ) : (
        <kbd aria-hidden>/</kbd>
      )}
    </label>
  );
}

function RecordMenu({ f, patch, facets }: { f: ViewFilters; patch(p: Partial<ViewFilters>): void; facets: Facets }) {
  const label = f.types.size === 0 ? "Any record" : f.types.size === 1 ? typeDef([...f.types][0]).label : `${f.types.size} kinds of record`;
  return (
    <Popover label={label} active={f.types.size > 0} width={250}>
      {() => (
        <>
          <div className="cw-pop-head">
            Kind of record
            {f.types.size > 0 && (
              <button type="button" className="cw-link" onClick={() => patch({ types: new Set() })}>
                Any
              </button>
            )}
          </div>
          <div className="cw-pop-list">
            {facets.types.length === 0 && <div className="cw-pop-empty">Nothing loaded yet</div>}
            {facets.types.map(([t, n]) => {
              const { icon: I, label: l } = typeDef(t);
              return (
                <Opt key={t} on={f.types.has(t)} count={n} onClick={() => patch({ types: toggle(f.types, t) })}>
                  <I className="ti" aria-hidden /> {l}
                </Opt>
              );
            })}
          </div>
        </>
      )}
    </Popover>
  );
}

function SimMenu({ f, patch, facets }: { f: ViewFilters; patch(p: Partial<ViewFilters>): void; facets: Facets }) {
  return (
    <Popover label={f.scenario ? <span className="cw-scn-pick">{scenarioName(f.scenario, { run: true })}</span> : "Any simulation"} active={f.scenario !== null} width={320}>
      {(close) => (
        <div className="cw-pop-list">
          <Opt on={f.scenario === null} onClick={() => (patch({ scenario: null }), close())}>
            Any simulation
          </Opt>
          {facets.scenarios.length === 0 && <div className="cw-pop-empty">No simulations in these changes</div>}
          {facets.scenarios.map(([s, n]) => (
            <Opt key={s} on={f.scenario === s} count={n} onClick={() => (patch({ scenario: f.scenario === s ? null : s, hideSims: false }), close())}>
              <span className="cw-scn-dot" style={{ "--h": scenarioHue(s) } as CSSProperties} aria-hidden />
              <span title={s}>{scenarioName(s, { run: true })}</span>
            </Opt>
          ))}
        </div>
      )}
    </Popover>
  );
}

export function FilterBar({ f, set, facets, search, matching }: FilterBarProps) {
  const patch = (p: Partial<ViewFilters>) => set({ ...f, ...p });
  const [folded, setFolded] = useState(true);
  const extra = (f.types.size > 0 ? 1 : 0) + (f.scenario ? 1 : 0) + (f.hideSims ? 1 : 0);
  const who = f.who === "sims" ? "agents" : f.who;
  // The numbers count the changes loaded so far, not all of history: a 0 would read as "never", so it
  // shows no number and says so in the hint (choosing it searches all of history).
  const loaded = `in the latest ${facets.total.toLocaleString("en-US")} loaded`;
  const n = (c: number) => (c > 0 ? c : undefined);
  const whoOpts = [
    { value: "all" as Who, label: "Everyone", hint: `Every change (${facets.total.toLocaleString("en-US")} loaded so far)` },
    {
      value: "humans" as Who,
      label: "People",
      count: n(facets.humans),
      hint: facets.humans ? `Changes people made, or had an app or AI agent make for them: ${facets.humans.toLocaleString("en-US")} ${loaded}` : `None ${loaded}; choose People to search all of history`,
    },
    {
      value: "agents" as Who,
      label: "Agents & sims",
      count: n(facets.agents),
      hint: `Apps, agents, simulations and Omega Star itself${facets.agents ? `: ${facets.agents.toLocaleString("en-US")} ${loaded}` : ""}`,
    },
  ];
  const hideRef = useRef<HTMLInputElement>(null);
  return (
    <div className={`cw-filters${folded ? " folded" : ""}`} role="toolbar" aria-label="Filters">
      <SearchBox f={f} patch={patch} search={search} />
      <Segmented label="Who made the change" options={whoOpts} value={who} onChange={(v) => patch({ who: v })} keepZero size="sm" className="cw-who" />
      <button type="button" className={`btn cw-fold${extra ? " on" : ""}`} aria-expanded={!folded} onClick={() => setFolded((x) => !x)}>
        <SlidersHorizontal aria-hidden /> Filters{extra ? ` (${extra})` : ""}
      </button>
      <div className="cw-fx">
        <RecordMenu f={f} patch={patch} facets={facets} />
        <SimMenu f={f} patch={patch} facets={facets} />
        <label className={`cw-hide${f.hideSims ? " on" : ""}`} title="Leave out made-up data: simulations, their scenarios and test data">
          <input ref={hideRef} type="checkbox" checked={f.hideSims} onChange={(e) => patch({ hideSims: e.target.checked, scenario: e.target.checked ? null : f.scenario })} />
          <FlaskConical aria-hidden /> Hide simulated
          {!f.hideSims && facets.sims > 0 && <span className="cnt">{facets.sims.toLocaleString("en-US")}</span>}
        </label>
      </div>
      {/* With nothing matching, the empty state says so once, with the one Clear filters (R1 #44). */}
      {isFiltered(f) && matching !== 0 && (
        <span className="cw-match">
          {matching !== null && <span>{matching.toLocaleString("en-US")} {matching === 1 ? "match" : "matches"}</span>}
          <button type="button" className="btn ghost cw-clear" onClick={() => set({ ...NO_FILTERS })}>
            Clear filters
          </button>
        </span>
      )}
    </div>
  );
}

// ---------- filters ↔ tab params ----------

const list = (s: ReadonlySet<string>) => [...s].sort().join(",");
const setOf = <T extends string>(v: string | undefined, ok?: readonly T[]) => new Set((v ? v.split(",") : []).filter((x) => x && (!ok || (ok as readonly string[]).includes(x))) as T[]);

export function filtersToParams(f: ViewFilters): Record<string, string> {
  return { op: list(f.ops), type: list(f.types), actor: list(f.actors), who: f.who === "all" ? "" : f.who, scenario: f.scenario ?? "", q: f.q, hide: f.hideSims ? "sims" : "" };
}

const WHO = new Set(["humans", "agents", "sims"]);

/** Filters from the tab's params; `hideByDefault` (the last choice) applies when the tab never said. */
export function filtersFromParams(p: Record<string, string> | undefined, hideByDefault = false): ViewFilters {
  if (!p) return { ...NO_FILTERS, hideSims: hideByDefault };
  const who = (WHO.has(p.who) ? p.who : "all") as Who;
  const hideSims = p.hide === undefined ? hideByDefault : p.hide === "sims";
  // `entity=<type>:<uuid>` (record pages): that record's changes and the ones that open it, by id.
  const q = p.q ?? (p.entity?.includes(":") ? p.entity.slice(p.entity.indexOf(":") + 1) : "");
  return { ops: setOf(p.op, CHANGE_OPS), types: setOf(p.type), actors: setOf(p.actor, ACTOR_KINDS), who, scenario: p.scenario || null, q, hideSims };
}

export const HIDE_KEY = "omega.changewatch.hideSims";

export function rememberedHide(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberHide(on: boolean) {
  try {
    localStorage.setItem(HIDE_KEY, on ? "1" : "0");
  } catch {
    // private mode: the tab param still holds it
  }
}
