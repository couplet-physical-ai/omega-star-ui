// "Received & scanned": GET /receipts/{lot_id}. The case's RFID EPC, who or what scanned it where, its moves
// and where it is now (Omegastar), with InvenTree's part and batch beside it (live, read-only, never merged).

import { ExternalLink } from "lucide-react";
import { useQuery, type Json, type Lot } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { entityPage, fmtQty, relTime } from "../live/format";

export interface Place {
  id: string;
  code: string;
  name: string;
}
export interface ReceiptWho {
  person_id: string | null;
  person_name: string | null;
  agent_id: string | null;
  agent_name: string | null;
}
export interface ReceiptScan {
  id: string;
  kind: string;
  payload: string;
  occurred_at: string;
  location: Place | null;
  device: string | null;
  epc: string | null;
  by: ReceiptWho;
  meta: Record<string, Json>;
}
export interface ReceiptMove {
  id: string;
  kind: string;
  qty: number;
  occurred_at: string;
  from: Place | null;
  to: Place | null;
  reference: string | null;
  by: ReceiptWho;
}
/** A unit the lot was built into (a genealogy consume event); `consumed_into` is absent on older servers. */
export interface ConsumedInto {
  serial_id: string;
  serial_no: string;
  part_number?: string | null;
  occurred_at: string;
  by?: ReceiptWho | null;
}
export interface InventreeSide {
  state: "linked" | "unlinked" | "not_configured" | "unavailable";
  message: string | null;
  link: { inventree_part_id: number; matched_by: string } | null;
  part: { id: number; name?: string | null; ipn?: string | null; units?: string | null; url?: string | null; in_stock?: number | null; stock?: { total: number } } | null;
  batch_items: { id: number; batch?: string | null; quantity?: number | null; location_path?: string | null; location?: number | null }[];
}
export interface ReceiptDetail {
  lot_id: string;
  lot_code: string;
  classification: string | null;
  part: { id: string; part_number: string; name: string; trace_level: string };
  rfid_epc: string | null;
  received: ReceiptMove | null;
  first_scan: ReceiptScan | null;
  scan_count: number;
  here: { location: Place; qty: number } | null;
  scans: ReceiptScan[];
  moves: ReceiptMove[];
  consumed_into?: ConsumedInto[];
  on_hand: { location: Place; qty: number }[];
  inventree: InventreeSide;
}
type Open = (page: PageRef) => void;

const TYPES = ["lots", "scans", "stock_moves", "stock_levels"];

/** "dexi-5-sim for Ada" / "Ada": the agent that acted and the key's person. */
export const whoText = (by: ReceiptWho) => [by.agent_name, by.person_name].filter(Boolean).join(" for ") || "—";
const placeText = (p: Place | null) => (p ? `${p.code} · ${p.name}` : "—");
const utcFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** "Sep 1, 08:01:01 UTC": the absolute time every row shows (relative time is the hover title). */
export const utc = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? `${utcFmt.format(new Date(iso))} UTC` : "—");

/** One line per scan, move and consume, oldest first: the case's way from the dock to where it is now. */
export function receiptTimeline(r: ReceiptDetail) {
  const scans = r.scans.map((s) => ({ id: s.id, at: s.occurred_at, what: `Scanned (${s.kind})`, where: placeText(s.location), by: s.device ?? whoText(s.by) }));
  const moves = r.moves.map((m) => ({ id: m.id, at: m.occurred_at, what: m.kind === "receive" ? "Received" : `Moved (${m.kind})`, where: m.from ? `${m.from.code} → ${m.to?.code ?? "—"}` : placeText(m.to), by: whoText(m.by) }));
  const used = (r.consumed_into ?? []).map((c) => ({ id: `c-${c.serial_id}-${c.occurred_at}`, at: c.occurred_at, what: "Consumed into", where: c.serial_no, by: c.by ? whoText(c.by) : "—" }));
  return [...scans, ...moves, ...used].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function ReceiptSection({ lot, open }: { lot: Lot; open: Open }) {
  const q = useQuery<ReceiptDetail>(lot.status === "expected" ? null : `/receipts/${lot.id}`, undefined, { maxAgeMs: 30_000, types: TYPES });
  const r = q.data?.lot_id ? q.data : null;
  if (!r) return q.loading && !q.data ? <p className="lt-none" aria-busy="true">Loading the receipt…</p> : null;
  return (
    <section className="lt-sec ord-receipt" aria-label="Received and scanned">
      <div className="lt-sec-head">
        <span className="eyebrow">Received &amp; scanned</span>
        <span className="spacer" />
        {r.classification && <span className="pill">{r.classification}</span>}
      </div>
      <ScanFacts r={r} open={open} />
      <Timeline r={r} />
      <InvenTreeSide it={r.inventree} lotCode={r.lot_code} />
    </section>
  );
}

function SerialLink({ c, open }: { c: ConsumedInto; open: Open }) {
  return (
    <button type="button" className="lt-link mono" title="Open the unit" onClick={() => open(entityPage("serial", c.serial_id))}>
      {c.serial_no}
    </button>
  );
}

/** Where the lot is: on hand somewhere, else the newest unit it was consumed into, else "Not on hand". */
function NowAt({ r, open }: { r: ReceiptDetail; open: Open }) {
  const into = r.consumed_into ?? [];
  const last = into[into.length - 1];
  if (r.here) return <dd>{`${placeText(r.here.location)} (${fmtQty(r.here.qty)})`}</dd>;
  if (!last) return <dd>Not on hand</dd>;
  return (
    <dd title={relTime(last.occurred_at)}>
      Consumed into <SerialLink c={last} open={open} /> · {utc(last.occurred_at)}
    </dd>
  );
}

/** Every unit the lot went into, when "Now at" doesn't already say it (still on hand, or more than one unit). */
function BuiltInto({ r, open }: { r: ReceiptDetail; open: Open }) {
  const into = r.consumed_into ?? [];
  if (!into.length || (!r.here && into.length === 1)) return null;
  return (
    <>
      <dt>Built into</dt>
      <dd>
        {into.map((c, i) => (
          <span key={`${c.serial_id}-${c.occurred_at}`} title={relTime(c.occurred_at)}>
            {i > 0 && "; "}
            <SerialLink c={c} open={open} /> · {utc(c.occurred_at)}
          </span>
        ))}
      </dd>
    </>
  );
}

function ScanFacts({ r, open }: { r: ReceiptDetail; open: Open }) {
  const s = r.first_scan;
  return (
    <dl className="lt-kv">
      <dt>RFID EPC</dt>
      <dd className="mono">{r.rfid_epc ?? "—"}</dd>
      <dt>Scanned by</dt>
      <dd>{s ? [s.device, whoText(s.by)].filter((x) => x && x !== "—").join(" · ") || "—" : "Not scanned yet"}</dd>
      <dt>Scanned at</dt>
      <dd title={s ? relTime(s.occurred_at) : undefined}>{s ? `${placeText(s.location)} · ${utc(s.occurred_at)}` : "—"}</dd>
      <dt>Received into</dt>
      <dd title={r.received ? relTime(r.received.occurred_at) : undefined}>{r.received ? `${placeText(r.received.to)} · ${utc(r.received.occurred_at)}` : "—"}</dd>
      <dt>Now at</dt>
      <NowAt r={r} open={open} />
      <BuiltInto r={r} open={open} />
      <dt>Scans</dt>
      <dd>{r.scan_count}</dd>
    </dl>
  );
}

function Timeline({ r }: { r: ReceiptDetail }) {
  const rows = receiptTimeline(r);
  if (!rows.length) return null;
  return (
    <ol className="ord-history ord-receipt-steps" aria-label="Receipt timeline">
      {rows.map((x) => (
        <li key={x.id} title={relTime(x.at)}>
          <span className="lt-dot accent" />
          <div>
            <b>{x.what}</b> <span className="mono">{x.where}</span>
            <div className="muted">
              {x.by} · {utc(x.at)}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

const STATE_TEXT: Record<InventreeSide["state"], string> = {
  linked: "",
  unlinked: "No InvenTree part matches this part (by IPN, or attrs.inventree.part_id on the part).",
  not_configured: "InvenTree isn't connected on this Omegastar server.",
  unavailable: "InvenTree didn't answer.",
};

function InvenTreeSide({ it, lotCode }: { it: InventreeSide; lotCode: string }) {
  return (
    <div className="ord-receipt-it" aria-label="InvenTree counterpart">
      <div className="lt-sec-head">
        <span className="eyebrow">InvenTree</span>
        <span className="muted">live, read-only</span>
        <span className="spacer" />
        {it.part?.url && (
          <a className="btn ghost" href={it.part.url} target="_blank" rel="noopener noreferrer">
            Open <ExternalLink aria-hidden />
          </a>
        )}
      </div>
      {it.state === "linked" && it.part ? <Linked it={it} lotCode={lotCode} /> : <p className="lt-none">{[STATE_TEXT[it.state], it.message].filter(Boolean).join(" ")}</p>}
    </div>
  );
}

function Linked({ it, lotCode }: { it: InventreeSide; lotCode: string }) {
  const p = it.part!;
  const batchQty = it.batch_items.reduce((n, b) => n + (Number(b.quantity) || 0), 0);
  return (
    <dl className="lt-kv">
      <dt>Part</dt>
      <dd>
        <span className="mono">#{p.id}</span> {p.name ?? ""} {p.ipn ? <span className="muted">IPN {p.ipn}</span> : null}
      </dd>
      <dt>In stock</dt>
      <dd>
        {fmtQty(p.stock?.total ?? p.in_stock ?? null)} {p.units ?? ""}
      </dd>
      <dt>Batch {lotCode}</dt>
      <dd>{it.batch_items.length ? `${it.batch_items.length} stock item${it.batch_items.length === 1 ? "" : "s"} · ${fmtQty(batchQty)}` : "Not in InvenTree"}</dd>
      {it.message && (
        <>
          <dt>Note</dt>
          <dd className="muted">{it.message}</dd>
        </>
      )}
    </dl>
  );
}
