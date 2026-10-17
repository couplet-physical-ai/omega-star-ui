// The selected lot: what it is and where it is now in one sentence, Receive / Release for use / Put
// on hold (each says what it will do; optimistic, resumable), its story as one timeline, InvenTree
// beside it, and the codes under More details. Contradictions (used but still on hand) are flagged.

import { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, ExternalLink, X } from "lucide-react";
import { useIndex, useQuery, useRow, useTable, uuidv7, type Lot, type Page, type StockLevel } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { cellTime, Code, count, EntityTitle, Facts, quantity, scenarioName, scenarioOf, Status, When, Who, type Fact } from "../../../ui/human";
import { entityPage } from "../live/format";
import { ActorWho } from "../live/labels";
import { PlacePicker } from "../live/PlacePicker";
import { placeName, placeOptions, runOf } from "../live/places";
import { step, useSteps } from "../live/steps";
import { WriteError } from "../inventory/InventoryDetail";
import { InvenTreeSide, PartInvenTree, useReceipt, type ReceiptDetail } from "./ReceiptSection";
import { deviceName, lotSteps, simNotes, unitLabel, type AuditEntry, type Step } from "./timeline";
import {
  ACTION_STATUS,
  ACTION_VERB,
  ACTIONS,
  defaultReceiveLocation,
  lotWords,
  parseReceiveQty,
  receiveLocations,
  receiveWrites,
  statusWrite,
  type LotAction,
  type WriteSpec,
} from "./model";

const toSteps = (specs: WriteSpec[]) => specs.map((w) => step(w.method, w.path, w.body, w.lot ? { type: "lots", row: w.lot } : undefined));
const byLot = (l: StockLevel) => l.lot_id;
type Open = (page: PageRef) => void;

/** The lot's stage as the glossary says it, with its meaning on hover. */
export function StagePill({ lot }: { lot: Lot }) {
  return <Status entity="lot" value={lot.status} className="ord-stage" />;
}

interface Props {
  lot: Lot;
  action: LotAction | null;
  setAction(a: LotAction | null): void;
  open: Open;
  onClose(): void;
  /** Writes need a signed-in Omegastar account. */
  canWrite?: boolean;
  /** After a write: the next lot that needs action (none: no button). */
  onNext?(): void;
  /** Below ~900 px the panel is a full sheet with a Back button. */
  sheet?: boolean;
}

export function LotPanel({ lot, action, setAction, open, onClose, canWrite = true, onNext, sheet }: Props) {
  const part = useRow("parts", lot.part_id);
  const words = lotWords(lot, part ?? undefined);
  const { receipt, loading } = useReceipt(lot);
  const audit = useLotAudit(lot);
  const levels = useIndex("stock_levels", byLot).get(lot.id) ?? [];
  const [done, setDone] = useState<string | null>(null);
  return (
    <aside className={"lt-panel ord-panel" + (sheet ? " lt-sheet" : "")} aria-label={`Lot ${lot.lot_code}`}>
      <div className="lt-panel-head">
        {sheet && (
          <button type="button" className="btn ghost" onClick={onClose}>
            <ArrowLeft aria-hidden /> Back
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn ghost" title="Open the lot's own page (a lot is a batch of one part that arrived together)" onClick={() => open(entityPage("lot", lot.id))}>
          Open lot <ExternalLink aria-hidden />
        </button>
        {!sheet && (
          <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
            <X aria-hidden />
          </button>
        )}
      </div>
      <EntityTitle level={2} kind="lot" title={words.name} code={lot.lot_code} codeTruncate="middle" status={{ value: lot.status }} sim={words.sim} scenario={scenarioOf(lot) ?? scenarioOf(part)} className="ord-title">
        <Summary lot={lot} unit={words.unit} sim={words.sim} receipt={receipt} open={open} />
      </EntityTitle>
      <UsedButOnHand lot={lot} levels={levels} />
      <WhereNow lot={lot} levels={levels} receipt={receipt} />
      {done && !action ? (
        <DoneNote text={done} onNext={onNext} />
      ) : (
        <Actions lot={lot} name={words.name} action={action} setAction={setAction} canWrite={canWrite} onSaved={setDone} />
      )}
      <WhatHappened steps={lotSteps(receipt, audit.items)} loading={loading || audit.loading} error={!!audit.error && !audit.items.length} sim={words.sim} open={open} />
      {receipt ? <InvenTreeSide it={receipt.inventree} lotCode={lot.lot_code} /> : lot.status === "expected" && part ? <PartInvenTree part={{ partId: part.id, partNumber: part.part_number }} /> : null}
      <Facts facts={lotFacts(lot, part?.part_number ?? null, receipt, simNotes(audit.items))} max={0} moreLabel="More details" className="ord-facts" />
    </aside>
  );
}

const qtyOf = (lot: Lot) => Number(lot.qty_received) || 0;

/** "For P3 #0094 · 1 received 22 min ago" / "· used in TESS sub-assembly for P3 #0088". */
function Summary({ lot, unit, sim, receipt, open }: { lot: Lot; unit: string; sim: boolean; receipt: ReceiptDetail | null; open: Open }) {
  const into = receipt?.consumed_into ?? [];
  const last = into[into.length - 1];
  const lead = unit ? `For ${unit} · ` : "";
  if (lot.status === "expected") return <p className="ord-lede">{`${lead}${quantity(qtyOf(lot))} expected`}</p>;
  // A lot packed for P3 #0001 and built into P3 #0001 says the unit once.
  const same = !!last && unitLabel(last.serial_no) === unit;
  if (lot.status === "consumed" && last)
    return (
      <p className="ord-lede">
        {same ? "Built into" : `${lead}used in`}{" "}
        <button type="button" className="lt-link" onClick={() => open(entityPage("serial", last.serial_id))}>
          {unitLabel(last.serial_no)}
        </button>{" "}
        <When ts={last.occurred_at} sim={sim} />
      </p>
    );
  return (
    <p className="ord-lede">
      {lead}
      {quantity(qtyOf(lot))} received {lot.received_at ? <When ts={lot.received_at} sim={sim} /> : null}
    </p>
  );
}

function UsedButOnHand({ lot, levels }: { lot: Lot; levels: StockLevel[] }) {
  const held = levels.filter((l) => Number(l.qty) > 0);
  const loc = useRow("locations", held[0]?.location_id ?? null);
  if (lot.status !== "consumed" || !held.length) return null;
  const n = held.reduce((s, l) => s + Number(l.qty), 0);
  return (
    <div className="inv-callout" role="note">
      <AlertTriangle aria-hidden />
      <div>
        <b>Marked used in a build, but {quantity(n)} is still recorded at {placeName(loc, held[0].location_id)}.</b> Check the count.
      </div>
    </div>
  );
}

function WhereNow({ lot, levels, receipt }: { lot: Lot; levels: StockLevel[]; receipt: ReceiptDetail | null }) {
  const held = levels.filter((l) => Number(l.qty) !== 0);
  // The live stock wins; the receipt's own on-hand covers stock the mirror hasn't loaded.
  const fromReceipt = held.length ? [] : (receipt?.on_hand ?? []).filter((o) => o.qty !== 0);
  if (lot.status === "expected" && !held.length) return null;
  if (!held.length && !fromReceipt.length) return lot.status === "consumed" || lot.status === "scrapped" ? null : <p className="lt-none">Not on hand anywhere.</p>;
  return (
    <section className="lt-sec">
      <span className="eyebrow">Where it is now</span>
      <ul className="lt-list">
        {held.map((l) => (
          <LevelItem key={l.id} l={l} fallback={receipt?.on_hand.find((o) => o.location.id === l.location_id)?.location} />
        ))}
        {fromReceipt.map((o) => (
          <li key={o.location.id} title={o.location.code}>
            <span className="grow">{placeName(o.location, o.location.id)}</span>
            <span className="num">{quantity(o.qty)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LevelItem({ l, fallback }: { l: StockLevel; fallback?: { code: string; name: string } }) {
  const loc = useRow("locations", l.location_id);
  const q = Number(l.qty);
  return (
    <li title={loc?.code ?? fallback?.code}>
      <span className="grow">{placeName(loc ?? fallback ?? null, l.location_id)}</span>
      {q < 0 && <span className="pill h-status warn">Check count</span>}
      <span className={"num" + (q < 0 ? " inv-neg" : "")}>{quantity(q)}</span>
    </li>
  );
}

function DoneNote({ text, onNext }: { text: string; onNext?(): void }) {
  return (
    <div className="ord-done" role="status">
      <span>{text}</span>
      {onNext && (
        <button type="button" className="btn" onClick={onNext}>
          Next lot that needs action →
        </button>
      )}
    </div>
  );
}

interface ActionsProps {
  lot: Lot;
  name: string;
  action: LotAction | null;
  setAction(a: LotAction | null): void;
  canWrite: boolean;
  onSaved(text: string): void;
}

function Actions({ lot, name, action, setAction, canWrite, onSaved }: ActionsProps) {
  const can = ACTIONS[lot.status] ?? [];
  if (!can.length && !action) return null;
  if (!canWrite) return <p className="lt-none">Sign in to receive or release lots.</p>;
  // The form stays while its write is pending, though the optimistic status no longer offers it.
  if (action)
    return (
      <section className="lt-sec">
        <ActionForm key={`${lot.id}:${action}`} lot={lot} name={name} action={action} onDone={(saved) => (setAction(null), saved && onSaved(saved))} />
      </section>
    );
  return (
    <div className="ord-actions">
      {can.map((a) => (
        <button key={a} type="button" className={"btn" + (a === "quarantine" ? " danger" : " primary")} onClick={() => setAction(a)}>
          {ACTION_VERB[a]}…
        </button>
      ))}
    </div>
  );
}

const HOLD_REASONS = ["Damaged", "Wrong part", "Missing paperwork", "Failed inspection", "Other"];
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function consequence(action: LotAction, name: string, qty: string, where: string): string {
  if (action === "release") return `Marks this ${lower(name)} as ready to use. It can then be used in builds.`;
  if (action === "quarantine") return `Keeps this ${lower(name)} out of builds until someone releases it.`;
  return qty ? `Receives ${qty} at ${where || "the chosen place"}, then waits for inspection.` : "Enter how many arrived.";
}

const SAVED: Record<LotAction, string> = { receive: "Received. It now waits for inspection.", release: "Released for use.", quarantine: "Put on hold." };

function ActionForm({ lot, name, action, onDone }: { lot: Lot; name: string; action: LotAction; onDone(saved: string | null): void }) {
  const steps = useSteps();
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const recv = useReceiveFields(lot);
  const hold = action === "quarantine";
  const fullNote = hold ? [reason === "Other" ? "" : reason, note.trim()].filter(Boolean).join(": ") : note.trim();
  const valid = action === "receive" ? recv.qty !== null : !hold || (!!reason && (reason !== "Other" || !!note.trim()));
  const submit = async () => {
    const now = new Date().toISOString();
    const specs = action === "receive" ? receiveWrites(lot, { qty: recv.qty!, locationId: recv.locationId, note: fullNote }, uuidv7(), now) : [statusWrite(lot, ACTION_STATUS[action], fullNote, now)];
    if (await steps.run(toSteps(specs))) onDone(SAVED[action]);
  };
  return (
    <form
      className="lt-form"
      aria-label={ACTION_VERB[action]}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void submit();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone(null)}
    >
      {action === "receive" && <ReceiveFields f={recv} />}
      {hold && (
        <label>
          Reason
          <select className="field" aria-label="Reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} required>
            <option value="">Choose a reason…</option>
            {HOLD_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        {hold && reason === "Other" ? "What's wrong" : "Note (optional)"}
        <input className="field" autoFocus={action === "release"} aria-label="Note" placeholder={action === "release" ? "Inspection passed" : hold ? "What you saw" : "Anything short or damaged"} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="ord-consequence">{consequence(action, name, recv.qty !== null ? quantity(recv.qty) : "", recv.where)}</p>
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onDone(SAVED[action]))} />}
      <div className="actions">
        <button type="button" className="btn" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button type="submit" className={"btn " + (hold ? "danger" : "primary")} disabled={!valid || steps.pending}>
          {steps.pending ? "Saving…" : ACTION_VERB[action]}
        </button>
      </div>
    </form>
  );
}

function useReceiveFields(lot: Lot) {
  const locations = useTable("locations");
  const levels = useTable("stock_levels");
  const options = useMemo(() => placeOptions(receiveLocations(locations)), [locations]);
  const [raw, setRaw] = useState(String(Number(lot.qty_received) || ""));
  const [locationId, setLocationId] = useState(() => defaultReceiveLocation(lot, levels, locations));
  const where = options.find((o) => o.id === locationId)?.name ?? "";
  return { raw, setRaw, qty: locationId ? parseReceiveQty(raw) : null, locationId, setLocationId, options, where };
}

function ReceiveFields({ f }: { f: ReturnType<typeof useReceiveFields> }) {
  return (
    <div className="row ord-recv">
      <label>
        Quantity arrived
        <input className="field" autoFocus inputMode="decimal" aria-label="Quantity arrived" value={f.raw} onChange={(e) => f.setRaw(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="ord-recv-where">
        <span>Put it at</span>
        <PlacePicker options={f.options} value={f.locationId} onChange={f.setLocationId} label="Put it at" />
      </div>
    </div>
  );
}

function useLotAudit(lot: Lot) {
  const q = useQuery<Page<AuditEntry>>("/audit", { entity_type: "lot", entity_id: lot.id, limit: 50 }, { maxAgeMs: 15_000, types: ["lots"] });
  return { items: q.data?.items ?? [], loading: q.loading && !q.data, error: q.error };
}

const SHOWN = 3;

function WhatHappened({ steps, loading, error, sim, open }: { steps: Step[]; loading: boolean; error: boolean; sim: boolean; open: Open }) {
  const [all, setAll] = useState(false);
  const shown = all ? steps : steps.slice(-SHOWN);
  return (
    <section className="lt-sec">
      <div className="lt-sec-head">
        <span className="eyebrow">What happened</span>
        <span className="spacer" />
        {loading && <span className="muted">Loading…</span>}
      </div>
      {error && !steps.length && <p className="lt-none">Couldn't load its history.</p>}
      {!loading && !error && !steps.length && <p className="lt-none">Nothing recorded yet.</p>}
      {steps.length > SHOWN && (
        <button type="button" className="lt-link ord-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${count(steps.length, "step")}`}
        </button>
      )}
      {shown.length > 0 && (
        <ol className="ord-history">
          {shown.map((s) => (
            <StepItem key={s.id} s={s} sim={sim} open={open} />
          ))}
        </ol>
      )}
    </section>
  );
}

function StepItem({ s, sim, open }: { s: Step; sim: boolean; open: Open }) {
  const ahead = Date.parse(s.at) > Date.now() + 60_000;
  const text = s.serial ? s.text.replace(s.serial.label, "\u0000") : s.text;
  const [before, after] = text.split("\u0000");
  return (
    <li>
      <span className={"lt-dot " + (s.status === "quarantined" ? "warn" : s.status === "released" ? "ok" : "")} />
      <div>
        <span className="ord-step">
          {before}
          {s.serial && (
            <button type="button" className="lt-link" onClick={() => open(entityPage("serial", s.serial!.id))}>
              {s.serial.label}
            </button>
          )}
          {after}
        </span>
        <div className="ord-step-meta">
          {s.who ? <Who actor={s.who} compact /> : s.ids ? <ActorWho personId={s.ids.person} agentId={s.ids.agent} compact /> : null}
          <time dateTime={s.at} title={ahead && sim ? "A simulated time, in the future" : undefined} className={ahead && sim ? "sim-future" : undefined}>
            {cellTime(s.at)}
            {ahead && sim ? " (simulated time)" : ""}
          </time>
        </div>
      </div>
    </li>
  );
}

function lotFacts(lot: Lot, partNumber: string | null, r: ReceiptDetail | null, notes: string[]): Fact[] {
  const a = (lot.attrs ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const sc = scenarioOf(lot);
  return [
    { label: "Lot code", value: <Code value={lot.lot_code} truncate="middle" />, tier: "details" },
    { label: "Part number", value: partNumber ? <Code value={partNumber} /> : null, tier: "details" },
    { label: "RFID tag", value: r?.rfid_epc || str(a.rfid_epc) ? <Code value={(r?.rfid_epc || str(a.rfid_epc))!} /> : null, tier: "details" },
    { label: "Supplier", value: lot.supplier, tier: "details" },
    { label: "Supplier's lot", value: lot.supplier_lot, tier: "details" },
    { label: "NetSuite PO", value: lot.netsuite_po_ref, tier: "details" },
    { label: "Pallet", value: str(a.pallet), tier: "details" },
    { label: "Received by", value: deviceName(str(a.received_by)), tier: "details" },
    { label: "Simulation", value: sc ? scenarioName(sc) : null, tier: "details" },
    { label: "Simulation run", value: runOf(lot.lot_code) || null, tier: "details" },
    { label: "Simulation notes", value: notes.length ? notes.join(" · ") : null, tier: "details", wide: true },
    { label: "Recorded", value: cellTime(lot.created_at), tier: "details" },
    { label: "ID", value: lot.id, tier: "details" },
  ];
}
