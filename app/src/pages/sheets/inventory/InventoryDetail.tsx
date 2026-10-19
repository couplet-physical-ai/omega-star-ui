// The selected part, drawn like its record page: name + status (part number on hover), one Now line
// (how many, and where it's short, with Count), then sections: where it is (each place and batch with
// Adjust), reorder point, recent scans, InvenTree's read-only view and the details. A level below
// zero is never netted away: Now says where to count.

import { useCallback, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useQuery, useRow, useTable, uuidv7, type Location, type OsError, type Page, type Part, type Scan, type StockLevel } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { count, ErrorNote, eventSentence, Facts, quantity, scenarioName, scenarioOf, Segmented, When, type Fact } from "../../../ui/human";
import { Badge, Group, Groups, Row, Section, Sim, toneOf } from "../../../ui/flow";
import { entityPage } from "../live/format";
import { errorKind } from "../live/ErrorCard";
import { TrackingLabel, useActor, useTracking } from "../live/labels";
import { placeName, runOf, runWords } from "../live/places";
import { PanelHead, PanelNow, PanelTitle } from "../live/RecordPanel";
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
  /** The page mixes real and simulated parts: a simulated one says so (otherwise the page's header does). */
  mixedSim?: boolean;
}

type Flash = (text: string, bad?: boolean) => void;

export function InventoryDetail({ row, open, onClose, flash, inventreeOpen, setInventreeOpen, canWrite = true, sheet, mixedSim }: DetailProps) {
  const p = row.part;
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const w = STATE_WORD[row.state];
  return (
    <aside className={"lt-panel inv-panel rp" + (sheet ? " lt-sheet" : "")} aria-label={`Part ${row.name}`}>
      <PanelHead sheet={sheet} onClose={onClose} openLabel="Open part" openTip="The part's own page" onOpen={() => open(entityPage("part", p.id))} />
      <PanelTitle
        title={row.name}
        hint={[p.part_number, traceLede(p)].join(" · ")}
        badges={
          <>
            <Badge tone={toneOf(w.tone)} tip={w.meaning}>
              {w.label}
            </Badge>
            {mixedSim && row.sim && <Sim compact />}
          </>
        }
      />
      <StockNow row={row} canWrite={canWrite} flash={flash} open={open} />
      <WhereItIs row={row} adjusting={adjusting} setAdjusting={canWrite ? setAdjusting : undefined} flash={flash} />
      <ReorderSection part={row.part} reorder={row.reorder} flash={flash} canWrite={canWrite} />
      <RecentScans row={row} />
      <Section title="InvenTree" level={3} open={inventreeOpen} onOpenChange={setInventreeOpen} className="inv-itsec">
        <InvenTreeBody partId={p.id} partNumber={p.part_number} />
      </Section>
      <Section title="Details" level={3} defaultOpen={false} persistKey="inventory.sheet.part.details">
        <Facts facts={partFacts(p, row)} max={20} fill />
      </Section>
    </aside>
  );
}

const traceLede = (p: Part) => (p.trace_level === "none" ? "Not tracked by batch or unit" : `Tracked ${traceLabel(p.trace_level).toLowerCase()}`);

function partFacts(p: Part, row: PartRow): Fact[] {
  const run = runOf(p.part_number);
  const sc = scenarioOf(p);
  return [
    { key: "part_number", label: "Part number", value: p.part_number, tier: "secondary" },
    { label: "Class", value: classLabel(p.part_class), tier: "secondary" },
    { label: "Tracked", value: traceLabel(p.trace_level), tier: "secondary" },
    { label: "Unit", value: unitOf(row) || "Each", tier: "secondary" },
    { label: "Description", value: p.description || null, tier: "secondary", wide: true },
    { label: "Run", value: run ? `${runWords(run)} (${run})` : null, tier: "secondary" },
    { label: "Simulation", value: sc ? scenarioName(sc) : null, tier: "secondary" },
    { label: "NetSuite item", value: p.netsuite_item_id, tier: "secondary" },
    { label: "ID", value: p.id, tier: "secondary" },
  ];
}

/** "12 on hand at 2 places" / "1 on hand · 1 short at Test lab" (with Count), "None on hand", "Never received". */
function StockNow({ row, canWrite, flash, open }: { row: PartRow; canWrite: boolean; flash: Flash; open(page: PageRef): void }) {
  const places = shortPlaces(row.levels);
  const first = places[0];
  const loc = useRow("locations", first?.locationId ?? null);
  const top = row.locations.find((l) => l.qty > 0) ?? null;
  const [counting, setCounting] = useState(false);
  const unit = unitOf(row);
  const held = row.locations.filter((l) => l.qty > 0).length;
  const total = (
    <span className="num" data-testid="inv-total">
      {row.state === "none" ? "—" : quantity(row.onHand, unit)}
    </span>
  );
  if (!first) {
    if (row.state === "none") return <NeverStocked row={row} open={open} />;
    const where = held === 1 && top ? ` at ${placeName(top.location, top.locationId)}` : held > 1 ? ` at ${count(held, "place")}` : "";
    return <PanelNow>{row.onHand > 0 ? <>{total} on hand{where}</> : "None on hand"}</PanelNow>;
  }
  const where = placeName(loc, first.locationId);
  const more = places.length > 1 ? ` and ${count(places.length - 1, "other place")}` : "";
  // The old callout, in full, on hover: what the gap means and what to do.
  const tip = `${shortSentence(first, where, unit, places.length - 1)} ${row.onHand > 0 ? `On record elsewhere: ${quantity(row.onHand, unit)}.` : "Nothing is on record anywhere else."} Count what is there, then save the count.`;
  return (
    <>
      <PanelNow
        tip={tip}
        action={
          canWrite && !counting ? (
            <button type="button" className="btn" aria-label={`Count ${where}`} onClick={() => setCounting(true)}>
              Count
            </button>
          ) : null
        }
      >
        {total} on hand · {quantity(first.short, unit)} short at {where}
        {more}
      </PanelNow>
      {counting && <CountPlace place={first} location={loc} unit={unit} flash={flash} onDone={() => setCounting(false)} />}
    </>
  );
}

/** Never received into a place; "2 expected ›" opens them on Inbound. */
function NeverStocked({ row, open }: { row: PartRow; open(page: PageRef): void }) {
  const lots = useTable("lots");
  const expected = lots.filter((l) => l.part_id === row.part.id && l.status === "expected").length;
  return (
    <PanelNow
      tip="This part has never been received into a place."
      action={
        expected > 0 ? (
          <button type="button" className="btn ghost" onClick={() => open({ kind: "procurement.inbound", params: { q: row.part.part_number, stage: "expected" } })}>
            {count(expected, "batch", { pluralForm: "batches" })} expected
          </button>
        ) : null
      }
    >
      Never received into a place
    </PanelNow>
  );
}

/** Reorder point: one line, its value as a badge with Set / Change; the form (explicit Save) opens under it. */
function ReorderSection({ part, reorder, flash, canWrite }: { part: Part; reorder: number | null; flash: Flash; canWrite: boolean }) {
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
  return (
    <Section
      title="Reorder point"
      level={3}
      collapsible={false}
      className="rp-line"
      badges={
        <Badge plain tip={reorder === null ? "Not set: this part never shows Running low" : `Running low at or under ${quantity(reorder)}`}>
          {reorder === null ? "Not set" : quantity(reorder)}
        </Badge>
      }
      action={
        canWrite && value === null ? (
          <button type="button" className="btn ghost" onClick={() => setValue(reorder === null ? "" : String(reorder))}>
            {reorder === null ? "Set" : "Change"}
          </button>
        ) : null
      }
    >
      {value !== null && (
        <form className="lt-form inv-reorder-form" onSubmit={(e) => (e.preventDefault(), void save())} onKeyDown={(e) => e.key === "Escape" && setValue(null)}>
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
      )}
    </Section>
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
}

/** Each place on one line (its batch / unit on hover, Adjust beside it); a place holding several is a group. */
function WhereItIs({ row, adjusting, setAdjusting, flash }: WhereProps) {
  if (!row.locations.length) return null;
  const unit = unitOf(row);
  const few = row.locations.length <= 3;
  return (
    <Section title="Where it is" count={row.locations.length} level={3} persistKey="inventory.sheet.part.where">
      <Groups label="Where it is" flush>
        {row.locations.map((l) =>
          l.levels.length === 1 ? (
            <LevelLine key={l.locationId} lv={l.levels[0]} place={l} unit={unit} adjusting={adjusting} setAdjusting={setAdjusting} flash={flash} />
          ) : (
            <Group
              key={l.locationId}
              label={placeName(l.location, l.locationId)}
              count={l.levels.length}
              fact={<QtyWords qty={l.qty} unit={unit} />}
              defaultOpen={few || l.qty < 0}
              attention={l.qty < 0 || l.levels.some((x) => Number(x.qty) < 0)}
            >
              {l.levels.map((lv) => (
                <LevelLine key={lv.id} lv={lv} unit={unit} adjusting={adjusting} setAdjusting={setAdjusting} flash={flash} placeName={placeName(l.location, l.locationId)} location={l.location} />
              ))}
            </Group>
          ),
        )}
      </Groups>
    </Section>
  );
}

/** "12" / "1 short" (never "−1": a count below zero is a gap in the records, not negative stock, R1 #20). */
function QtyWords({ qty, unit }: { qty: number; unit: string }) {
  return qty < 0 ? <span className="rp-place-neg">{quantity(-qty, unit)} short</span> : <span className="num">{quantity(qty, unit)}</span>;
}

interface LineProps {
  lv: StockLevel;
  /** A place holding just this level: the line is the place (its batch / unit on hover). */
  place?: LocQty;
  /** Inside a place's group: the line is the batch / unit. */
  placeName?: string;
  location?: Location | null;
  unit: string;
  adjusting: string | null;
  setAdjusting?(id: string | null): void;
  flash: Flash;
}

function LevelLine({ lv, place, placeName: inPlace, location, unit, adjusting, setAdjusting, flash }: LineProps) {
  const t = useTracking(lv.lot_id, lv.serial_id);
  const loc = place?.location ?? location ?? null;
  const where = inPlace ?? placeName(loc, lv.location_id);
  const q = Number(lv.qty);
  if (adjusting === lv.id && setAdjusting)
    return (
      <div className="rp-adjust">
        <AdjustForm level={lv} location={loc} unit={unit} flash={flash} onDone={() => setAdjusting(null)} />
      </div>
    );
  const hint = place ? [t.words, t.code, loc ? locLabel(loc, lv.location_id) : ""].filter(Boolean).join(" · ") : t.code || undefined;
  return (
    <Row
      title={place ? where : t.words}
      hint={hint}
      fact={<QtyWords qty={q} unit={unit} />}
      showActions
      actions={
        setAdjusting ? (
          <button type="button" className="btn ghost" aria-label={`Adjust the count at ${where}`} onClick={() => setAdjusting(lv.id)}>
            <SlidersHorizontal aria-hidden /> Adjust
          </button>
        ) : undefined
      }
    />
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

/** Recent scans, newest first, one line each (the scanned code and who on hover); fetched when opened. */
function RecentScans({ row }: { row: PartRow }) {
  const [nonce, setNonce] = useState(0);
  return (
    <Section title="Recent scans" level={3} persistKey="inventory.sheet.part.scans">
      <ScanList key={nonce} row={row} retry={() => setNonce((n) => n + 1)} />
    </Section>
  );
}

function ScanList({ row, retry }: { row: PartRow; retry(): void }) {
  const { scans, loading, error } = useScans(scanTargets(row));
  const [all, setAll] = useState(false);
  const shown = all ? scans : scans.slice(0, SHOWN);
  if (error && !scans.length)
    return (
      <p className="rp-text" title={error.message}>
        Couldn't load scans.{" "}
        <button type="button" className="lt-link" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (loading) return <p className="rp-text">—</p>;
  if (!scans.length) return <p className="rp-text">No scans yet</p>;
  return (
    <>
      <div className="f-plainrows inv-scans">
        {shown.map((s) => (
          <ScanItem key={s.id} s={s} sim={row.sim} />
        ))}
      </div>
      {scans.length > SHOWN && (
        <button type="button" className="btn ghost inv-more-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${scans.length}`}
        </button>
      )}
    </>
  );
}

function ScanItem({ s, sim }: { s: Scan; sim: boolean }) {
  const loc = useRow("locations", s.location_id);
  const actor = useActor(s.person_id, s.agent_id);
  const device = typeof s.meta?.device === "string" ? s.meta.device : null;
  const text = eventSentence({ action: "scan.recorded", entity_type: "scan", label: s.payload, facts: { scan_kind: s.kind, location_label: loc ? placeName(loc) : null, device }, actor }).text;
  // One line: what happened · when; who and the scanned code on hover.
  const who = actor?.name ? (actor.onBehalfOf ? `${actor.name} for ${actor.onBehalfOf}` : actor.name) : "";
  return <Row title={<span className="inv-scan-text">{text}</span>} fact={<When ts={s.occurred_at} sim={sim} />} hint={[text, who && `by ${who}`, s.payload].filter(Boolean).join(" · ")} />;
}
