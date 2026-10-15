// The selected part: stock per location and lot/serial with Adjust (a stock move), its latest
// scans, and a separate InvenTree (live, read-only) panel shown beside Omegastar's numbers.

import { useState } from "react";
import { ChevronDown, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import { useQuery, useRow, uuidv7, type Location, type OsError, type Page, type Scan, type StockLevel } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { entityPage, fmtQty, fmtStamp, relTime } from "../live/format";
import { Tracking, Who } from "../live/labels";
import { step, useSteps } from "../live/steps";
import { adjustMove, locLabel, parseQty, type LocQty, type PartRow } from "./model";
import { InvenTreeBody } from "./InvenTreePanel";

const STATUS_PILL = { OK: "ok", Low: "warn", Out: "bad" } as const;

interface DetailProps {
  row: PartRow;
  open(page: PageRef): void;
  onClose(): void;
  inventreeOpen: boolean;
  setInventreeOpen(v: boolean): void;
}

export function InventoryDetail({ row, open, onClose, inventreeOpen, setInventreeOpen }: DetailProps) {
  const p = row.part;
  return (
    <aside className="lt-panel inv-panel" aria-label={`Part ${p.part_number}`}>
      <div className="lt-panel-head">
        <button type="button" className="lt-link mono" title="Open the part" onClick={() => open(entityPage("part", p.id))}>
          {p.part_number}
        </button>
        <span className="pill">{p.part_class}</span>
        <span className="pill" title="Trace level">
          {p.trace_level === "lot_serial" ? "lot + serial" : p.trace_level}
        </span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2>{p.name}</h2>
      {p.description && <p className="sub">{p.description}</p>}
      <div className="lt-stats">
        <div className="lt-stat">
          <span className="eyebrow">On hand</span>
          <span className="lt-big" data-testid="inv-total">
            {fmtQty(row.qty)}
            <small>{row.uom}</small>
          </span>
        </div>
        <div className="lt-stat">
          <span className="eyebrow">Reorder pt</span>
          <span>{row.reorder === null ? "—" : fmtQty(row.reorder)}</span>
        </div>
        <div className="lt-stat">
          <span className="eyebrow">Status</span>
          <span className={`pill ${STATUS_PILL[row.status]}`}>{row.status}</span>
        </div>
      </div>
      <StockByLocation row={row} />
      <LatestScans row={row} />
      <section className="lt-sec inv-it">
        <button type="button" className="inv-it-toggle" aria-expanded={inventreeOpen} onClick={() => setInventreeOpen(!inventreeOpen)}>
          {inventreeOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          <span>InvenTree</span>
          <span className="muted">live, read-only</span>
        </button>
        {inventreeOpen && <InvenTreeBody partId={p.id} partNumber={p.part_number} />}
      </section>
    </aside>
  );
}

function StockByLocation({ row }: { row: PartRow }) {
  const [adjusting, setAdjusting] = useState<string | null>(null);
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">Omegastar stock by location</span>
        <span className="spacer" />
        <span className="muted">{row.locations.length} locations</span>
      </div>
      {row.locations.length === 0 ? (
        <p className="lt-none">No stock recorded for this part. Stock appears once a lot or serial is received into a location.</p>
      ) : (
        <ul className="lt-list">
          {row.locations.map((l) => (
            <LocationLevels key={l.locationId} l={l} uom={row.uom} adjusting={adjusting} setAdjusting={setAdjusting} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LocationLevels({ l, uom, adjusting, setAdjusting }: { l: LocQty; uom: string; adjusting: string | null; setAdjusting(id: string | null): void }) {
  return (
    <>
      <li className="inv-loc-head">
        <span className="grow" title={l.location?.name}>
          <b className="mono">{locLabel(l.location, l.locationId)}</b> <span className="muted">{l.location?.name}</span>
        </span>
        <span className="num">{fmtQty(l.qty)}</span>
      </li>
      {l.levels.map((lv) =>
        adjusting === lv.id ? (
          <li key={lv.id} className="inv-adjust-li">
            <AdjustForm level={lv} location={l.location} uom={uom} onDone={() => setAdjusting(null)} />
          </li>
        ) : (
          <li key={lv.id} className="inv-level">
            <span className="grow">
              <Tracking lotId={lv.lot_id} serialId={lv.serial_id} />
            </span>
            <span className={"num" + (Number(lv.qty) <= 0 ? " inv-zero" : "")}>{fmtQty(Number(lv.qty))}</span>
            <button type="button" className="btn ghost inv-adj-btn" title="Adjust this quantity (records an adjust stock move)" onClick={() => setAdjusting(lv.id)}>
              <SlidersHorizontal aria-hidden /> Adjust
            </button>
          </li>
        ),
      )}
    </>
  );
}

function AdjustForm({ level, location, uom, onDone }: { level: StockLevel; location: Location | null; uom: string; onDone(): void }) {
  const [value, setValue] = useState(String(level.qty));
  const [reason, setReason] = useState("cycle count");
  const steps = useSteps();
  const target = parseQty(value);
  const delta = target === null ? null : Math.round((target - Number(level.qty)) * 1000) / 1000;

  const apply = async () => {
    if (target === null) return;
    const move = adjustMove(level, target, uuidv7(), reason.trim() || null);
    if (!move) return onDone();
    const optimistic = { type: "stock_levels" as const, row: { ...level, qty: target, updated_at: new Date().toISOString() } };
    if (await steps.run([step("POST", "/stock-moves", move, optimistic)])) onDone();
  };

  return (
    <form
      className="lt-form"
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <div className="row">
        <label>
          New quantity ({uom})
          <input className="field" autoFocus inputMode="decimal" aria-label="New quantity" value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <label>
          Reason
          <input className="field" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <span className="delta">
        {target === null ? "Enter a number ≥ 0." : <>Adjust move at {locLabel(location, level.location_id)}: <b>{delta! > 0 ? `+${fmtQty(delta)}` : fmtQty(delta)}</b></>}
      </span>
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onDone())} />}
      <div className="actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={target === null || steps.pending}>
          {steps.pending ? "Saving…" : "Record adjust"}
        </button>
      </div>
    </form>
  );
}

export function WriteError({ error, onRetry }: { error: OsError; onRetry(): void }) {
  return (
    <div className="lt-callout" role="alert">
      <span>{error.message || "The server said no."}</span>
      <span className="spacer" />
      <button type="button" className="btn" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

// ---------- latest scans ----------

interface ScanTarget {
  id: string;
  kind: "part" | "lot" | "serial";
}

const MAX_TARGETS = 4;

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

function LatestScans({ row }: { row: PartRow }) {
  const { scans, loading, error } = useScans(scanTargets(row));
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">Latest scans</span>
        <span className="spacer" />
        {loading && <span className="muted">Loading…</span>}
      </div>
      {error && !scans.length ? <p className="lt-none">Couldn't load scans: {error.message}</p> : null}
      {!loading && !error && !scans.length ? <p className="lt-none">No scans of this part or its lots and serials yet.</p> : null}
      {scans.length > 0 && (
        <ul className="lt-list">
          {scans.map((s) => (
            <ScanItem key={s.id} s={s} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ScanItem({ s }: { s: Scan }) {
  const loc = useRow("locations", s.location_id);
  return (
    <li className="inv-scan" title={`${fmtStamp(s.occurred_at)} · ${s.payload}`}>
      <span className="inv-scan-kind">{s.kind}</span>
      <span className="grow mono">{s.payload}</span>
      <span className="muted">
        {loc ? `${loc.code} · ` : ""}
        <Who personId={s.person_id} agentId={s.agent_id} /> · {relTime(s.occurred_at)}
      </span>
    </li>
  );
}

