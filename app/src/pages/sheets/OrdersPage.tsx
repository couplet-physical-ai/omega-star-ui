// procurement.orders: Omegastar's purchase orders, live from the mirror (vendors, orders, lines).
// Requests made here are written to Omegastar; orders imported from Ramp / InvenTree are read-only.
// Tab params: selected, status, q, sort, dir, and new=1 (+ part, qty, desc, title) for a prefilled request.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, CircleDot, ExternalLink, FileText, Package, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import type { PageProps } from "../types";
import type { PageRef } from "../../omega/types";
import { useQuery, useRow, useTable, type Id, type Lot, type PurchaseOrder } from "../../omega/data";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { hostOf } from "../../shell/osFormat";
import { Code, Empty, ErrorNote, MoreDetails, Status, When } from "../../ui/human";
import {
  ALL_STATUSES,
  ENDED,
  MOVE_LABEL,
  MOVE_VERB,
  SOURCE_LABEL,
  STAGES,
  STATUS_LABEL,
  endStatus,
  fmtDate,
  fmtMoney,
  fmtMoneyCompact,
  lineTotal,
  linesTotal,
  matchesQuery,
  nextStatus,
  parseFilter,
  parseSort,
  passesFilter,
  pipeline,
  poLabel,
  poTitle,
  receipt,
  sortOrders,
  timeline,
  toOrders,
  validateRequest,
  type FormErrors,
  type Line,
  type NewRequest,
  type Order,
  type Receipt,
  type SortKey,
  type Status as PoStatus,
  type StatusFilter,
} from "./orders/model";
import { createOrder, procurementMirrored, setOrderStatus } from "./orders/omegastar";
import { errorWords } from "./orders/errors";
import { noneStocked, StockLine, useWarehouses } from "./live/Warehouse";
import { LiveStatus } from "./live/LiveStatus";
import "./OrdersPage.css";

const PO = "purchase_order";
const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
// Order lines carry no unit of their own (a reel, a box, a metre…), so quantities are plain numbers.
const fmtN = (n: number) => qtyFmt.format(n);

function PoStatusPill({ status }: { status: PoStatus }) {
  return <Status entity={PO} value={status} />;
}

const SOURCE_ICON = { omegastar: CircleDot, ramp: ShoppingCart, inventree: Package } as const;
function SourceMark({ source }: { source: Order["source"] }) {
  const Icon = SOURCE_ICON[source];
  const label = source === "omegastar" ? "Made in Omega Star" : `Imported from ${SOURCE_LABEL[source]}`;
  return (
    <span className="po-src-mark" title={label} aria-label={label} role="img">
      <Icon aria-hidden />
    </span>
  );
}

/** The mirrored rows, joined; re-joined only when one of the five tables changes. */
function useOrders(): Order[] {
  const orders = useTable("purchase_orders");
  const vendors = useTable("vendors");
  const lines = useTable("purchase_order_lines");
  const people = useTable("people");
  const parts = useTable("parts");
  return useMemo(() => toOrders({ orders, vendors, lines, people, parts }), [orders, vendors, lines, people, parts]);
}

/** A request prefilled from the tab (a BOM shortage's "Raise request"). */
export interface Prefill {
  part: string;
  qty: string;
  desc: string;
  title: string;
}

export default function OrdersPage({ tab, setParams, open }: PageProps) {
  const gate = useOsGate();
  const orders = useOrders();
  const mirrored = gate.signedIn && (orders.length > 0 || procurementMirrored());
  const params = tab.page.params ?? {};
  const filter = parseFilter(params.status);
  const query = params.q ?? "";
  const sort = parseSort(params.sort, params.dir);
  const selected = params.selected || null;
  const creating = params.new === "1";
  const empty = orders.length === 0;
  const prefill: Prefill | null = creating && (params.part || params.desc) ? { part: params.part ?? "", qty: params.qty ?? "", desc: params.desc ?? "", title: params.title ?? "" } : null;

  const setFilter = useCallback((f: StatusFilter) => setParams({ status: f === "all" ? "" : f }), [setParams]);
  const setQuery = useCallback((q: string) => setParams({ q }), [setParams]);
  const setSort = useCallback((key: SortKey, dir: 1 | -1) => setParams({ sort: key, dir: dir === 1 ? "asc" : "desc" }), [setParams]);
  const select = useCallback((id: string | null) => setParams({ selected: id ?? "", new: "", part: "", qty: "", desc: "", title: "" }), [setParams]);
  const startNew = () => setParams({ new: "1", selected: "" });
  const closeNew = () => setParams({ new: "", part: "", qty: "", desc: "", title: "" });

  return (
    <div className="page po">
      <div className="toolbar">
        <h1 className="title po-h1">Purchase orders</h1>
        {/* With no orders at all, search, filter and the second New request have nothing to act on (R1 #37, R5 F40). */}
        {!empty && <input className="field po-search" type="search" placeholder="Search requests, vendors, parts" aria-label="Search requests" value={query} onChange={(e) => setQuery(e.target.value)} />}
        {!empty && <select className="field po-select" aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value as StatusFilter)}>
          <option value="all">All statuses</option>
          {ALL_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
          <option value="ended">Ended (rejected or cancelled)</option>
        </select>}
        <LiveStatus gate={gate} />
        <span className="spacer" />
        {!empty && (
          <button type="button" className="btn primary" disabled={!mirrored} title={mirrored ? "A purchase request, written to Omega Star" : "Sign in to an Omega Star server that keeps purchase orders"} onClick={startNew}>
            <Plus aria-hidden /> New request
          </button>
        )}
      </div>
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        {mirrored ? (
          <Body
            orders={orders}
            query={query}
            setQuery={setQuery}
            filter={filter}
            setFilter={setFilter}
            sort={sort}
            setSort={setSort}
            selected={selected}
            select={select}
            creating={creating}
            prefill={prefill}
            startNew={startNew}
            closeNew={closeNew}
            open={open}
          />
        ) : (
          <div className="po-pad">
            <Empty title="Purchase orders aren't available on this server yet">
              They show up here once the server is updated.
              <MoreDetails label="Which server">{hostOf(gate.status.serverUrl)} has no procurement area.</MoreDetails>
            </Empty>
          </div>
        )}
      </SignInGate>
    </div>
  );
}

interface BodyProps {
  orders: Order[];
  query: string;
  setQuery(q: string): void;
  filter: StatusFilter;
  setFilter(f: StatusFilter): void;
  sort: { key: SortKey; dir: 1 | -1 };
  setSort(key: SortKey, dir: 1 | -1): void;
  selected: string | null;
  select(id: string | null): void;
  creating: boolean;
  prefill: Prefill | null;
  startNew(): void;
  closeNew(): void;
  open(p: PageRef): void;
}

const COLUMNS: { key: SortKey; label: string; cls: string; right?: boolean; first: 1 | -1 }[] = [
  { key: "id", label: "Order", cls: "po-c-order", first: -1 },
  { key: "amount", label: "Amount", cls: "po-c-amt", right: true, first: -1 },
  { key: "needBy", label: "Need by", cls: "po-c-need", first: 1 },
  { key: "status", label: "Status", cls: "po-c-status", first: 1 },
];

function Body({ orders, query, setQuery, filter, setFilter, sort, setSort, selected, select, creating, prefill, startNew, closeNew, open }: BodyProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const visibleRows = useMemo(() => sortOrders(orders.filter((o) => passesFilter(o, filter) && matchesQuery(o, query)), sort.key, sort.dir), [orders, filter, query, sort]);
  const current = orders.find((o) => o.id === selected) ?? null;
  const hiddenByFilter = !!current && !visibleRows.includes(current);
  const panelOpen = creating || current !== null;
  const closePanel = () => (creating ? closeNew() : select(null));

  const onSort = (key: SortKey) => {
    const c = COLUMNS.find((x) => x.key === key)!;
    setSort(key, sort.key === key ? (sort.dir === 1 ? -1 : 1) : c.first);
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || visibleRows.length === 0) return;
    e.preventDefault();
    const i = visibleRows.findIndex((o) => o.id === selected);
    const next = e.key === "ArrowDown" ? Math.min(visibleRows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    const id = visibleRows[next].id;
    select(id);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-key="${id}"] .po-row-btn`)?.focus({ preventScroll: false }));
  };

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && panelOpen) {
      e.stopPropagation();
      closePanel();
    }
  };

  return (
    <div className="po-body" onKeyDown={onRootKey}>
      {orders.length > 0 && <Pipeline orders={orders} filter={filter} setFilter={setFilter} />}

      <div className={`po-main${panelOpen ? " with-panel" : ""}`}>
        <div className="po-list" ref={listRef} onKeyDown={onListKey} aria-label="Requests" role="region">
          {hiddenByFilter && (
            <div className="po-hidden-note" role="status">
              <span>
                <b>{poTitle(current).text}</b> is hidden by the {filter !== "all" ? "status filter" : "search"}.
              </span>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setFilter("all");
                  setQuery("");
                }}
              >
                Show anyway
              </button>
            </div>
          )}
          {visibleRows.length === 0 ? (
            <ListEmpty
              total={orders.length}
              startNew={startNew}
              clear={() => {
                setQuery("");
                setFilter("all");
              }}
            />
          ) : (
            <table className="table po-table">
              <colgroup>
                {COLUMNS.map((c) => (
                  <col key={c.key} className={c.cls} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className={`${c.cls}${c.right ? " po-r" : ""}`} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                      <button type="button" className="po-th" onClick={() => onSort(c.key)}>
                        {c.label}
                        {sort.key === c.key && (sort.dir === 1 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((o) => (
                  <OrderRow key={o.id} o={o} selected={o.id === selected} onSelect={() => select(o.id)} />
                ))}
              </tbody>
            </table>
          )}
          <span className="po-sr" aria-live="polite">
            {current && !creating ? `Showing ${poTitle(current).text}` : ""}
          </span>
        </div>

        {creating && (
          <aside className="po-panel" aria-label="New purchase request">
            <NewRequestForm orders={orders} prefill={prefill} onCancel={closePanel} onCreated={(id) => (setFilter("all"), select(id))} />
          </aside>
        )}
        {!creating && current && (
          <aside className="po-panel" aria-label="Request detail">
            <Detail key={current.id} order={current} onClose={closePanel} open={open} />
          </aside>
        )}
      </div>
    </div>
  );
}

function OrderRow({ o, selected, onSelect }: { o: Order; selected: boolean; onSelect(): void }) {
  const id = poLabel(o);
  const title = poTitle(o);
  const r = receipt(o.lines);
  const showReceipt = r && r.known && (o.status === "ordered" || o.status === "received" || o.status === "closed" || r.received > 0);
  return (
    <tr data-key={o.id} className={selected ? "sel" : undefined} aria-selected={selected} onClick={onSelect}>
      <td className="po-c-order">
        <button type="button" className={`po-row-btn${title.derived ? " derived" : ""}`} onClick={(e) => (e.stopPropagation(), onSelect())} title={title.text}>
          {title.text}
        </button>
        <div className="po-row-meta">
          <span className={id.placeholder ? "po-ph" : "mono"}>{id.text}</span>
          {o.vendor && <span>{o.vendor}</span>}
          {/* Beside the open panel the row is narrow: the requester waits in the panel (R1 #36). */}
          {o.requester && <span className="po-row-req">{o.requester}</span>}
          <span className="po-row-src">{o.source === "omegastar" ? "Omega Star" : SOURCE_LABEL[o.source]}</span>
        </div>
      </td>
      <td className="po-c-amt po-r">{fmtMoney(o.total, o.currency)}</td>
      <td className={`po-c-need${o.needBy ? "" : " none"}`}>{o.needBy ? <><span className="po-need-k">Need by </span>{fmtDate(o.needBy)}</> : <span className="muted">—</span>}</td>
      <td className="po-c-status">
        <PoStatusPill status={o.status} />
        {showReceipt && r && <div className={`po-row-rcv${r.open > 0 ? "" : " full"}`}>{r.lines === 1 ? `${fmtN(r.received)} of ${fmtN(r.ordered)} received` : `${r.done} of ${r.lines} lines received`}</div>}
      </td>
    </tr>
  );
}

/** Requested 2 › Approved 1 › Ordered 2 ($250) › Received 1 › Closed · Ended 1: one line that wraps. */
function Pipeline({ orders, filter, setFilter }: { orders: Order[]; filter: StatusFilter; setFilter(f: StatusFilter): void }) {
  const stages = pipeline(orders);
  const ended = stages.filter((s) => ENDED.includes(s.status)).reduce((n, s) => n + s.count, 0);
  const seg = (f: StatusFilter, label: string, count: number, total: number | null | undefined, tone: string) => (
    <button key={f} type="button" className={`po-seg${filter === f ? " on" : ""}${count ? "" : " zero"}`} aria-pressed={filter === f} data-stage={f} onClick={() => setFilter(filter === f ? "all" : f)}>
      <span className={`po-seg-dot ${tone}`} aria-hidden />
      <span className="po-seg-l">{label}</span>
      <span className="po-seg-n">{count}</span>
      {total !== undefined && count > 0 && (
        <span className="po-seg-t" title={total === null ? "No totals on these orders" : `${fmtMoney(total)} in USD orders`}>
          {total === null ? "—" : fmtMoneyCompact(total)}
        </span>
      )}
    </button>
  );
  return (
    <div className="po-pipeline" role="group" aria-label="Pipeline">
      {STAGES.map((s, i) => {
        const st = stages.find((x) => x.status === s)!;
        return (
          <span className="po-seg-wrap" key={s}>
            {i > 0 && <ChevronRight className="po-sep" aria-hidden />}
            {seg(s, STATUS_LABEL[s], st.count, st.total, s)}
          </span>
        );
      })}
      <span className="po-seg-gap" aria-hidden />
      {seg("ended", "Ended", ended, undefined, "ended")}
    </div>
  );
}

function ListEmpty({ total, clear, startNew }: { total: number; clear(): void; startNew(): void }) {
  if (!total)
    return (
      <div className="po-pad">
        <Empty
          title="No purchase orders yet"
          icon={FileText}
          action={
            <button type="button" className="btn primary" onClick={startNew}>
              <Plus aria-hidden /> New request
            </button>
          }
        >
          Orders from Ramp and InvenTree appear here automatically.
        </Empty>
      </div>
    );
  return (
    <div className="po-pad">
      <Empty
        title="No requests match"
        action={
          <button type="button" className="btn" onClick={clear}>
            Clear filters
          </button>
        }
      >
        Try a different search or status, or start a new request.
      </Empty>
    </div>
  );
}

// ---------- detail ----------

interface HistoryEntry {
  at: string;
  action: string;
  status: PoStatus | null;
  note: string | null;
}

const entityPart = (id: string): PageRef => ({ kind: "os.entity", params: { type: "part", id } });

function Detail({ order: o, onClose, open }: { order: Order; onClose(): void; open(p: PageRef): void }) {
  const row = useRow("purchase_orders", o.id);
  // A request still on its way to the server (no PO number yet) has no history to read.
  const onServer = !!row && (row.po_number !== null || row.source !== "omegastar");
  const history = useQuery<HistoryEntry[]>(onServer ? `/purchase-orders/${o.id}/history` : null);
  const steps = Array.isArray(history.data) ? history.data : [];
  const label = poLabel(o);
  const title = poTitle(o);
  const r = receipt(o.lines);
  const ordered = o.status === "ordered" || o.status === "received" || o.status === "closed";
  return (
    <div className="po-detail">
      <header className="po-dhead">
        <div className="po-dhead-top">
          <span className="po-kind">Purchase order</span>
          <PoStatusPill status={o.status} />
          <span className="spacer" />
          <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
            <X aria-hidden />
          </button>
        </div>
        <h2 className={`po-h${title.derived ? " derived" : ""}`}>{title.text}</h2>
        <div className="po-dmeta">
          {label.placeholder ? <span className="po-ph">{label.text}</span> : <Code value={label.text} />}
          {o.vendor && <span>{o.vendor}</span>}
          <span className="po-dmeta-src">
            <SourceMark source={o.source} /> {SOURCE_LABEL[o.source]}
          </span>
        </div>
        {row && <Actions o={o} row={row} title={title.text} />}
      </header>

      <div className="po-dbody">
        {r && (ordered || r.received > 0) && <ReceiptFact r={r} />}
        <ReceivedLots o={o} open={open} />
        <OrderFacts o={o} />
        <Lines o={o} open={open} />
        <section className="po-sec" aria-label="Status">
          <h3 className="po-sec-h">Status</h3>
          <ol className="po-tl">
            {timeline(o, steps).map((s) => (
              <li key={s.status} className={`${s.state}${ENDED.includes(s.status) ? ` end ${s.status}` : ""}`} aria-current={s.state === "now" ? "step" : undefined}>
                <span className="po-tl-dot">{s.state === "done" ? <Check aria-hidden /> : ENDED.includes(s.status) ? <X aria-hidden /> : null}</span>
                <span className="po-tl-name">
                  {STATUS_LABEL[s.status]}
                  {s.state === "now" && !ENDED.includes(s.status) && <span className="po-now">Now</span>}
                </span>
                <span className="po-tl-at">{s.how ? `${s.how}${s.at ? ` on ${fmtDate(s.at)}` : ""}` : s.at ? <When ts={s.at} /> : ""}</span>
              </li>
            ))}
          </ol>
          {steps.some((h) => h.note) && (
            <ul className="po-tl-notes">
              {steps
                .filter((h) => h.note)
                .map((h, i) => (
                  <li key={i}>
                    <b>{h.status ? STATUS_LABEL[h.status] : "Note"}:</b> {h.note}
                  </li>
                ))}
            </ul>
          )}
        </section>
        {o.notes.trim() && (
          <section className="po-sec" aria-label="Notes">
            <h3 className="po-sec-h">Notes</h3>
            <p className="po-notes">{o.notes}</p>
          </section>
        )}
      </div>
    </div>
  );
}

/** Approve / Mark ordered / … in the header; Reject… and Cancel order… ask first, with an optional reason. */
function Actions({ o, row, title }: { o: Order; row: PurchaseOrder; title: string }) {
  const [busy, setBusy] = useState<PoStatus | null>(null);
  const [error, setError] = useState<{ status: PoStatus; e: unknown } | null>(null);
  const [confirm, setConfirm] = useState<PoStatus | null>(null);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const next = nextStatus(o.status);
  const end = endStatus(o.status);

  const move = async (status: PoStatus, note?: string) => {
    setBusy(status);
    setError(null);
    try {
      await setOrderStatus(row, status, note?.trim() || undefined);
      setConfirm(null);
      setReason("");
    } catch (e) {
      setError({ status, e });
    } finally {
      setBusy(null);
    }
  };

  if (!o.editable)
    return (
      <div className="po-managed">
        Managed in {SOURCE_LABEL[o.source]}.
        {o.externalUrl && (
          <a href={o.externalUrl} target="_blank" rel="noreferrer" className="po-ext">
            Open in {SOURCE_LABEL[o.source]} <ExternalLink aria-hidden />
          </a>
        )}
      </div>
    );

  const words = error ? errorWords(error.e) : null;
  return (
    <>
      {confirm ? (
        <div className="po-confirm" role="group" aria-label={confirm === "rejected" ? "Reject request" : "Cancel order"}>
          <p>
            {confirm === "rejected" ? "Reject" : "Cancel"} <b>{title}</b>? It can't be reopened afterwards.
          </p>
          <label htmlFor={reasonId} className="po-lbl">
            Reason (optional, kept in its history)
          </label>
          <input id={reasonId} className="field" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus onKeyDown={(e) => e.key === "Enter" && void move(confirm, reason)} />
          <div className="po-actions">
            <button type="button" className="btn danger" disabled={!!busy} onClick={() => void move(confirm, reason)}>
              {confirm === "rejected" ? "Reject" : "Cancel order"}
            </button>
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => (setConfirm(null), setReason(""))}>
              Keep it
            </button>
          </div>
        </div>
      ) : next || end ? (
        <div className="po-actions">
          {next && (
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => void move(next)}>
              {busy === next ? "Saving…" : MOVE_LABEL[next]}
            </button>
          )}
          {end && (
            <button type="button" className="btn" disabled={!!busy} onClick={() => (setError(null), setConfirm(end))}>
              {MOVE_LABEL[end]}
            </button>
          )}
        </div>
      ) : (
        <p className="po-managed">{ENDED.includes(o.status) ? `This order was ${STATUS_LABEL[o.status].toLowerCase()}; nothing more to do.` : "Closed; nothing more to do."}</p>
      )}
      {error && words && (
        <ErrorNote title={`Couldn't ${MOVE_VERB[error.status]}`} detail={words.detail}>
          {words.text}
        </ErrorNote>
      )}
    </>
  );
}

/** "12 of 20 received · 8 still to come", with a meter. */
function ReceiptFact({ r }: { r: Receipt }) {
  if (!r.known)
    return (
      <div className="po-receipt" aria-label="Received">
        <span className="muted">The source doesn't say how much has arrived.</span>
      </div>
    );
  const pct = r.ordered > 0 ? Math.min(100, (r.received / r.ordered) * 100) : 0;
  // One line: its quantities. Several: lines received in full (different parts don't add up).
  const one = r.lines === 1;
  const text =
    r.received === 0
      ? one
        ? `Nothing received yet · ${fmtN(r.ordered)} to come`
        : `Nothing received yet on ${r.lines} lines`
      : r.open === 0
        ? one
          ? `All ${fmtN(r.ordered)} received`
          : `All ${r.lines} lines received`
        : one
          ? `${fmtN(r.received)} of ${fmtN(r.ordered)} received · ${fmtN(r.open)} still to come`
          : `${r.done} of ${r.lines} lines received in full`;
  return (
    <div className="po-receipt" aria-label="Received">
      <span className={`po-receipt-t${r.open === 0 ? " full" : ""}`}>{text}</span>
      <span className="po-meter" aria-hidden>
        <i style={{ width: `${one ? pct : (r.done / r.lines) * 100}%` }} />
      </span>
    </div>
  );
}

/** "2 lots received → Open in Inbound": the lots booked against this order's NetSuite PO / PO number. */
function ReceivedLots({ o, open }: { o: Order; open(p: PageRef): void }) {
  const lots = useTable("lots");
  const mine = useMemo(() => {
    const keys = [o.netsuitePo, o.number].filter((k): k is string => !!k && !!k.trim()).map((k) => k.trim().toLowerCase());
    return keys.length ? lots.filter((l: Lot) => !!l.netsuite_po_ref && keys.includes(l.netsuite_po_ref.trim().toLowerCase())) : [];
  }, [lots, o.netsuitePo, o.number]);
  if (!mine.length) return null;
  const key = mine[0].netsuite_po_ref!.trim();
  return (
    <div className="po-lots">
      <span>
        <b>{mine.length}</b> {mine.length === 1 ? "lot" : "lots"} received against this order
      </span>
      <button type="button" className="btn" onClick={() => open({ kind: "procurement.inbound", params: { sel: `po:${key}` } })}>
        Open in Inbound <ArrowRight aria-hidden />
      </button>
    </div>
  );
}

/** Who · When · Where it's tracked; empty fields are left out (listed once under More details). */
function OrderFacts({ o }: { o: Order }) {
  const groups: { name: string; facts: [string, ReactNode][] }[] = [
    { name: "Who", facts: [["Vendor", o.vendor], ["Requester", o.requester]] },
    { name: "When", facts: [["Need by", o.needBy ? fmtDate(o.needBy) : ""], ["Ordered", o.orderedAt ? fmtDate(o.orderedAt) : ""]] },
    {
      name: "Where it's tracked",
      facts: [
        ["NetSuite PO", o.netsuitePo ? <Code value={o.netsuitePo} /> : ""],
        ["Project", o.project],
        ["Category", o.category],
      ],
    },
  ];
  const missing = groups.flatMap((g) => g.facts.filter(([k, v]) => k && !v).map(([k]) => k));
  return (
    <section className="po-sec po-facts" aria-label="Details">
      {groups.map((g) => {
        const shown = g.facts.filter(([k, v]) => k && v);
        if (!shown.length) return null;
        return (
          <div key={g.name} className="po-fgroup">
            <h3 className="po-sec-h">{g.name}</h3>
            <dl className="po-kv">
              {shown.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
      <details className="po-more">
        <summary>
          <ChevronRight aria-hidden /> More details
        </summary>
        <dl className="po-kv">
          <div>
            <dt>Created</dt>
            <dd>{fmtDate(o.createdAt)}</dd>
          </div>
          <div>
            <dt>Omega Star id</dt>
            <dd>
              <Code value={o.id} truncate="middle" />
            </dd>
          </div>
          {missing.length > 0 && (
            <div>
              <dt>Not set</dt>
              <dd className="muted">{missing.join(", ")}</dd>
            </div>
          )}
        </dl>
      </details>
    </section>
  );
}

const refOf = (l: Line) => ({ partId: null, partNumber: l.part });

function Lines({ o, open }: { o: Order; open(p: PageRef): void }) {
  const refs = useMemo(() => o.lines.filter((l) => l.part.trim()).map(refOf), [o.lines]);
  const { views } = useWarehouses(refs);
  const allNone = refs.length > 1 && noneStocked(views);
  const sum = linesTotal(o.lines);
  const ordered = o.status === "ordered" || o.status === "received" || o.status === "closed";
  return (
    <section className="po-sec" aria-label="Line items">
      <h3 className="po-sec-h">
        Line items <span className="h-count">{o.lines.length}</span>
      </h3>
      {allNone && <p className="wh-stock muted">None of these parts are stocked in the warehouse.</p>}
      {o.lines.length === 0 ? (
        <p className="muted po-notes">No lines on this order.</p>
      ) : (
        <ul className="po-lcards">
          {o.lines.map((l) => {
            const t = lineTotal(l);
            const got = l.received ?? 0;
            const showRcv = l.qty !== null && (ordered || got > 0);
            const pct = l.qty ? Math.min(100, (got / l.qty) * 100) : 0;
            return (
              <li key={l.id} className="po-lcard">
                <div className="po-lc-top">
                  {l.partId ? (
                    <button type="button" className="po-part-link" onClick={() => open(entityPart(l.partId!))} title="Open the part">
                      {l.part}
                    </button>
                  ) : l.part ? (
                    <Code value={l.part} />
                  ) : null}
                  <span className="spacer" />
                  {t !== null && <span className="po-lc-total">{fmtMoney(t, o.currency)}</span>}
                </div>
                {l.desc && (
                  <div className="po-lc-desc" title={l.desc}>
                    {l.desc}
                  </div>
                )}
                <div className="po-lc-qty">
                  <span>
                    {/* Nothing is ordered until the PO is: a request's line says "Qty 4" (R1 #17). */}
                    {ordered ? "Ordered" : "Qty"} <b>{l.qty === null ? "—" : fmtN(l.qty)}</b>
                  </span>
                  {showRcv && l.qty !== null && (
                    <>
                      <span>
                        Received <b>{l.received === null ? "—" : fmtN(got)}</b>
                      </span>
                      <span>
                        Open <b className={l.qty - got > 0 ? "" : "po-ok"}>{l.received === null ? "—" : fmtN(Math.max(0, l.qty - got))}</b>
                      </span>
                    </>
                  )}
                  <span className="muted">{l.unit === null ? "no unit price" : `${fmtMoney(l.unit, o.currency)} each`}</span>
                </div>
                {showRcv && l.received !== null && (
                  <span className="po-meter" aria-hidden>
                    <i style={{ width: `${pct}%` }} />
                  </span>
                )}
                {l.part.trim() && <StockLine part={refOf(l)} w={views.get(`pn:${l.part.trim().toLowerCase()}`) ?? null} quietNone={allNone} />}
              </li>
            );
          })}
        </ul>
      )}
      <div className="po-total">
        <span>Total</span>
        <strong data-testid="po-total">{o.total === null && sum === null ? <span className="muted" title="Some lines have no price">Not priced</span> : fmtMoney(o.total ?? sum, o.currency)}</strong>
      </div>
    </section>
  );
}

// ---------- new request ----------

interface DraftLine {
  part: string;
  desc: string;
  qty: string;
  unit: string;
}
const blankLine = (): DraftLine => ({ part: "", desc: "", qty: "", unit: "" });

function Field({ label, error, children }: { label: string; error?: string; children(id: string): ReactNode }) {
  const id = useId();
  return (
    <div className="po-lbl">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error && <em className="po-err">{error}</em>}
    </div>
  );
}

const distinct = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const qtyOf = (s: string) => (s.trim() === "" ? 0 : Number(s));

function NewRequestForm({ orders, prefill, onCreated, onCancel }: { orders: Order[]; prefill: Prefill | null; onCreated(id: Id): void; onCancel(): void }) {
  const vendors = useTable("vendors");
  const people = useTable("people");
  const parts = useTable("parts");
  const [f, setF] = useState({ vendor: "", title: prefill ? prefill.title || prefill.desc || prefill.part : "", requester: "", needBy: "", project: "", notes: "" });
  const [lines, setLines] = useState<DraftLine[]>(() => (prefill ? [{ part: prefill.part, desc: prefill.desc, qty: prefill.qty, unit: "" }] : [blankLine()]));
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const listIds = { vendors: useId(), projects: useId(), parts: useId() };
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const parsed = lines.map((l) => ({ part: l.part, desc: l.desc, qty: qtyOf(l.qty), unit: l.unit.trim() === "" ? null : Number(l.unit) }));
  const filled = parsed.filter((l) => l.part.trim() || l.desc.trim());
  const total = filled.length ? linesTotal(filled) : null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setLine = (i: number, k: keyof DraftLine, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  /** A typed part number fills the description from the catalog. */
  const setPart = (i: number, v: string) => {
    const hit = parts.find((p) => p.part_number.toLowerCase() === v.trim().toLowerCase());
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, part: v, desc: l.desc || (hit?.name ?? "") } : l)));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const req: NewRequest = { ...f, lines: parsed };
    const errs = validateRequest(req);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFailed(null);
    try {
      const real = parsed.filter((l) => l.part.trim() || l.desc.trim() || l.qty || l.unit !== null);
      const row = await createOrder({ ...req, lines: real }, people);
      onCreated(row.id);
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  const words = failed ? errorWords(failed) : null;

  return (
    <form className="po-form" onSubmit={(e) => void submit(e)} noValidate>
      <div className="po-dhead-top">
        <strong className="po-form-h">New purchase request</strong>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onCancel}>
          <X aria-hidden />
        </button>
      </div>
      {prefill && <p className="po-fine">Prefilled from the bill of materials. Check the quantity and pick a vendor.</p>}

      <Field label="Vendor" error={errors.vendor}>
        {(id) => <input ref={first} id={id} className="field" list={listIds.vendors} value={f.vendor} onChange={set("vendor")} aria-invalid={!!errors.vendor} />}
      </Field>
      <datalist id={listIds.vendors}>
        {distinct(vendors.map((v) => v.name)).map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <Field label="Title" error={errors.title}>
        {(id) => <input id={id} className="field" placeholder="What it's for, e.g. Spare lenses for unit 14" value={f.title} onChange={set("title")} aria-invalid={!!errors.title} />}
      </Field>
      <div className="po-row2">
        <Field label="Requester (optional)">
          {(id) => <input id={id} className="field" placeholder="You" value={f.requester} onChange={set("requester")} />}
        </Field>
        <Field label="Need by (optional)" error={errors.needBy}>
          {(id) => (
            <span className={`po-date${f.needBy ? "" : " is-empty"}`}>
              <input id={id} className="field" type="date" value={f.needBy} onChange={set("needBy")} aria-invalid={!!errors.needBy} />
              <span className="po-date-ph" aria-hidden>
                No date
              </span>
            </span>
          )}
        </Field>
      </div>
      <Field label="Project (optional)">
        {(id) => <input id={id} className="field" list={listIds.projects} value={f.project} onChange={set("project")} />}
      </Field>
      <datalist id={listIds.projects}>
        {distinct(orders.map((o) => o.project)).map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      <h3 className="po-sec-h">Line items</h3>
      <datalist id={listIds.parts}>
        {parts.slice(0, 2000).map((p) => (
          <option key={p.id} value={p.part_number}>
            {p.name}
          </option>
        ))}
      </datalist>
      <ol className="po-flines">
        {lines.map((l, i) => {
          const t = lineTotal(parsed[i]);
          return (
            <li className="po-fline" key={i}>
              <div className="po-fline-a">
                <label className="po-mini">
                  <span>Part no.</span>
                  <input className="field mono" list={listIds.parts} aria-label={`Part no. ${i + 1}`} value={l.part} onChange={(e) => setPart(i, e.target.value)} />
                </label>
                <label className="po-mini grow">
                  <span>Description</span>
                  <input className="field" aria-label={`Description ${i + 1}`} value={l.desc} onChange={(e) => setLine(i, "desc", e.target.value)} />
                </label>
              </div>
              <div className="po-fline-b">
                <label className="po-mini">
                  <span>Qty</span>
                  <input className="field po-num" inputMode="decimal" placeholder="1" aria-label={`Qty ${i + 1}`} value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} />
                </label>
                <label className="po-mini">
                  <span>Unit price ($)</span>
                  <input className="field po-num" inputMode="decimal" placeholder="Unknown" aria-label={`Unit price ${i + 1}`} value={l.unit} onChange={(e) => setLine(i, "unit", e.target.value)} />
                </label>
                <span className="po-mini po-fline-t">
                  <span>Line total</span>
                  <b>{t === null || !parsed[i].qty ? "—" : fmtMoney(t)}</b>
                </span>
                <button type="button" className="btn icon ghost" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {errors.lines && <em className="po-err">{errors.lines}</em>}
      <div className="po-form-foot">
        <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blankLine()])}>
          <Plus aria-hidden /> Add line
        </button>
        <span className="spacer" />
        <span className="muted">Total</span>
        <strong data-testid="po-form-total">{fmtMoney(total)}</strong>
      </div>

      <Field label="Notes (optional)">
        {(id) => <textarea id={id} className="field po-ta" rows={2} value={f.notes} onChange={set("notes")} />}
      </Field>

      <div className="po-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Submitting…" : "Submit request"}
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Discard
        </button>
      </div>
      {words && (
        <ErrorNote title="Couldn't create the request" detail={words.detail}>
          {words.text}
        </ErrorNote>
      )}
      <p className="muted po-fine">Saved to Omega Star as a request; it gets its PO number there.</p>
    </form>
  );
}
