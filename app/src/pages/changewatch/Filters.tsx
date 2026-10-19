// Activity's one filter row (the strip's tools): search, and one Filter menu with who (agents & sims),
// the kind of record, the simulation and "Hide simulated". The strip above picks the area or People.
// Counts come from what's loaded; the page also asks the server with the same filters, so a filter
// reaches older history too.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Check, FlaskConical, Search, SlidersHorizontal, X } from "lucide-react";
import { scenarioName } from "../../ui/human";
import { ACTOR_KINDS, CHANGE_OPS } from "../../omega/changewatch/types";
import { isArea, type StageKey } from "./area";
import { typeDef } from "./entities";
import { isFiltered, NO_FILTERS, type Facets, type ViewFilters, type Who } from "./model";
import { useOverflow } from "./Header";

function Popover({ label, active, children, width = 260, className }: { label: ReactNode; active: boolean; children: (close: () => void) => ReactNode; width?: number; className?: string }) {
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
      <button type="button" className={`btn cw-fbtn${active ? " on" : ""}${className ? ` ${className}` : ""}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && (
        <div className={`cw-pop-panel${right ? " right" : ""}`} style={{ width }} role="dialog" aria-label="Filter changes">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Opt({ on, onClick, children, count, radio }: { on: boolean; onClick(): void; children: ReactNode; count?: number; radio?: boolean }) {
  return (
    <button type="button" aria-pressed={on} className={`cw-opt${on ? " on" : ""}${radio ? " radio" : ""}`} onClick={onClick}>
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

export interface FilterToolsProps {
  f: ViewFilters;
  set(f: ViewFilters): void;
  facets: Facets;
  search: React.RefObject<HTMLInputElement | null>;
}

/** The hue a simulation's dot gets (stable per name). */
export function scenarioHue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

function SearchBox({ f, patch, search }: { f: ViewFilters; patch(p: Partial<ViewFilters>): void; search: FilterToolsProps["search"] }) {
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

/** What the Filter menu holds that's set (the strip and search aren't in it). */
export const menuCount = (f: ViewFilters) =>
  (f.types.size > 0 ? 1 : 0) + (f.scenario ? 1 : 0) + (f.hideSims ? 1 : 0) + (f.who === "agents" || f.who === "sims" ? 1 : 0) + (f.ops.size || f.actors.size ? 1 : 0);

function Section({ title, onReset, children }: { title: string; onReset?: () => void; children: ReactNode }) {
  return (
    <div className="cw-pop-sec">
      <div className="cw-pop-head">
        {title}
        {onReset && (
          <button type="button" className="cw-link" onClick={onReset}>
            Any
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

function FilterMenu({ f, patch, facets }: { f: ViewFilters; patch(p: Partial<ViewFilters>): void; facets: Facets }) {
  const n = menuCount(f);
  const machines = f.who === "agents" || f.who === "sims";
  const label = (
    <>
      <SlidersHorizontal aria-hidden /> Filter{n ? <span className="cw-fcount">{n}</span> : null}
    </>
  );
  return (
    <Popover label={label} active={n > 0} width={300} className="cw-filter-btn">
      {() => (
        <div className="cw-pop-body">
          <div className="cw-pop-list">
            <Opt on={machines} count={facets.agents || undefined} onClick={() => patch({ who: machines ? "all" : "agents" })}>
              Only agents &amp; simulations
            </Opt>
            <Opt on={f.hideSims} count={!f.hideSims && facets.sims ? facets.sims : undefined} onClick={() => patch({ hideSims: !f.hideSims, scenario: f.hideSims ? f.scenario : null })}>
              <FlaskConical className="ti" aria-hidden /> Hide simulated
            </Opt>
          </div>
          <Section title="Kind of record" onReset={f.types.size ? () => patch({ types: new Set() }) : undefined}>
            <div className="cw-pop-list scroll">
              {facets.types.length === 0 && <div className="cw-pop-empty">Nothing loaded yet</div>}
              {facets.types.map(([t, c]) => {
                const { icon: I, label: l } = typeDef(t);
                return (
                  <Opt key={t} on={f.types.has(t)} count={c} onClick={() => patch({ types: toggle(f.types, t) })}>
                    <I className="ti" aria-hidden /> {l}
                  </Opt>
                );
              })}
            </div>
          </Section>
          {(facets.scenarios.length > 0 || f.scenario) && (
            <Section title="Simulation" onReset={f.scenario ? () => patch({ scenario: null }) : undefined}>
              <div className="cw-pop-list scroll">
                {facets.scenarios.map(([s, c]) => (
                  <Opt key={s} radio on={f.scenario === s} count={c} onClick={() => patch({ scenario: f.scenario === s ? null : s, hideSims: false })}>
                    <span className="cw-scn-dot" style={{ "--h": scenarioHue(s) } as CSSProperties} aria-hidden />
                    <span title={s}>{scenarioName(s, { run: true })}</span>
                  </Opt>
                ))}
              </div>
            </Section>
          )}
        </div>
      )}
    </Popover>
  );
}

/** The strip's tools: search, Filter, and Clear filters while anything is set. */
export function FilterTools({ f, set, facets, search, end }: FilterToolsProps & { /** Right-aligned at the row's end (the shortcuts button). */ end?: ReactNode }) {
  const patch = (p: Partial<ViewFilters>) => set({ ...f, ...p });
  return (
    <div className="cw-filters" role="toolbar" aria-label="Filters">
      <SearchBox f={f} patch={patch} search={search} />
      <FilterMenu f={f} patch={patch} facets={facets} />
      {isFiltered(f) && (
        <button type="button" className="btn ghost cw-clear" onClick={() => set({ ...NO_FILTERS })}>
          Clear filters
        </button>
      )}
      {end && <span className="cw-filters-end">{end}</span>}
    </div>
  );
}

// ---------- the strip's value ----------

/** The strip's selection: People (who = humans) or an area. */
export const stageOf = (f: ViewFilters): StageKey | null => (f.who === "humans" ? "people" : (f.area ?? null));

/** Picking a stage: People and the areas exclude each other; the menu's "agents & sims" stays with an area. */
export function withStage(f: ViewFilters, k: StageKey | null): ViewFilters {
  if (k === "people") return { ...f, who: "humans", area: null };
  return { ...f, area: k, who: f.who === "humans" ? "all" : f.who };
}

// ---------- filters ↔ tab params ----------

const list = (s: ReadonlySet<string>) => [...s].sort().join(",");
const setOf = <T extends string>(v: string | undefined, ok?: readonly T[]) => new Set((v ? v.split(",") : []).filter((x) => x && (!ok || (ok as readonly string[]).includes(x))) as T[]);

/** `stage=` is the strip (an area or people, §4's deep-link key); `who=` keeps agents / sims only. */
export function filtersToParams(f: ViewFilters): Record<string, string> {
  const stage = stageOf(f) ?? "";
  const who = f.who === "all" || f.who === "humans" ? "" : f.who;
  return { op: list(f.ops), type: list(f.types), actor: list(f.actors), stage, space: "", who, scenario: f.scenario ?? "", q: f.q, hide: f.hideSims ? "sims" : "" };
}

const WHO = new Set(["humans", "agents", "sims"]);

/** Filters from the tab's params; `hideByDefault` (the last choice) applies when the tab never said. */
export function filtersFromParams(p: Record<string, string> | undefined, hideByDefault = false): ViewFilters {
  if (!p) return { ...NO_FILTERS, hideSims: hideByDefault };
  // `stage=people` (and the old `who=humans`) is People; `stage=<area>` an area; `space=<id>` (tools) too, when no stage says.
  const area = isArea(p.stage) ? p.stage : !p.stage && isArea(p.space) ? p.space : null;
  const who = (p.stage === "people" ? "humans" : area && p.who === "humans" ? "all" : WHO.has(p.who) ? p.who : "all") as Who;
  const hideSims = p.hide === undefined ? hideByDefault : p.hide === "sims";
  // `entity=<type>:<uuid>` (record pages): that record's changes and the ones that open it, by id.
  const q = p.q ?? (p.entity?.includes(":") ? p.entity.slice(p.entity.indexOf(":") + 1) : "");
  return { ops: setOf(p.op, CHANGE_OPS), types: setOf(p.type), actors: setOf(p.actor, ACTOR_KINDS), who, scenario: p.scenario || null, q, hideSims, area };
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
