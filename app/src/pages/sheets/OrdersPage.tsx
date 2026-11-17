// procurement.orders: Omegastar's purchase orders, live from the mirror (vendors, orders, lines), as
// their lifetime (declutter DESIGN §5): one header (New request), the strip Requested → Approved →
// Ordered → Received → Closed (rejected / cancelled fold into Closed; "partly received" flags Ordered),
// then orders grouped by vendor (or status), one line each with its amount. Requests made here are
// written to Omegastar; orders imported from Ramp / InvenTree are read-only and open outside.
// Tab params: selected, status (a stage; old values still land), q, group=status, sort, dir, and
// new=1 (+ part, qty, desc, title) for a prefilled request.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ArrowRight, Check, ChevronRight, CircleDot, ExternalLink, Package, Plus, Search, ShoppingCart, Trash2, X } from "lucide-react";
import type { PageProps } from "../types";
import type { PageRef } from "../../omega/types";
import { useQuery, useRow, useTable, type Id, type Lot, type PurchaseOrder } from "../../omega/data";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { hostOf } from "../../shell/osFormat";
import { Code, Empty, ErrorNote, MoreDetails, Segmented, Status, statusWord, When } from "../../ui/human";
import { Badge, Empty as FlowEmpty, FlowPage, GroupedList, PageHeader, StageStrip, toneOf, type GroupDef, type ListRow, type Mix, type Stage } from "../../ui/flow";
import {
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
  parseSort,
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
  type Status as PoStatus,
} from "./orders/model";
import { createOrder, procurementMirrored, setOrderStatus } from "./orders/omegastar";
import { errorWords } from "./orders/errors";
import { noneStocked, StockLine, useWarehouses } from "./live/Warehouse";
import { OutsideLink } from "./live/OutsideLink";
import { useColumns, useSections } from "../../platform/layout/hooks";
import { useZipPoIndex, zipWaiting, ZipHeaderLink, ZipMark, ZipOrderSection, type ZipPoIndex } from "../zip/integrations";
import { SectionList } from "../../platform/sections/SectionList";
import "./InventoryPage.css";
import "./OrdersPage.css";

const PO = "purchase_order";
const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
// Order lines carry no unit of their own (a reel, a box, a metre…), so quantities are plain numbers.
const fmtN = (n: number) => qtyFmt.format(n);
const PAGE = "page:procurement.orders";
/** The list rows' fields: the layout may hide the status badge or the total (a row always has its title). */
const LIST_AT = `${PAGE}/section:list`;
const FIELDS = [{ id: "title" }, { id: "status" }, { id: "total" }] as const;
/** The request panel's own sections, in layout order. */
const DETAIL_AT = `${PAGE}/section:detail`;
const TIP = "Purchase requests from ask to arrival. Orders from Ramp and InvenTree appear here automatically (read-only); requests made here are written to Omega Star.";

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

// ---------- the strip ----------

/** The strip's stages: the five steps; a rejected or cancelled order is on Closed. */
export type PoStage = Exclude<PoStatus, "rejected" | "cancelled">;
export const stageOfOrder = (o: Pick<Order, "status">): PoStage => (ENDED.includes(o.status) ? "closed" : (o.status as PoStage));
const STAGE_HINT: Record<PoStage, string> = {
  requested: "Asked for, waiting for approval.",
  approved: "Approved, not ordered from the vendor yet.",
  ordered: "Ordered from the vendor, not all here yet.",
  received: "Everything ordered has arrived.",
  closed: "Done. Rejected and cancelled requests are here too.",
};
/** The strip's selection from `status=`: a stage, or all. Old links (ended, rejected, cancelled) land on Closed. */
export function stageFromStatus(v: string | undefined): PoStage | null {
  if (!v || v === "all") return null;
  if (v === "ended" || ENDED.includes(v as PoStatus)) return "closed";
  return STAGES.includes(v as PoStatus) ? (v as PoStage) : null;
}
/** Ordered with some lines (or some quantity) in, some still to come. */
export const partlyReceived = (o: Order) => {
  const r = receipt(o.lines);
  return o.status === "ordered" && !!r && r.known && r.received > 0 && r.open > 0;
};
/** Needed by a day already gone and not here yet. */
export const isLate = (o: Order, today = new Date().toISOString().slice(0, 10)) => !!o.needBy && o.needBy.slice(0, 10) < today && (o.status === "requested" || o.status === "approved" || o.status === "ordered");

/** "$1,250" for the known USD totals of some orders (rejected and cancelled ones don't count); "" when none has one. */
function sumOf(orders: readonly Order[]): string {
  const priced = orders.filter((o) => o.currency === "USD" && o.total !== null && !ENDED.includes(o.status));
  return priced.length ? fmtMoneyCompact(priced.reduce((n, o) => n + (o.total ?? 0), 0)) : "";
}

// ---------- the page ----------

export default function OrdersPage({ tab, setParams, open }: PageProps) {
  const gate = useOsGate();
  const orders = useOrders();
  const mirrored = gate.signedIn && (orders.length > 0 || procurementMirrored());
  const params = tab.page.params ?? {};
  const stage = stageFromStatus(params.status);
  const query = params.q ?? "";
  const byStatus = params.group === "status";
  const sort = parseSort(params.sort, params.dir);
  const selected = params.selected || null;
  const creating = params.new === "1";
  const empty = orders.length === 0;
  const prefill: Prefill | null = creating && (params.part || params.desc) ? { part: params.part ?? "", qty: params.qty ?? "", desc: params.desc ?? "", title: params.title ?? "" } : null;

  const setStage = useCallback((s: PoStage | null) => setParams({ status: s ?? "" }), [setParams]);
  const setQuery = useCallback((q: string) => setParams({ q }), [setParams]);
  const select = useCallback((id: string | null) => setParams({ selected: id ?? "", new: "", part: "", qty: "", desc: "", title: "" }), [setParams]);
  const startNew = () => setParams({ new: "1", selected: "" });
  const closeNew = () => setParams({ new: "", part: "", qty: "", desc: "", title: "" });
  const late = useMemo(() => orders.filter((o) => isLate(o)).length, [orders]);
  const zip = useZipPoIndex(mirrored);
  const zipLink = zipWaiting(zip.summary) ? <ZipHeaderLink key="zip" index={zip} open={open} /> : null;

  return (
    <FlowPage width="wide" className="po">
      <PageHeader
        title="Purchase orders"
        badges={
          late > 0 ? (
            <Badge tone="warn" count={late} tip="Needed by a day that has passed, and not here yet.">
              late
            </Badge>
          ) : null
        }
        tip={TIP}
        actions={
          // With no orders at all, the empty state carries the one New request (R1 #37, R5 F40).
          !empty && gate.signedIn
            ? [
                <button key="new" type="button" className="btn primary" disabled={!mirrored} title={mirrored ? "A purchase request, written to Omega Star" : "Sign in to an Omega Star server that keeps purchase orders"} onClick={startNew}>
                  <Plus aria-hidden /> New request
                </button>,
                zipLink,
              ]
            : zipLink ?? undefined
        }
      />
      <div className="po-body">
        <SignInGate skeleton={<GateSkeleton rows={10} />}>
          {mirrored ? (
            <Body
              orders={orders}
              query={query}
              setQuery={setQuery}
              stage={stage}
              setStage={setStage}
              byStatus={byStatus}
              setByStatus={(v) => setParams({ group: v ? "status" : "" })}
              sort={sort}
              sorted={!!params.sort}
              selected={selected}
              select={select}
              creating={creating}
              prefill={prefill}
              startNew={startNew}
              closeNew={closeNew}
              open={open}
              zip={zip}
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
    </FlowPage>
  );
}

interface BodyProps {
  orders: Order[];
  query: string;
  setQuery(q: string): void;
  stage: PoStage | null;
  setStage(s: PoStage | null): void;
  byStatus: boolean;
  setByStatus(v: boolean): void;
  sort: ReturnType<typeof parseSort>;
  /** The tab asked for a sort (sort=…); otherwise rows go by stage. */
  sorted: boolean;
  selected: string | null;
  select(id: string | null): void;
  creating: boolean;
  prefill: Prefill | null;
  startNew(): void;
  closeNew(): void;
  open(p: PageRef): void;
  zip: ZipPoIndex;
}

/** The order's one badge: its status, unless the stage already says it (then only "Partly received" / "Rejected" / "Cancelled"). */
function orderBadge(o: Order, stage: PoStage | null, byStatus: boolean) {
  if (partlyReceived(o))
    return (
      <Badge tone="warn" plain tip="Some of it has arrived; the rest is still to come.">
        Partly received
      </Badge>
    );
  if ((stage && o.status === stage) || (byStatus && !ENDED.includes(o.status))) return null;
  const w = statusWord(PO, o.status);
  return (
    <Badge tone={toneOf(w.tone)} plain tip={w.meaning || undefined}>
      {w.label}
    </Badge>
  );
}

function orderHint(o: Order) {
  const id = poLabel(o);
  return [id.placeholder ? "" : id.text, o.vendor, o.requester, o.needBy ? `need by ${fmtDate(o.needBy)}` : "", o.source === "omegastar" ? "Omega Star" : `from ${SOURCE_LABEL[o.source]}`].filter(Boolean).join(" · ");
}

interface OrderGroup {
  key: string;
  label: string;
  orders: Order[];
}

function groupOrders(list: readonly Order[], byStatus: boolean): OrderGroup[] {
  const m = new Map<string, OrderGroup>();
  for (const o of list) {
    const key = byStatus ? o.status : `v:${o.vendor || ""}`;
    const label = byStatus ? STATUS_LABEL[o.status] : o.vendor || "No vendor yet";
    let g = m.get(key);
    if (!g) m.set(key, (g = { key, label, orders: [] }));
    g.orders.push(o);
  }
  const groups = [...m.values()];
  const order = [...STAGES, ...ENDED];
  return byStatus
    ? groups.sort((a, b) => order.indexOf(a.key as PoStatus) - order.indexOf(b.key as PoStatus))
    : groups.sort((a, b) => Number(a.key === "v:") - Number(b.key === "v:") || b.orders.filter((o) => isLate(o)).length - a.orders.filter((o) => isLate(o)).length || a.label.localeCompare(b.label));
}

const STATUS_ORDER: PoStatus[] = [...STAGES, ...ENDED];
/** Up to this many orders in view, every group starts open; beyond it, the ones with late orders. */
const OPEN_ALL_UNDER = 30;
const byStage = (xs: readonly Order[]) => [...xs].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || (a.id < b.id ? 1 : -1));

function Body({ orders, query, setQuery, stage, setStage, byStatus, setByStatus, sort, sorted, selected, select, creating, prefill, startNew, closeNew, open, zip }: BodyProps) {
  const searched = useMemo(() => orders.filter((o) => matchesQuery(o, query)), [orders, query]);
  // In a group: by stage (what's waiting first), newest first; an explicit sort= from an older tab still applies.
  const visible = useMemo(() => {
    const xs = searched.filter((o) => !stage || stageOfOrder(o) === stage);
    return sorted ? sortOrders(xs, sort.key, sort.dir) : byStage(xs);
  }, [searched, stage, sort, sorted]);
  const shown = new Set<string>(useColumns(LIST_AT, FIELDS).map((f) => f.id));
  const detailShown = useSections(PAGE).some((n) => n.id === "detail");
  const current = orders.find((o) => o.id === selected) ?? null;
  const hiddenByFilter = !!current && !visible.includes(current);
  const panelOpen = creating || (current !== null && detailShown);
  const closePanel = () => (creating ? closeNew() : select(null));

  const stages: Stage[] = STAGES.map((s) => {
    const xs = searched.filter((o) => stageOfOrder(o) === s);
    const partly = s === "ordered" ? xs.filter(partlyReceived).length : 0;
    const total = sumOf(xs);
    return {
      key: s,
      label: STATUS_LABEL[s],
      count: xs.length,
      hint: `${STAGE_HINT[s as PoStage]}${total ? ` ${total} in these orders.` : ""}`,
      ...(partly ? { attention: partly, attentionLabel: "partly received", attentionTone: "warn" as const } : {}),
    };
  });

  const groups: GroupDef[] = groupOrders(visible, byStatus).map((g) => {
    const lines = g.orders.reduce((n, o) => n + (ENDED.includes(o.status) ? 0 : o.lines.length), 0);
    const total = sumOf(g.orders);
    const mix: Mix[] = [
      { label: "late", count: g.orders.filter((o) => isLate(o)).length, tone: "warn" },
      ...(byStatus ? [] : [{ label: "to approve", count: g.orders.filter((o) => o.status === "requested").length, tone: "info" as const }]),
    ];
    const rows: ListRow[] = g.orders.map((o) => {
      const t = poTitle(o);
      return {
        key: o.id,
        title: (
          <>
            <span className={t.derived ? "po-derived" : undefined}>{t.text}</span>
            <ZipMark rec={zip.on ? zip.find(o) : undefined} />
          </>
        ),
        badge: shown.has("status") ? orderBadge(o, stage, byStatus) : null,
        fact: shown.has("total") && o.total !== null ? fmtMoney(o.total, o.currency) : undefined,
        hint: orderHint(o),
        selected: o.id === selected,
        onOpen: () => select(o.id),
      };
    });
    return { key: g.key, label: g.label, rows, mix, fact: [lines ? `${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}` : "", total].filter(Boolean).join(" · "), attention: mix[0].count > 0, open: visible.length <= OPEN_ALL_UNDER || g.orders.some((o) => o.id === selected) };
  });

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && panelOpen) {
      e.stopPropagation();
      closePanel();
    }
  };
  const clear = () => {
    setQuery("");
    setStage(null);
  };

  return (
    <div className="po-wrap" onKeyDown={onRootKey}>
      {orders.length > 0 && (
        <StageStrip
          stages={stages}
          value={stage}
          onSelect={(k) => setStage(k as PoStage | null)}
          label="Order stages"
          noun="order"
          tools={
            <>
              <div className="lt-search inv-search">
                <Search aria-hidden />
                <input className="field" type="search" placeholder="Search orders or parts" aria-label="Search requests" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <Segmented
                size="sm"
                label="Group by"
                value={byStatus ? "status" : "vendor"}
                onChange={(v) => setByStatus(v === "status")}
                options={[
                  { value: "vendor", label: "By vendor" },
                  { value: "status", label: "By status" },
                ]}
              />
            </>
          }
        />
      )}

      <div className={`lt-main po-main${panelOpen ? " with-panel" : ""}${!panelOpen && visible.length === 0 ? " is-empty" : ""}`}>
        <SectionList
          address={PAGE}
          render={{
            list: () => (
              <div className="po-list">
                {hiddenByFilter && (
                  <div className="po-hidden-note" role="status">
                    <span>
                      <b>{poTitle(current).text}</b> is hidden by the {stage ? "stage" : "search"}.
                    </span>
                    <button type="button" className="btn ghost" onClick={clear}>
                      Show anyway
                    </button>
                  </div>
                )}
                {visible.length === 0 ? (
                  <ListEmpty total={orders.length} startNew={startNew} clear={clear} />
                ) : (
                  <GroupedList key={byStatus ? "s" : "v"} groups={groups} label="Requests" rowCap={50} groupCap={20} flush />
                )}
                <span className="h-sr" aria-live="polite">
                  {current && !creating ? `Showing ${poTitle(current).text}` : ""}
                </span>
              </div>
            ),
            detail: () =>
              !creating && current ? (
                <aside className="po-panel" aria-label="Request detail">
                  <Detail key={current.id} order={current} onClose={closePanel} open={open} zip={zip} />
                </aside>
              ) : null,
          }}
        />
        {creating && (
          <aside className="po-panel" aria-label="New purchase request">
            <NewRequestForm orders={orders} prefill={prefill} onCancel={closePanel} onCreated={(id) => (setStage(null), select(id))} />
          </aside>
        )}
      </div>
    </div>
  );
}

/** One line and one action (DESIGN §5): where orders come from is the header's tip, not a second sentence. */
function ListEmpty({ total, clear, startNew }: { total: number; clear(): void; startNew(): void }) {
  if (!total)
    return (
      <div className="po-pad">
        <FlowEmpty
          action={
            <button type="button" className="btn" onClick={startNew}>
              <Plus aria-hidden /> New request
            </button>
          }
        >
          No purchase orders yet
        </FlowEmpty>
      </div>
    );
  return (
    <div className="po-pad">
      <FlowEmpty
        action={
          <button type="button" className="btn" onClick={clear}>
            Show all
          </button>
        }
      >
        No requests match
      </FlowEmpty>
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

function Detail({ order: o, onClose, open, zip }: { order: Order; onClose(): void; open(p: PageRef): void; zip: ZipPoIndex }) {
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
          <span className="spacer" />
          <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
            <X aria-hidden />
          </button>
        </div>
        {/* Title + status on one line; the PO number on hover (DESIGN §1.7). */}
        <div className="po-dtitle">
          <h2 className={`po-h${title.derived ? " derived" : ""}`} title={label.placeholder ? undefined : label.text}>
            {title.text}
          </h2>
          <PoStatusPill status={o.status} />
        </div>
        <div className="po-dmeta">
          {label.placeholder && <span className="po-ph">{label.text}</span>}
          {o.vendor && <span>{o.vendor}</span>}
          <span className="po-dmeta-src">
            <SourceMark source={o.source} /> {SOURCE_LABEL[o.source]}
          </span>
        </div>
        {row && <Actions o={o} row={row} title={title.text} />}
      </header>

      <div className="po-dbody">
        <SectionList
          address={DETAIL_AT}
          render={{
            receipt: () => (r && (ordered || r.received > 0) ? <ReceiptFact r={r} /> : null),
            lots: () => <ReceivedLots o={o} open={open} />,
            zip: (n) => <ZipOrderSection order={o} index={zip} title={n.title} open={open} />,
            details: () => <OrderFacts o={o} />,
            lines: (n) => <Lines o={o} open={open} title={n.title} />,
            status: (n) => <StatusHistory o={o} steps={steps} title={n.title} />,
            notes: (n) =>
              o.notes.trim() && (
                <section className="po-sec" aria-label="Notes">
                  <h3 className="po-sec-h">{n.title ?? "Notes"}</h3>
                  <p className="po-notes">{o.notes}</p>
                </section>
              ),
          }}
        />
      </div>
    </div>
  );
}

/** Where the order is in its life, with who moved it when and any notes they left. */
function StatusHistory({ o, steps, title = "Status" }: { o: Order; steps: HistoryEntry[]; title?: string }) {
  return (
    <section className="po-sec" aria-label="Status">
      <h3 className="po-sec-h">{title}</h3>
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
          <OutsideLink href={o.externalUrl} className="po-ext">
            Open in {SOURCE_LABEL[o.source]} <ExternalLink aria-hidden />
          </OutsideLink>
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

function Lines({ o, open, title = "Line items" }: { o: Order; open(p: PageRef): void; title?: string }) {
  const refs = useMemo(() => o.lines.filter((l) => l.part.trim()).map(refOf), [o.lines]);
  const { views } = useWarehouses(refs);
  const allNone = refs.length > 1 && noneStocked(views);
  const sum = linesTotal(o.lines);
  const ordered = o.status === "ordered" || o.status === "received" || o.status === "closed";
  return (
    <section className="po-sec" aria-label="Line items">
      <h3 className="po-sec-h">
        {title} <span className="h-count">{o.lines.length}</span>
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
