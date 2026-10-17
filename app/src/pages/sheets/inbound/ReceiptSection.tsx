// GET /receipts/{lot_id}: the case's RFID tag, who scanned it where, its moves, the units it went
// into and where it is now, with InvenTree's part and batch beside it (live, read-only, never merged).
// The lot panel tells it as one timeline (timeline.ts); this module reads it and shows InvenTree.

import { ExternalLink } from "lucide-react";
import { useQuery, type Json, type Lot } from "../../../omega/data";
import { count, quantity } from "../../../ui/human";
import { useWarehouse, type PartRef } from "../live/inventree";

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

const TYPES = ["lots", "scans", "stock_moves", "stock_levels"];

/** The lot's receipt (none for a lot still expected). */
export function useReceipt(lot: Lot) {
  const q = useQuery<ReceiptDetail>(lot.status === "expected" ? null : `/receipts/${lot.id}`, undefined, { maxAgeMs: 30_000, types: TYPES });
  return { receipt: q.data?.lot_id ? q.data : null, loading: q.loading && !q.data, error: q.error };
}

/** "Agent for Person" / "Person": who acted, for exports and tooltips. */
export const whoText = (by: ReceiptWho) => [by.agent_name, by.person_name].filter(Boolean).join(" for ") || "";

const STATE_TEXT: Record<InventreeSide["state"], string> = {
  linked: "",
  unlinked: "Not linked to InvenTree.",
  not_configured: "InvenTree isn't connected to Omega Star.",
  unavailable: "InvenTree didn't answer.",
};

const STATE_SHORT: Record<InventreeSide["state"], string> = { linked: "Linked", unlinked: "Not linked", not_configured: "Not connected", unavailable: "Didn't answer" };

/** InvenTree's side of this lot: its part and the stock it has under this batch code. */
export function InvenTreeSide({ it, lotCode }: { it: InventreeSide; lotCode: string }) {
  const linked = it.state === "linked" && it.part;
  return (
    <details className="ord-receipt-it" aria-label="InvenTree counterpart">
      <summary>
        <span className="eyebrow">InvenTree</span>
        <span className="muted">{linked ? it.part!.name ?? "Linked" : STATE_SHORT[it.state]}</span>
      </summary>
      {linked ? <Linked it={it} lotCode={lotCode} /> : <p className="lt-none" title={it.message ?? undefined}>{STATE_TEXT[it.state]}</p>}
    </details>
  );
}

function Linked({ it, lotCode }: { it: InventreeSide; lotCode: string }) {
  const p = it.part!;
  const batchQty = it.batch_items.reduce((n, b) => n + (Number(b.quantity) || 0), 0);
  return (
    <>
      <dl className="lt-kv">
        <dt>Part</dt>
        <dd>{p.name ?? `#${p.id}`}</dd>
        <dt>In stock there</dt>
        <dd>{quantity(p.stock?.total ?? p.in_stock ?? null, p.units)}</dd>
        <dt>This batch</dt>
        <dd title={lotCode}>{it.batch_items.length ? `${quantity(batchQty, p.units)} in ${count(it.batch_items.length, "stock item")}` : "Not in InvenTree"}</dd>
      </dl>
      {p.url && (
        <a className="btn ghost ord-it-open" href={p.url} target="_blank" rel="noopener noreferrer">
          Open in InvenTree <ExternalLink aria-hidden />
        </a>
      )}
    </>
  );
}

const WAREHOUSE_SHORT = { none: "Not linked", unavailable: "Didn't answer", "signed-out": "Sign in to see it" };
const WAREHOUSE_TEXT = { none: "Not linked to InvenTree.", unavailable: "InvenTree didn't answer.", "signed-out": "Sign in to see its warehouse stock." };

/** Before a lot arrives there is no batch yet: InvenTree's stock of the part, and its supplier parts. */
export function PartInvenTree({ part }: { part: PartRef }) {
  const w = useWarehouse(part);
  if (!w) return null;
  const ok = w.kind === "ok";
  return (
    <details className="ord-receipt-it" aria-label="InvenTree counterpart">
      <summary>
        <span className="eyebrow">InvenTree</span>
        <span className="muted">{ok ? `${quantity(w.total, w.units)} in stock` : WAREHOUSE_SHORT[w.kind]}</span>
      </summary>
      {ok ? (
        <>
          <dl className="lt-kv">
            <dt>In stock there</dt>
            <dd>{quantity(w.total, w.units)}</dd>
            {w.suppliers.length > 0 && (
              <>
                <dt>Supplier parts</dt>
                <dd>{w.suppliers.map((s) => [s.supplier, s.sku].filter(Boolean).join(" · ")).join("; ")}</dd>
              </>
            )}
          </dl>
          {w.url && (
            <a className="btn ghost ord-it-open" href={w.url} target="_blank" rel="noopener noreferrer">
              Open in InvenTree <ExternalLink aria-hidden />
            </a>
          )}
        </>
      ) : (
        <p className="lt-none" title={w.kind === "unavailable" ? w.why : undefined}>
          {WAREHOUSE_TEXT[w.kind]}
        </p>
      )}
    </details>
  );
}
