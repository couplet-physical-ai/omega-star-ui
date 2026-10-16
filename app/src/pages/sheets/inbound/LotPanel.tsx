// The selected lot: details, Receive / Release / Quarantine (optimistic, resumable), how it was
// received and scanned (with InvenTree beside it), where its stock is now, and its audit history.

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { useIndex, useQuery, useRow, useTable, uuidv7, type Json, type Lot, type Page, type QueryState, type StockLevel } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { entityPage, fmtQty, fmtStamp, relTime } from "../live/format";
import { Who } from "../live/labels";
import { step, useSteps } from "../live/steps";
import { WriteError } from "../inventory/InventoryDetail";
import { ReceiptSection } from "./ReceiptSection";
import {
  ACTION_LABEL,
  ACTION_STATUS,
  ACTIONS,
  defaultReceiveLocation,
  parseReceiveQty,
  receiveLocations,
  receiveWrites,
  STAGE_LABEL,
  STAGE_TONE,
  statusWrite,
  type LotAction,
  type WriteSpec,
} from "./model";

const toSteps = (specs: WriteSpec[]) => specs.map((w) => step(w.method, w.path, w.body, w.lot ? { type: "lots", row: w.lot } : undefined));
const byLot = (l: StockLevel) => l.lot_id;

export function StagePill({ lot }: { lot: Lot }) {
  return <span className={`pill ${STAGE_TONE[lot.status] ?? ""} ord-stage`}>{STAGE_LABEL[lot.status] ?? lot.status}</span>;
}

interface Props {
  lot: Lot;
  action: LotAction | null;
  setAction(a: LotAction | null): void;
  open(page: PageRef): void;
  onClose(): void;
}

export function LotPanel({ lot, action, setAction, open, onClose }: Props) {
  const part = useRow("parts", lot.part_id);
  return (
    <aside className="lt-panel ord-panel" aria-label={`Lot ${lot.lot_code}`}>
      <div className="lt-panel-head">
        <button type="button" className="lt-link mono" title="Open the lot" onClick={() => open(entityPage("lot", lot.id))}>
          {lot.lot_code}
        </button>
        <StagePill lot={lot} />
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2>{part?.name ?? "Unknown part"}</h2>
      {part && (
        <p className="sub">
          <button type="button" className="lt-link mono" onClick={() => open(entityPage("part", part.id))}>
            {part.part_number}
          </button>
        </p>
      )}
      <LotFacts lot={lot} />
      <Actions lot={lot} action={action} setAction={setAction} />
      <ReceiptSection lot={lot} open={open} />
      <LotStock lot={lot} />
      <LotHistory lot={lot} />
    </aside>
  );
}

const dash = (v: string | null | undefined) => v ?? "—";

function LotFacts({ lot }: { lot: Lot }) {
  const attrs = Object.entries(lot.attrs ?? {}).filter(([, v]) => v !== null && typeof v !== "object");
  return (
    <dl className="lt-kv">
      <dt>NetSuite PO</dt>
      <dd className="mono">{dash(lot.netsuite_po_ref)}</dd>
      <dt>Supplier</dt>
      <dd>{dash(lot.supplier)}</dd>
      <dt>Supplier lot</dt>
      <dd className="mono">{dash(lot.supplier_lot)}</dd>
      <dt>{lot.status === "expected" ? "Qty expected" : "Qty received"}</dt>
      <dd>{fmtQty(Number(lot.qty_received))}</dd>
      <dt>Received</dt>
      <dd>{fmtStamp(lot.received_at)}</dd>
      {attrs.map(([k, v]) => (
        <AttrRow key={k} k={k} v={v} />
      ))}
    </dl>
  );
}

const AttrRow = ({ k, v }: { k: string; v: Json }) => (
  <>
    <dt>{k.replace(/_/g, " ")}</dt>
    <dd>{String(v)}</dd>
  </>
);

function Actions({ lot, action, setAction }: { lot: Lot; action: LotAction | null; setAction(a: LotAction | null): void }) {
  const can = ACTIONS[lot.status] ?? [];
  if (!can.length && !action) return null;
  // The form stays while its write is pending, though the optimistic status no longer offers it.
  return (
    <section className="lt-sec">
      {action ? (
        <ActionForm key={`${lot.id}:${action}`} lot={lot} action={action} onDone={() => setAction(null)} />
      ) : (
        <div className="ord-actions">
          {can.map((a, i) => (
            <button key={a} type="button" className={"btn" + (i === 0 ? " primary" : "")} onClick={() => setAction(a)}>
              {ACTION_LABEL[a]}…
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

const NOTE_HINT: Record<LotAction, string> = {
  receive: "Held for incoming inspection",
  release: "Incoming inspection passed",
  quarantine: "Why it is held",
};

function ActionForm({ lot, action, onDone }: { lot: Lot; action: LotAction; onDone(): void }) {
  const steps = useSteps();
  const [note, setNote] = useState("");
  const recv = useReceiveFields(lot);
  const needsNote = action === "quarantine" && !note.trim();
  const valid = action !== "receive" || recv.qty !== null;

  const submit = async () => {
    const now = new Date().toISOString();
    const specs = action === "receive" ? receiveWrites(lot, { qty: recv.qty!, locationId: recv.locationId, note: note.trim() }, uuidv7(), now) : [statusWrite(lot, ACTION_STATUS[action], note.trim(), now)];
    if (await steps.run(toSteps(specs))) onDone();
  };

  return (
    <form
      className="lt-form"
      aria-label={ACTION_LABEL[action]}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !needsNote) void submit();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      {action === "receive" && <ReceiveFields f={recv} />}
      <label>
        {action === "quarantine" ? "Reason" : "Note (optional)"}
        <input className="field" autoFocus={action !== "receive"} aria-label={action === "quarantine" ? "Reason" : "Note"} placeholder={NOTE_HINT[action]} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onDone())} />}
      <div className="actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className={"btn " + (action === "quarantine" ? "danger" : "primary")} disabled={!valid || needsNote || steps.pending}>
          {steps.pending ? "Saving…" : ACTION_LABEL[action]}
        </button>
      </div>
    </form>
  );
}

function useReceiveFields(lot: Lot) {
  const locations = useTable("locations");
  const levels = useTable("stock_levels");
  const options = useMemo(() => receiveLocations(locations), [locations]);
  const [raw, setRaw] = useState(String(Number(lot.qty_received) || ""));
  const [locationId, setLocationId] = useState(() => defaultReceiveLocation(lot, levels, locations));
  return { raw, setRaw, qty: locationId ? parseReceiveQty(raw) : null, locationId, setLocationId, options };
}

function ReceiveFields({ f }: { f: ReturnType<typeof useReceiveFields> }) {
  return (
    <div className="row">
      <label>
        Qty received
        <input className="field" autoFocus inputMode="decimal" aria-label="Qty received" value={f.raw} onChange={(e) => f.setRaw(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <label>
        Into
        <select className="field" aria-label="Receive into" value={f.locationId} onChange={(e) => f.setLocationId(e.target.value)}>
          {f.options.map((l) => (
            <option key={l.id} value={l.id}>
              {l.code} — {l.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function LotStock({ lot }: { lot: Lot }) {
  const levels = useIndex("stock_levels", byLot).get(lot.id) ?? [];
  if (lot.status === "expected" && !levels.length) return null;
  return (
    <section className="lt-sec">
      <span className="eyebrow">Stock of this lot now</span>
      {levels.length ? (
        <ul className="lt-list">
          {levels.map((l) => (
            <LevelItem key={l.id} l={l} />
          ))}
        </ul>
      ) : (
        <p className="lt-none">No stock recorded for this lot.</p>
      )}
    </section>
  );
}

function LevelItem({ l }: { l: StockLevel }) {
  const loc = useRow("locations", l.location_id);
  return (
    <li>
      <span className="grow">
        <b className="mono">{loc?.code ?? "?"}</b> <span className="muted">{loc?.name}</span>
      </span>
      <span className="num">{fmtQty(Number(l.qty))}</span>
    </li>
  );
}

interface AuditEntry {
  id: string;
  seq: number;
  action: string;
  payload: Record<string, Json> | null;
  person_id: string | null;
  agent_id: string | null;
  occurred_at: string;
}

const ACTION_TEXT: Record<string, string> = { "lot.created": "Registered", "lot.updated": "Updated", "lot.status_changed": "Status" };

function LotHistory({ lot }: { lot: Lot }) {
  const q = useQuery<Page<AuditEntry>>("/audit", { entity_type: "lot", entity_id: lot.id, limit: 50 }, { maxAgeMs: 15_000, types: ["lots"] });
  const items = [...(q.data?.items ?? [])].sort((a, b) => b.seq - a.seq);
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">History</span>
        <span className="spacer" />
        {q.loading && !q.data && <span className="muted">Loading…</span>}
      </div>
      <HistoryNote q={q} empty={!items.length} />
      {items.length > 0 && (
        <ol className="ord-history">
          {items.map((e) => (
            <HistoryItem key={e.id} e={e} />
          ))}
        </ol>
      )}
    </section>
  );
}

function HistoryNote({ q, empty }: { q: QueryState<Page<AuditEntry>>; empty: boolean }) {
  if (q.error && !q.data) return <p className="lt-none">Couldn't load the history: {q.error.message}</p>;
  if (q.data && empty) return <p className="lt-none">No history recorded yet.</p>;
  return null;
}

const statusOf = (e: AuditEntry) => (typeof e.payload?.status === "string" ? (e.payload.status as Lot["status"]) : null);

function historyLabel(e: AuditEntry): string {
  const status = statusOf(e);
  if (e.action === "lot.status_changed" && status) return STAGE_LABEL[status] ?? status;
  return ACTION_TEXT[e.action] ?? e.action;
}

function HistoryItem({ e }: { e: AuditEntry }) {
  const status = statusOf(e);
  const note = typeof e.payload?.note === "string" ? e.payload.note : null;
  return (
    <li title={fmtStamp(e.occurred_at)}>
      <span className={`lt-dot ${status ? STAGE_TONE[status] : ""}`} />
      <div>
        <b>{historyLabel(e)}</b>
        {note && <span> — {note}</span>}
        <div className="muted">
          <Who personId={e.person_id} agentId={e.agent_id} /> · {relTime(e.occurred_at)}
        </div>
      </div>
    </li>
  );
}
