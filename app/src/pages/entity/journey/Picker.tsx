// Finding a P3: the "P3 units" list (no serial open; search, stage chips with true counts, the units
// grouped by life stage, Show more), the "Change unit" popover in a journey's header, and not-found.

import { ChevronsUpDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Empty, GroupedList, PageHeader, type GroupDef } from "../../../ui/flow";
import { ErrorNote, explainCode, NoMatches, Problem, Segmented, SimBadge, Status, statusWord, unitName } from "../../../ui/human";
import { unitLabeller } from "../parts";
import { resolveSerial, useUnits, type Candidate, type SimFilter, type UnitFilter } from "./data";
import type { JourneyUnitRow } from "./types";
import { place, siteWords, slotWords, unitTitle } from "./words";

/** The journey statuses in lifecycle order (the picker's chips). */
export const STAGES = ["planned", "in_build", "built", "tested", "in_transit", "in_deployment", "installed", "operating"] as const;
const FACTORY = new Set(["planned", "in_build", "built", "tested"]);

/** Where a unit is, in a few words: its site and slot, its last place, or the factory. */
export function rowWhere(r: JourneyUnitRow): string {
  if (r.site_code || r.site_name) return [siteWords(r.site_code, r.site_name), slotWords(r.slot_code)].filter(Boolean).join(" · ");
  const p = place(r.place)?.name;
  if (p) return p;
  if (FACTORY.has(r.journey_status)) return "Factory";
  if (r.journey_status === "in_transit" || r.journey_status === "shipped") return "On the road";
  // An older server sends no place: the stage still says which side of the road it is on.
  if (["in_deployment", "installed", "operating"].includes(r.journey_status)) return "At its site";
  return "—";
}

export function UnitPicker({ params, setParams, pick }: { params: Record<string, string>; setParams(p: Record<string, string>): void; pick(serial: string): void }) {
  const f: UnitFilter = { status: params.stage ?? "", q: params.q ?? "", sim: (params.sim ?? "") as SimFilter };
  const [text, setText] = useState(f.q);
  const u = useUnits(f);
  useEffect(() => {
    const t = setTimeout(() => text !== f.q && setParams({ q: text }), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    if (!q) return;
    if (u.rows.length === 1 && f.q === q) return pick(u.rows[0].serial_no);
    const r = await resolveSerial(q).catch(() => null);
    if (r?.exact) pick(r.exact.code);
    else setParams({ q });
  };
  const all = Object.values(u.counts).reduce((a, b) => a + b, 0);
  const plus = u.approx ? "+" : "";
  // An older server's counts are lower bounds: "12+" in the label, no exact count.
  const opt = (value: string, label: string, hint?: string) =>
    plus && u.counts[value] ? { value, label: <>{label}<span className="h-seg-n">{u.counts[value]}+</span></>, hint } : { value, label, hint, count: value ? (u.counts[value] ?? 0) : undefined };
  const extra = Object.keys(u.counts).filter((s) => !(STAGES as readonly string[]).includes(s));
  const options = [
    plus ? { value: "", label: <>All<span className="h-seg-n">{all}+</span></> } : { value: "", label: "All", count: all },
    ...[...STAGES, ...extra].map((s) => opt(s, statusWord("serial", s).label, statusWord("serial", s).meaning || undefined)),
  ];
  return (
    <div className="jr-picker">
      <PageHeader title="P3 units" tip="Every P3 from the factory floor to a working site, by where it is in its life. Pick one to see its whole journey." />
      <div className="jr-pick-bar">
        <form role="search" className="jr-search" onSubmit={(e) => void submit(e)}>
          <Search size={14} aria-hidden />
          <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a P3 — serial, site or slot" aria-label="Find a P3" />
        </form>
        <label className="jr-toggle">
          <input type="checkbox" checked={f.sim === "hide"} onChange={(e) => setParams({ sim: e.target.checked ? "hide" : "" })} /> Hide simulated
        </label>
      </div>
      <Segmented className="jr-stages" label="Stage" keepZero options={options} value={f.status} onChange={(stage) => setParams({ stage })} />
      {u.error ? <Problem error={u.error} what="the P3 units" onRetry={u.retry} /> : <UnitList u={u} f={f} pick={pick} clear={() => (setText(""), setParams({ q: "", stage: "", sim: "" }))} stage={(stage) => setParams({ stage })} />}
    </div>
  );
}

/** Groups open by default: units being built (where the line's attention is), or the only stage shown. */
const OPEN = new Set(["in_build"]);

/** The loaded units by life stage, in lifecycle order; one line each: name · where · Sim. */
export function unitGroups(rows: readonly JourneyUnitRow[], counts: Record<string, number>, filtered: boolean): GroupDef[] {
  const by = new Map<string, JourneyUnitRow[]>();
  for (const r of rows) by.set(r.journey_status, [...(by.get(r.journey_status) ?? []), r]);
  const name = unitLabeller(rows.map((r) => r.serial_no));
  for (const k of Object.keys(counts)) if (counts[k] > 0 && !by.has(k)) by.set(k, []);
  const order = [...STAGES, ...[...by.keys()].filter((k) => !(STAGES as readonly string[]).includes(k))];
  return order.filter((k) => by.has(k)).map((k) => ({
    key: k,
    label: statusWord("serial", k).label,
    count: Math.max(counts[k] ?? 0, by.get(k)!.length),
    open: filtered || OPEN.has(k),
    rows: by.get(k)!.map((r) => ({
      key: r.serial_id,
      title: explainCode(r.serial_no)?.kind === "serial" ? name(r.serial_no) : unitTitle(r.serial_no, r.part_name),
      fact: rowWhere(r) === "—" ? undefined : rowWhere(r),
      hint: r.serial_no,
      sim: r.simulated,
      onOpen: () => {},
    })),
  }));
}

function UnitList({ u, f, pick, clear, stage }: { u: ReturnType<typeof useUnits>; f: UnitFilter; pick(serial: string): void; clear(): void; stage(k: string): void }) {
  if (!u.rows.length) {
    if (u.loading) return <div className="ent-loading" aria-busy="true" />;
    if (f.q || f.sim) return <NoMatches what="No P3 units" onClear={clear} />;
    return <Empty>{f.status ? "No units at this stage" : "No P3 units yet"}</Empty>;
  }
  const shown = f.status ? (u.counts[f.status] ?? u.total) : u.total;
  const bySerial = new Map(u.rows.map((r) => [r.serial_id, r.serial_no]));
  // The list is paged across stages: a group with units not loaded yet opens its stage to read them all.
  const more = (g: GroupDef) => (!f.status && g.rows.length < (g.count ?? 0) ? <button type="button" className="btn ghost jr-group-more" onClick={() => stage(g.key)}>Show all {g.count}</button> : undefined);
  const groups = unitGroups(u.rows, u.counts, !!f.status || !!f.q).map((g) => ({ ...g, content: more(g), rows: g.rows.map((r) => ({ ...r, onOpen: () => pick(bySerial.get(r.key)!) })) }));
  return (
    <>
      <GroupedList groups={groups} persistKey="mfg.journey.units" label="P3 units" />
      <div className="jr-pick-foot">
        <span className="muted">Showing {u.rows.length} of {shown}{u.approx ? "+" : ""}</span>
        {u.more && <button type="button" className="btn" disabled={u.loading} onClick={u.loadMore}>Show more</button>}
      </div>
    </>
  );
}

// ---------- change unit ----------

export function ChangeUnit({ current, pick, browse }: { current: string; pick(serial: string): void; browse(): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return (
    <div className="jr-change" ref={box}>
      <button type="button" className="btn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <ChevronsUpDown aria-hidden /> Change unit
      </button>
      {open && <ChangePanel current={current} pick={(s) => (setOpen(false), pick(s))} browse={() => (setOpen(false), browse())} close={() => setOpen(false)} />}
    </div>
  );
}

function ChangePanel({ current, pick, browse, close }: { current: string; pick(serial: string): void; browse(): void; close(): void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 200);
    return () => clearTimeout(t);
  }, [text]);
  const u = useUnits({ status: "", q, sim: "" });
  // The open unit first, marked "This unit" (it may not be among the first rows); names say their run when two match.
  const mine = useUnits({ status: "", q: current, sim: "" }).rows.find((r) => r.serial_no === current);
  const rows = (q || !mine ? u.rows : [mine, ...u.rows.filter((r) => r.serial_no !== current)]).slice(0, 8);
  const name = unitLabeller(rows.map((r) => r.serial_no));
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") return close();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(rows.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (rows[active] && q === text) return pick(rows[active].serial_no);
    const r = await resolveSerial(text).catch(() => null);
    if (r?.exact) pick(r.exact.code);
    else setQ(text);
  };
  return (
    <div className="jr-change-panel" role="dialog" aria-label="Change unit">
      <form onSubmit={(e) => void submit(e)}>
        <input
          className="input" autoFocus value={text} onChange={(e) => (setText(e.target.value), setActive(0))} onKeyDown={key} placeholder="Find a P3 — serial, site or slot"
          role="combobox" aria-expanded aria-controls={`${id}-list`} aria-activedescendant={rows[active] ? `${id}-${active}` : undefined} aria-label="Find a P3"
        />
      </form>
      <ul id={`${id}-list`} role="listbox" aria-label="P3 units" className="jr-change-list">
        {rows.map((r, i) => (
          <li
            key={r.serial_id} id={`${id}-${i}`} role="option" aria-selected={i === active} aria-current={r.serial_no === current ? "true" : undefined}
            className={`${i === active ? "active" : ""}${r.serial_no === current ? " is-selected" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => pick(r.serial_no)}
          >
            <span className="jr-change-name">
              {explainCode(r.serial_no)?.kind === "serial" ? name(r.serial_no) : unitTitle(r.serial_no, r.part_name)}
              {r.serial_no === current && <span className="jr-this">This unit</span>}
              {r.simulated && <SimBadge compact scenario={r.scenario} />}
            </span>
            <span className="jr-change-where" title={r.serial_no}>{rowWhere(r) !== "—" ? rowWhere(r) : ""}</span>
            <Status entity="serial" value={r.journey_status} />
          </li>
        ))}
        {!rows.length && !u.loading && <li className="jr-change-empty">No P3 matches “{q}”.</li>}
      </ul>
      <button type="button" className="btn ghost jr-change-all" onClick={browse}>Browse all P3 units</button>
    </div>
  );
}

// ---------- not found ----------

export function NotFound({ serial, pick, browse }: { serial: string; pick(serial: string): void; browse(): void }) {
  const [c, setC] = useState<Candidate[] | null>(null);
  useEffect(() => {
    let live = true;
    resolveSerial(serial).then((r) => live && setC(r.candidates), () => live && setC([]));
    return () => void (live = false);
  }, [serial]);
  return (
    <ErrorNote title={<>We couldn’t find a P3 called “{serial}”.</>} action={<button type="button" className="btn" onClick={browse}>Browse all P3 units</button>}>
      {c && c.length > 0 && (
        <span className="jr-maybe">
          Did you mean{" "}
          {c.map((x, i) => (
            <span key={x.id}>
              {i > 0 && (i === c.length - 1 ? " or " : ", ")}
              <button type="button" className="jr-link" onClick={() => pick(x.code)}>{unitName(x.code, { distinct: true })}</button> <span className="jr-code">({x.code})</span>
            </span>
          ))}
          ?
        </span>
      )}
    </ErrorNote>
  );
}
