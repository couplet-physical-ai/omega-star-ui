// The selected part: how many, where (per place and batch, each with Adjust), the reorder point,
// recent scans as sentences, and InvenTree's live read-only view beside it. A level below zero
// is never netted away: it gets a "Check count" callout with an Adjust for that place.

import { useCallback, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronRight, ExternalLink, SlidersHorizontal, X } from "lucide-react";
import { useQuery, useRow, useTable, uuidv7, type Location, type OsError, type Page, type Part, type Scan, type StockLevel } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { count, EntityTitle, ErrorNote, eventSentence, Facts, quantity, scenarioName, scenarioOf, Segmented, When, type Fact } from "../../../ui/human";
import { entityPage } from "../live/format";
import { errorKind } from "../live/ErrorCard";
import { ActorWho, TrackingLabel, useActor } from "../live/labels";
import { placeName, runOf } from "../live/places";
import { step, useSteps, type Step } from "../live/steps";
import { adjustMove, classLabel, locLabel, parseQty, shortPlaces, shortSentence, STATE_WORD, traceLabel, unitOf, type LocQty, type PartRow, type ShortPlace } from "./model";
import { InvenTreeBody } from "./InvenTreePanel";
import { currentQty, errorLine, setReorderPoint } from "./omegastar";

interface DetailProps {
  row: PartRow;
  open(page: PageRef): void;
  onClose(): void;
  flash(text: string, bad?: boolean): void;
  inventreeOpen: boolean;
  setInventreeOpen(v: boolean): void;
  /** Writes need a signed-in Omegastar account. */
  canWrite?: boolean;
  /** Below ~900 px the panel is a full sheet with a Back button. */
  sheet?: boolean;
}

type Flash = (text: string, bad?: boolean) => void;

export function InventoryDetail({ row, open, onClose, flash, inventreeOpen, setInventreeOpen, canWrite = true, sheet }: DetailProps) {
  const p = row.part;
  const [adjusting, setAdjusting] = useState<string | null>(null);
  return (
    <aside className={"lt-panel inv-panel" + (sheet ? " lt-sheet" : "")} aria-label={`Part ${p.part_number}`}>
      <div className="lt-panel-head">
        {sheet && (
          <button type="button" className="btn ghost" onClick={onClose}>
            <ArrowLeft aria-hidden /> Back
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn ghost" title="Open the part's own page" onClick={() => open(entityPage("part", p.id))}>
          Open part <ExternalLink aria-hidden />
        </button>
        {!sheet && (
          <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
            <X aria-hidden />
          </button>
        )}
      </div>
      <EntityTitle level={2} kind="part" title={row.name} code={p.part_number} sim={row.sim} scenario={scenarioOf(p)} className="inv-title">
        <p className="inv-lede">{traceLede(p)}</p>
      </EntityTitle>
      <Stats row={row} flash={flash} canWrite={canWrite} />
      <CheckCount row={row} canWrite={canWrite} flash={flash} />
      <WhereItIs row={row} adjusting={adjusting} setAdjusting={canWrite ? setAdjusting : undefined} flash={flash} open={open} />
      <RecentScans row={row} />
      <section className="lt-sec inv-it">
        <button type="button" className="inv-it-toggle" aria-expanded={inventreeOpen} onClick={() => setInventreeOpen(!inventreeOpen)} title="InvenTree's own numbers, read live; read-only here">
          {inventreeOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          <span>InvenTree</span>
        </button>
        {inventreeOpen && <InvenTreeBody partId={p.id} partNumber={p.part_number} />}
      </section>
      <Facts facts={partFacts(p, row)} max={0} moreLabel="More details" className="inv-facts" />
    </aside>
  );
}

const traceLede = (p: Part) => (p.trace_level === "none" ? "Not tracked by batch or unit" : `Tracked ${traceLabel(p.trace_level).toLowerCase()}`);

function partFacts(p: Part, row: PartRow): Fact[] {
  const run = runOf(p.part_number);
  const sc = scenarioOf(p);
  return [
    { key: "part_number", label: "Part number", value: p.part_number, tier: "details" },
    { label: "Class", value: classLabel(p.part_class), tier: "details" },
    { label: "Tracked", value: traceLabel(p.trace_level), tier: "details" },
    { label: "Unit", value: unitOf(row) || "Each", tier: "details" },
    { label: "Description", value: p.description || null, tier: "details", wide: true },
    { label: "Simulation run", value: run || null, tier: "details" },
    { label: "Simulation", value: sc ? scenarioName(sc) : null, tier: "details" },
    { label: "NetSuite item", value: p.netsuite_item_id, tier: "details" },
    { label: "ID", value: p.id, tier: "details" },
  ];
}

function Stats({ row, flash, canWrite }: { row: PartRow; flash: Flash; canWrite: boolean }) {
  const w = STATE_WORD[row.state];
  return (
    <div className="lt-stats inv-stats">
      <div className="lt-stat">
        <span className="eyebrow">On hand</span>
        <span className="lt-big" data-testid="inv-total">
          {row.state === "none" ? "—" : quantity(row.onHand, unitOf(row))}
        </span>
        {row.short > 0 && <span className="inv-short">{quantity(row.short, unitOf(row))} short</span>}
      </div>
      <ReorderStat part={row.part} reorder={row.reorder} flash={flash} canWrite={canWrite} />
      <div className="lt-stat">
        <span className="eyebrow">Status</span>
        <span className={`pill h-status ${w.tone}`} title={w.meaning}>
          <span className="h-dot" aria-hidden />
          {w.label}
        </span>
      </div>
    </div>
  );
}

function ReorderStat({ part, reorder, flash, canWrite }: { part: Part; reorder: number | null; flash: Flash; canWrite: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const n = value === null ? null : parseQty(value);
  const save = async () => {
    if (n === null) return;
    setSaving(true);
    try {
      if (n !== reorder) await setReorderPoint(part, n);
      setValue(null);
      if (n !== reorder) flash(`Reorder point saved: shows Low at or under ${quantity(n)}.`);
    } catch (e) {
      flash(`Couldn't save the reorder point: ${errorLine(e)}`, true);
    } finally {
      setSaving(false);
    }
  };
  if (value === null)
    return (
      <div className="lt-stat">
        <span className="eyebrow">Reorder at</span>
        <span className="inv-reorder">
          <span className="inv-reorder-val">{reorder === null ? "—" : quantity(reorder)}</span>
          {canWrite && (
            <button type="button" className="btn ghost inv-set" onClick={() => setValue(reorder === null ? "" : String(reorder))}>
              {reorder === null ? "Set" : "Change"}
            </button>
          )}
        </span>
        {reorder !== null && <span className="inv-help">Shows Low at or under {quantity(reorder)}</span>}
      </div>
    );
  return (
    <form className="lt-stat inv-reorder-form" onSubmit={(e) => (e.preventDefault(), void save())} onKeyDown={(e) => e.key === "Escape" && setValue(null)}>
      <span className="eyebrow">Reorder at</span>
      <input className="field" autoFocus inputMode="decimal" aria-label="Reorder point" value={value} disabled={saving} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
      <span className="inv-reorder-actions">
        <button type="submit" className="btn primary" disabled={n === null || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn ghost" disabled={saving} onClick={() => setValue(null)}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/**
 * "12 units left Shipping bay D7 without being recorded there." One line for the worst place (its
 * short levels added up, not one level of it), with Count opening a count of exactly that place:
 * each unit Here / Not here, each batch an empty number. Nothing is prefilled.
 */
function CheckCount({ row, canWrite, flash }: { row: PartRow; canWrite: boolean; flash: Flash }) {
  const places = shortPlaces(row.levels);
  const first = places[0];
  const loc = useRow("locations", first?.locationId ?? null);
  const [counting, setCounting] = useState(false);
  if (!first) return null;
  const where = placeName(loc, first.locationId);
  return (
    <>
      <div className="inv-callout" role="note">
        <AlertTriangle aria-hidden />
        <div>
          <b>{shortSentence(first, where, unitOf(row), places.length - 1)}</b>{" "}
          {row.onHand > 0 ? `On record elsewhere: ${quantity(row.onHand, unitOf(row))}.` : "Nothing is on record anywhere else."} Count what is there, then save the count.
        </div>
        {canWrite && !counting && (
          <button type="button" className="btn" onClick={() => setCounting(true)}>
            Count {where}
          </button>
        )}
      </div>
      {counting && <CountPlace place={first} location={loc} unit={unitOf(row)} flash={flash} onDone={() => setCounting(false)} />}
    </>
  );
}

type Answer = "" | "here" | "gone";

/** A form that opens below the fold scrolls itself into view once (R1 #38). */
function useScrollIn() {
  const done = useRef(false);
  return useCallback((el: HTMLElement | null) => {
    if (!el || done.current) return;
    done.current = true;
    el.scrollIntoView?.({ block: "nearest" });
  }, []);
}

/** Count one place's short levels at once: a unit is Here (1) or Not here (0); a batch takes a number. */
function CountPlace({ place, location, unit, flash, onDone }: { place: ShortPlace; location: Location | null; unit: string; flash: Flash; onDone(): void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("cycle count");
  const steps = useSteps();
  const scrollIn = useScrollIn();
  const where = placeName(location, place.locationId);
  const target = (l: StockLevel): number | null => (l.serial_id ? (answers[l.id] === "here" ? 1 : answers[l.id] === "gone" ? 0 : null) : parseQty(qtys[l.id] ?? ""));
  const answered = place.levels.filter((l) => target(l) !== null);
  const all = (a: Answer) => setAnswers(Object.fromEntries(place.levels.filter((l) => l.serial_id).map((l) => [l.id, a])));
  const save = async () => {
    const list: Step[] = [];
    for (const l of answered) {
      const to = target(l)!;
      const before = await currentQty(l).catch(() => Number(l.qty));
      const move = adjustMove({ ...l, qty: before }, to, uuidv7(), reason);
      if (move) list.push(step("POST", "/stock-moves", move, { type: "stock_levels", row: { ...l, qty: to, updated_at: new Date().toISOString() } }));
    }
    if (list.length && !(await steps.run(list))) return;
    flash(`Saved ${count(answered.length, "count")} at ${where}.`);
    onDone();
  };
  return (
    <form
      className="lt-form inv-count-place"
      aria-label={`Count at ${where}`}
      ref={scrollIn}
      onSubmit={(e) => (e.preventDefault(), void save())}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <div className="inv-form-title">Count at {where}</div>
      {place.units > 1 && (
        <p className="inv-help">
          Is each unit at {where}? Mark the ones you find; the rest stay as they are.{" "}
          <button type="button" className="lt-link" onClick={() => all("here")}>
            All here
          </button>{" "}
          ·{" "}
          <button type="button" className="lt-link" onClick={() => all("gone")}>
            None here
          </button>
        </p>
      )}
      <ul className="lt-list inv-count-list">
        {place.levels.map((l) => (
          <li key={l.id} className="inv-level">
            <span className="grow">
              <TrackingLabel lotId={l.lot_id} serialId={l.serial_id} />
            </span>
            {l.serial_id ? (
              <Segmented<Answer>
                size="sm"
                label="Is it here?"
                value={answers[l.id] ?? ""}
                onChange={(v) => setAnswers((a) => ({ ...a, [l.id]: a[l.id] === v ? "" : v }))}
                options={[
                  { value: "here", label: "Here" },
                  { value: "gone", label: "Not here" },
                ]}
              />
            ) : (
              <input className="field inv-count-qty" inputMode="decimal" aria-label="Counted quantity" placeholder={unit ? `Counted (${unit})` : "Counted"} value={qtys[l.id] ?? ""} onChange={(e) => setQtys((q) => ({ ...q, [l.id]: e.target.value }))} />
            )}
          </li>
        ))}
      </ul>
      <label>
        Reason
        <select className="field" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          {REASONS.filter((r) => r.value).map((r) => (
            <option key={r.label} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <span className="delta" aria-live="polite">
        {answered.length ? `${answered.length} of ${place.levels.length} counted` : place.units ? "Mark each unit you checked." : "Enter what you counted, 0 or more."}
      </span>
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onDone())} />}
      <div className="actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!answered.length || steps.pending}>
          {steps.pending ? "Saving…" : answered.length > 1 ? `Save ${answered.length} counts` : "Save count"}
        </button>
      </div>
    </form>
  );
}

interface WhereProps {
  row: PartRow;
  adjusting: string | null;
  setAdjusting?(id: string | null): void;
  flash: Flash;
  open(page: PageRef): void;
}

function WhereItIs({ row, adjusting, setAdjusting, flash, open }: WhereProps) {
  if (!row.locations.length) return <NotStocked row={row} open={open} />;
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">Where it is</span>
        <span className="spacer" />
        <span className="muted">{count(row.locations.length, "place")}</span>
      </div>
      <ul className="lt-list">
        {row.locations.map((l) => (
          <PlaceLevels key={l.locationId} l={l} unit={unitOf(row)} adjusting={adjusting} setAdjusting={setAdjusting} flash={flash} />
        ))}
      </ul>
    </section>
  );
}

function NotStocked({ row, open }: { row: PartRow; open(page: PageRef): void }) {
  const lots = useTable("lots");
  const expected = lots.filter((l) => l.part_id === row.part.id && l.status === "expected").length;
  return (
    <section className="lt-sec">
      <p className="lt-none">
        <b>{row.state === "none" ? "Not stocked." : "Out of stock."}</b> {row.state === "none" ? "This part has never been received into a place." : "Nothing of it is on hand anywhere."}
      </p>
      {expected > 0 && (
        <button type="button" className="lt-link" onClick={() => open({ kind: "procurement.inbound", params: { q: row.part.part_number, stage: "expected" } })}>
          {count(expected, "batch", { pluralForm: "batches" })} expected on Inbound →
        </button>
      )}
    </section>
  );
}

interface LevelsProps {
  l: LocQty;
  unit: string;
  adjusting: string | null;
  setAdjusting?(id: string | null): void;
  flash: Flash;
}

function PlaceLevels({ l, unit, adjusting, setAdjusting, flash }: LevelsProps) {
  const name = placeName(l.location, l.locationId);
  return (
    <>
      <li className="inv-loc-head">
        <span className="grow" title={locLabel(l.location, l.locationId)}>
          <b>{name}</b>
        </span>
        {l.qty < 0 && <span className="pill h-status warn">Check count</span>}
        {/* "1 short", never "−1": a count below zero is a gap in the records, not negative stock (R1 #20). */}
        <span className={"num" + (l.qty < 0 ? " inv-neg" : "")}>{l.qty < 0 ? `${quantity(-l.qty, unit)} short` : quantity(l.qty, unit)}</span>
      </li>
      {l.levels.map((lv) =>
        adjusting === lv.id && setAdjusting ? (
          <li key={lv.id} className="inv-adjust-li">
            <AdjustForm level={lv} location={l.location} unit={unit} flash={flash} onDone={() => setAdjusting(null)} />
          </li>
        ) : (
          <li key={lv.id} className="inv-level">
            <span className="grow">
              <TrackingLabel lotId={lv.lot_id} serialId={lv.serial_id} />
            </span>
            <span className={"num" + (Number(lv.qty) < 0 ? " inv-neg" : Number(lv.qty) === 0 ? " inv-zero" : "")}>{Number(lv.qty) < 0 ? `${quantity(-Number(lv.qty), unit)} short` : quantity(Number(lv.qty), unit)}</span>
            {setAdjusting && (
              <button type="button" className="btn inv-adj-btn" aria-label={`Adjust the count at ${name}`} onClick={() => setAdjusting(lv.id)}>
                <SlidersHorizontal aria-hidden /> Adjust
              </button>
            )}
          </li>
        ),
      )}
    </>
  );
}

const REASONS = [
  { value: "cycle count", label: "Cycle count" },
  { value: "damaged", label: "Damaged" },
  { value: "found", label: "Found" },
  { value: "", label: "Other…" },
];

const change = (from: number, to: number, unit: string) => {
  const d = Math.round((to - from) * 1000) / 1000;
  if (d === 0) return "no change";
  return d > 0 ? `adds ${quantity(d, unit)}` : `removes ${quantity(-d, unit)}`;
};

interface AdjustProps {
  level: StockLevel;
  location: Location | null;
  unit: string;
  flash: Flash;
  onDone(): void;
}

function AdjustForm({ level, location, unit, flash, onDone }: AdjustProps) {
  // A level below zero is never a count to start from: the field starts empty (R1 #2).
  const [value, setValue] = useState(Number(level.qty) < 0 ? "" : String(level.qty));
  const scrollIn = useScrollIn();
  const [reason, setReason] = useState("cycle count");
  const [other, setOther] = useState("");
  const steps = useSteps();
  const target = parseQty(value);
  const from = Number(level.qty);
  const reference = (reason || other).trim() || null;

  // The move is from Omegastar's quantity now: someone may have moved stock since the page drew it.
  const apply = async () => {
    if (target === null) return;
    const before = await currentQty(level).catch(() => from);
    const move = adjustMove({ ...level, qty: before }, target, uuidv7(), reference);
    if (!move) return onDone();
    const optimistic = { type: "stock_levels" as const, row: { ...level, qty: target, updated_at: new Date().toISOString() } };
    if (!(await steps.run([step("POST", "/stock-moves", move, optimistic)]))) return;
    if (before !== from) flash(`Someone changed this to ${quantity(before, unit)} since you opened it. Your count of ${quantity(target, unit)} was saved (${change(before, target, unit)}).`);
    onDone();
  };

  return (
    <form
      className="lt-form"
      aria-label={`Count at ${placeName(location, level.location_id)}`}
      ref={scrollIn}
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <div className="inv-form-title">
        Count at {placeName(location, level.location_id)} · <TrackingLabel lotId={level.lot_id} serialId={level.serial_id} />
      </div>
      <div className="row">
        <label>
          Counted quantity
          <input className="field" autoFocus inputMode="decimal" aria-label="Counted quantity" value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <label>
          Reason
          <select className="field" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r.label} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!reason && <input className="field" aria-label="Other reason" placeholder="What happened" value={other} onChange={(e) => setOther(e.target.value)} />}
      <span className="delta" aria-live="polite">
        {target === null ? (
          "Enter a number, 0 or more."
        ) : (
          <>
            <b>
              {quantity(from, unit)} → {quantity(target, unit)}
            </b>{" "}
            ({change(from, target, unit)})
          </>
        )}
      </span>
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onDone())} />}
      <div className="actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={target === null || steps.pending}>
          {steps.pending ? "Saving…" : "Save count"}
        </button>
      </div>
    </form>
  );
}

/** What happened and what to do, in words; the server's message and status · code under Details. */
export function writeErrorText(error: OsError): { title: string; body: string } {
  const msg = error.message ? `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`.replace(/([.!?])\.$/, "$1") : "";
  switch (errorKind(error)) {
    case "network":
      return { title: "Couldn't reach Omega Star.", body: "Nothing was saved. Check the connection, then try again." };
    case "signin":
      return { title: "Your Omega Star sign-in has expired.", body: "Sign in again, then try again." };
    case "forbidden":
      return { title: "This account can't make this change.", body: "Ask an Omega Star admin for access." };
    case "conflict":
      return { title: "Someone changed this at the same time.", body: "Reload it and try again." };
    case "rejected":
      return { title: "Omega Star didn't accept this.", body: msg };
    default:
      return { title: "Couldn't save.", body: msg || "Try again." };
  }
}

export function WriteError({ error, onRetry }: { error: OsError; onRetry(): void }) {
  const t = writeErrorText(error);
  const tag = [error.status || "", error.code ?? ""].filter(Boolean).join(" · ");
  return (
    <ErrorNote
      className="lt-write-error"
      title={t.title}
      detail={[t.body.includes(error.message) ? "" : error.message, tag, error.hint].filter(Boolean).join(" · ") || undefined}
      action={
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      }
    >
      {t.body}
    </ErrorNote>
  );
}

// ---------- recent scans ----------

interface ScanTarget {
  id: string;
  kind: "part" | "lot" | "serial";
}

const MAX_TARGETS = 4;
const SHOWN = 3;

/** The part itself plus its most recently moved lots / serials. */
function scanTargets(row: PartRow): ScanTarget[] {
  const out: ScanTarget[] = [{ id: row.part.id, kind: "part" }];
  const seen = new Set<string>();
  const levels = [...row.levels].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  for (const l of levels) {
    const t: ScanTarget = l.serial_id ? { id: l.serial_id, kind: "serial" } : { id: l.lot_id ?? "", kind: "lot" };
    if (!t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    if (out.length >= MAX_TARGETS) break;
  }
  return out;
}

const SLOTS = [0, 1, 2, 3] as const;

function useScans(targets: ScanTarget[]) {
  // A fixed number of query slots keeps the hook order stable.
  const results = SLOTS.map((i) => {
    const t = targets[i];
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useQuery<Page<Scan>>(t ? "/scans" : null, t ? { entity_id: t.id, limit: 5 } : undefined, { maxAgeMs: 30_000 });
  });
  const scans = results.flatMap((r) => r.data?.items ?? []);
  scans.sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  const loading = results.some((r) => r.loading) && !scans.length;
  const error = results.find((r) => r.error)?.error ?? null;
  return { scans: dedupe(scans).slice(0, 8), loading, error };
}

const dedupe = (scans: Scan[]) => [...new Map(scans.map((s) => [s.id, s])).values()];

/** Retry remounts the list: its queries start over. */
function RecentScans({ row }: { row: PartRow }) {
  const [nonce, setNonce] = useState(0);
  return <ScanList key={nonce} row={row} retry={() => setNonce((n) => n + 1)} />;
}

function ScanList({ row, retry }: { row: PartRow; retry(): void }) {
  const { scans, loading, error } = useScans(scanTargets(row));
  const [all, setAll] = useState(false);
  const shown = all ? scans : scans.slice(0, SHOWN);
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">Recent scans</span>
        <span className="spacer" />
        {loading && <span className="muted">Loading…</span>}
      </div>
      {error && !scans.length ? (
        <p className="lt-none" title={error.message}>
          Couldn't load scans.{" "}
          <button type="button" className="lt-link" onClick={retry}>
            Retry
          </button>
        </p>
      ) : null}
      {!loading && !error && !scans.length ? <p className="lt-none">No scans of this part or its batches yet.</p> : null}
      {shown.length > 0 && (
        <ul className="lt-list inv-scans">
          {shown.map((s) => (
            <ScanItem key={s.id} s={s} sim={row.sim} />
          ))}
        </ul>
      )}
      {scans.length > SHOWN && (
        <button type="button" className="lt-link inv-more-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${scans.length}`}
        </button>
      )}
    </section>
  );
}

function ScanItem({ s, sim }: { s: Scan; sim: boolean }) {
  const loc = useRow("locations", s.location_id);
  const actor = useActor(s.person_id, s.agent_id);
  const device = typeof s.meta?.device === "string" ? s.meta.device : null;
  const text = eventSentence({ action: "scan.recorded", entity_type: "scan", label: s.payload, facts: { scan_kind: s.kind, location_label: loc ? placeName(loc) : null, device }, actor }).text;
  return (
    <li className="inv-scan" title={s.payload}>
      <span className="inv-scan-text">{text}</span>
      <span className="inv-scan-meta">
        <ActorWho personId={s.person_id} agentId={s.agent_id} compact /> <When ts={s.occurred_at} sim={sim} />
      </span>
    </li>
  );
}
