// The filter bar: search, op toggles, people vs sims, and menus for record type, actor kind and
// scenario, each with live counts. Filtering happens in the window, so it is instant.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { ACTOR_KINDS, CHANGE_OPS, type ActorKind, type ChangeOp } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { isFiltered, NO_FILTERS, type Facets, type ViewFilters, type Who } from "./model";
import { OpChip, scenarioHue } from "./Row";

const ACTOR_WORD: Record<ActorKind, string> = { person: "People", agent: "Agents", sim: "Sims", llm: "Models", system: "Omegastar" };

function Popover({ label, active, children, width = 260 }: { label: ReactNode; active: boolean; children: (close: () => void) => ReactNode; width?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
  }, [open]);
  return (
    <div className="cw-pop" ref={ref}>
      <button type="button" className={`btn cw-fbtn${active ? " on" : ""}`} aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((o) => !o)}>
        {label}
        <ChevronDown className="chev" />
      </button>
      {open && (
        <div className="cw-pop-panel" style={{ width }} role="listbox" aria-multiselectable>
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
      {count !== undefined && <span className="cnt">{count.toLocaleString()}</span>}
    </button>
  );
}

const toggle = <T,>(s: ReadonlySet<T>, v: T): Set<T> => {
  const n = new Set(s);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
};

const OP_WORD: Record<ChangeOp, string> = { add: "Added", edit: "Edited", remove: "Removed", event: "Events" };

export interface FilterBarProps {
  f: ViewFilters;
  set(f: ViewFilters): void;
  facets: Facets;
  search: React.RefObject<HTMLInputElement | null>;
}

export function FilterBar({ f, set, facets, search }: FilterBarProps) {
  const patch = (p: Partial<ViewFilters>) => set({ ...f, ...p });
  const whoOpts: [Who, string, number | null][] = [["all", "All", null], ["humans", "People", facets.humans], ["sims", "Sims", facets.sims]];
  const typeLabel = f.types.size === 0 ? "Record" : f.types.size === 1 ? typeDef([...f.types][0]).label : `${f.types.size} records`;
  const actorLabel = f.actors.size === 0 ? "Actor" : f.actors.size === 1 ? ACTOR_WORD[[...f.actors][0]] : `${f.actors.size} actors`;
  return (
    <div className="cw-filters" role="toolbar" aria-label="Filters">
      <label className="cw-search">
        <Search aria-hidden />
        <input
          ref={search}
          className="cw-search-in"
          placeholder="Search serials, lots, people…"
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
      <div className="cw-ops" role="group" aria-label="Kind of change">
        {CHANGE_OPS.map((op) => (
          <button key={op} type="button" className={`cw-opbtn${f.ops.has(op) ? " on" : ""}`} aria-pressed={f.ops.has(op)} onClick={() => patch({ ops: toggle(f.ops, op) })} title={`${OP_WORD[op]}: ${facets.ops[op].toLocaleString()}`}>
            <OpChip op={op} />
            <span className="cnt">{compact(facets.ops[op])}</span>
          </button>
        ))}
      </div>
      <div className="cw-seg" role="radiogroup" aria-label="Who">
        {whoOpts.map(([v, label, n]) => (
          <button key={v} type="button" role="radio" aria-checked={f.who === v} className={f.who === v ? "on" : ""} onClick={() => patch({ who: v })}>
            {label}
            {n !== null && <span className="cnt">{compact(n)}</span>}
          </button>
        ))}
      </div>
      <Popover label={typeLabel} active={f.types.size > 0} width={250}>
        {() => (
          <>
            <div className="cw-pop-head">
              Record type
              {f.types.size > 0 && (
                <button type="button" className="cw-link" onClick={() => patch({ types: new Set() })}>
                  Any
                </button>
              )}
            </div>
            <div className="cw-pop-list">
              {facets.types.length === 0 && <div className="cw-pop-empty">Nothing yet</div>}
              {facets.types.map(([t, n]) => {
                const { icon: I, label } = typeDef(t);
                return (
                  <Opt key={t} on={f.types.has(t)} count={n} onClick={() => patch({ types: toggle(f.types, t) })}>
                    <I className="ti" aria-hidden /> {label}
                  </Opt>
                );
              })}
            </div>
          </>
        )}
      </Popover>
      <Popover label={actorLabel} active={f.actors.size > 0} width={210}>
        {() => (
          <div className="cw-pop-list">
            {ACTOR_KINDS.map((k) => (
              <Opt key={k} on={f.actors.has(k)} count={facets.actors[k]} onClick={() => patch({ actors: toggle(f.actors, k) })}>
                {ACTOR_WORD[k]}
              </Opt>
            ))}
          </div>
        )}
      </Popover>
      <Popover label={f.scenario ? <span className="cw-scn-pick">{f.scenario}</span> : "Scenario"} active={f.scenario !== null} width={300}>
        {(close) => (
          <div className="cw-pop-list">
            <Opt on={f.scenario === null} onClick={() => (patch({ scenario: null }), close())}>
              Any scenario
            </Opt>
            {facets.scenarios.length === 0 && <div className="cw-pop-empty">No scenario has written yet</div>}
            {facets.scenarios.map(([s, n]) => (
              <Opt key={s} on={f.scenario === s} count={n} onClick={() => (patch({ scenario: f.scenario === s ? null : s }), close())}>
                <span className="cw-scn-dot" style={{ "--h": scenarioHue(s) } as React.CSSProperties} aria-hidden />
                <span className="mono">{s}</span>
              </Opt>
            ))}
          </div>
        )}
      </Popover>
      {isFiltered(f) && (
        <button type="button" className="btn ghost cw-clear" onClick={() => set(NO_FILTERS)}>
          Clear
        </button>
      )}
    </div>
  );
}

function compact(n: number) {
  return n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

// ---------- filters ↔ tab params ----------

const list = (s: ReadonlySet<string>) => [...s].sort().join(",");
const setOf = <T extends string>(v: string | undefined, ok?: readonly T[]) => new Set((v ? v.split(",") : []).filter((x) => x && (!ok || (ok as readonly string[]).includes(x))) as T[]);

export function filtersToParams(f: ViewFilters): Record<string, string> {
  return { op: list(f.ops), type: list(f.types), actor: list(f.actors), who: f.who === "all" ? "" : f.who, scenario: f.scenario ?? "", q: f.q };
}

export function filtersFromParams(p: Record<string, string> | undefined): ViewFilters {
  if (!p) return NO_FILTERS;
  const who = p.who === "humans" || p.who === "sims" ? p.who : "all";
  return { ops: setOf(p.op, CHANGE_OPS), types: setOf(p.type), actors: setOf(p.actor, ACTOR_KINDS), who, scenario: p.scenario || null, q: p.q ?? "" };
}
