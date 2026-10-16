// procurement.orders: Omegastar's purchase orders, live from the mirror (vendors, orders, lines).
// Requests made here are written to Omegastar; orders imported from Ramp / InvenTree are read-only.

import { Fragment, useCallback, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, ExternalLink, Plus, Trash2, X } from "lucide-react";
import type { PageProps } from "../types";
import { useQuery, useRow, useTable, type Id } from "../../omega/data";
import { GateSkeleton, SignInGate, useOsGate, type OsGate } from "../../shell/SignInGate";
import { hostOf } from "../../shell/osFormat";
import {
  ALL_STATUSES,
  ENDED,
  SOURCE_LABEL,
  STAGES,
  STATUS_LABEL,
  displayId,
  endStatus,
  fmtDate,
  fmtMoney,
  fmtMoneyShort,
  fmtStamp,
  lineTotal,
  linesTotal,
  matchesQuery,
  nextStatus,
  sortOrders,
  stageSummary,
  toOrders,
  validateRequest,
  type FormErrors,
  type NewRequest,
  type Order,
  type SortKey,
  type Status,
} from "./orders/model";
import { createOrder, procurementMirrored, setOrderStatus } from "./orders/omegastar";
import { WarehouseLine } from "./live/Warehouse";
import "./OrdersPage.css";

const PILL: Record<Status, string> = {
  requested: "",
  approved: "warn",
  ordered: "accent",
  received: "ok",
  closed: "",
  rejected: "bad",
  cancelled: "bad",
};

function StatusPill({ status }: { status: Status }) {
  return <span className={`pill ${PILL[status]}`.trim()}>{STATUS_LABEL[status]}</span>;
}

const COLUMNS: { key: SortKey; label: string; right?: boolean }[] = [
  { key: "id", label: "ID" },
  { key: "title", label: "Request" },
  { key: "vendor", label: "Vendor" },
  { key: "amount", label: "Amount", right: true },
  { key: "requester", label: "Requester" },
  { key: "needBy", label: "Need by" },
  { key: "status", label: "Status" },
];

/** The mirrored rows, joined; re-joined only when one of the five tables changes. */
function useOrders(): Order[] {
  const orders = useTable("purchase_orders");
  const vendors = useTable("vendors");
  const lines = useTable("purchase_order_lines");
  const people = useTable("people");
  const parts = useTable("parts");
  return useMemo(() => toOrders({ orders, vendors, lines, people, parts }), [orders, vendors, lines, people, parts]);
}

export default function OrdersPage({ tab, setParams }: PageProps) {
  const gate = useOsGate();
  const orders = useOrders();
  const mirrored = gate.signedIn && (orders.length > 0 || procurementMirrored());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Status | "all">("all");
  const [selected, setSelected] = useState<string | null>(tab.page.params?.selected || null);
  const [creating, setCreating] = useState(false);

  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      setCreating(false);
      setParams({ selected: id ?? "" });
    },
    [setParams],
  );

  return (
    <div className="page po">
      <div className="toolbar">
        <span className="title">Purchase orders</span>
        <input className="field po-search" type="search" placeholder="Search requests, vendors, parts" aria-label="Search requests" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="field po-select" aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value as Status | "all")}>
          <option value="all">All statuses</option>
          {ALL_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <LivePill gate={gate} />
        <span className="spacer" />
        <button
          type="button"
          className="btn primary"
          disabled={!mirrored}
          title={mirrored ? "A purchase request, written to Omegastar" : "Sign in to an Omegastar server that keeps purchase orders"}
          onClick={() => {
            setCreating(true);
            setSelected(null);
          }}
        >
          <Plus aria-hidden /> New request
        </button>
      </div>
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        {mirrored ? (
          <Body orders={orders} query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} selected={selected} select={select} creating={creating} setCreating={setCreating} />
        ) : (
          <div className="empty">
            <h2>Purchase orders aren't on this server yet</h2>
            <p>Omegastar at {hostOf(gate.status.serverUrl)} has no procurement area. Once the server is updated, purchase orders show up here live.</p>
          </div>
        )}
      </SignInGate>
    </div>
  );
}

/** Live · Omegastar (host), as the other live sheets show it. */
function LivePill({ gate }: { gate: OsGate }) {
  if (!gate.signedIn) return null;
  const tone = gate.status.online ? "ok" : "bad";
  const title = `Omegastar at ${gate.status.serverUrl}: purchase orders, vendors and lines, kept live. A new request or a status change is written there.`;
  return (
    <span className={`pill ${tone}`} title={title}>
      {gate.status.online ? "Live" : "Offline"} · Omegastar {hostOf(gate.status.serverUrl)}
    </span>
  );
}

interface BodyProps {
  orders: Order[];
  query: string;
  setQuery(q: string): void;
  filter: Status | "all";
  setFilter(f: Status | "all"): void;
  selected: string | null;
  select(id: string | null): void;
  creating: boolean;
  setCreating(on: boolean): void;
}

function Body({ orders, query, setQuery, filter, setFilter, selected, select, creating, setCreating }: BodyProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "id", dir: -1 });
  const visibleRows = useMemo(() => {
    const rows = orders.filter((o) => (filter === "all" || o.status === filter) && matchesQuery(o, query));
    return sortOrders(rows, sort.key, sort.dir);
  }, [orders, filter, query, sort]);
  const summary = useMemo(() => stageSummary(orders), [orders]);
  const current = orders.find((o) => o.id === selected) ?? null;
  const panelOpen = creating || current !== null;
  const closePanel = () => {
    setCreating(false);
    select(null);
  };

  const onSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "amount" || key === "id" ? -1 : 1 }));

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || visibleRows.length === 0) return;
    e.preventDefault();
    const i = visibleRows.findIndex((o) => o.id === selected);
    const next = e.key === "ArrowDown" ? Math.min(visibleRows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    const id = visibleRows[next].id;
    select(id);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-key="${id}"]`)?.scrollIntoView?.({ block: "nearest" }));
  };

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && panelOpen) {
      e.stopPropagation();
      closePanel();
    }
  };

  return (
    <div className="po-body" onKeyDown={onRootKey}>
      <div className="po-pipeline" role="group" aria-label="Pipeline">
        {summary
          .filter((s) => STAGES.includes(s.status))
          .map((s, i) => (
            <div className="po-stage-wrap" key={s.status}>
              {i > 0 && <ChevronRight className="po-sep" aria-hidden />}
              <button type="button" className={`po-stage${filter === s.status ? " on" : ""}`} aria-pressed={filter === s.status} data-stage={s.status} onClick={() => setFilter(filter === s.status ? "all" : s.status)}>
                <span className="eyebrow">{STATUS_LABEL[s.status]}</span>
                <span className="po-stage-n">{s.count}</span>
                <span className="po-stage-t muted">{fmtMoneyShort(s.total)}</span>
              </button>
            </div>
          ))}
        {ENDED.map((st, i) => (
          <button
            key={st}
            type="button"
            className={`po-stage po-stage-rej${i ? " po-stage-next" : ""}${filter === st ? " on" : ""}`}
            aria-pressed={filter === st}
            data-stage={st}
            onClick={() => setFilter(filter === st ? "all" : st)}
          >
            <span className="eyebrow">{STATUS_LABEL[st]}</span>
            <span className="po-stage-n">{summary.find((s) => s.status === st)?.count ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="po-main">
        <div className="po-list" ref={listRef} tabIndex={0} onKeyDown={onListKey} aria-label="Requests">
          {visibleRows.length === 0 ? (
            <Empty
              total={orders.length}
              clear={() => {
                setQuery("");
                setFilter("all");
              }}
            />
          ) : (
            <table className="table po-table">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className={c.right ? "po-r" : undefined} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                      <button type="button" className="po-th" onClick={() => onSort(c.key)}>
                        {c.label}
                        {sort.key === c.key && (sort.dir === 1 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
                      </button>
                    </th>
                  ))}
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((o) => (
                  <tr key={o.id} data-key={o.id} className={o.id === selected ? "sel" : undefined} aria-selected={o.id === selected} onClick={() => select(o.id)}>
                    <td className="mono po-nowrap">{displayId(o)}</td>
                    <td className="po-title-cell">{o.title || <span className="muted">Untitled</span>}</td>
                    <td>{o.vendor || <span className="muted">—</span>}</td>
                    <td className="po-r po-nowrap">{fmtMoney(o.total, o.currency)}</td>
                    <td>{o.requester || <span className="muted">—</span>}</td>
                    <td className="po-nowrap">{fmtDate(o.needBy)}</td>
                    <td>
                      <StatusPill status={o.status} />
                    </td>
                    <td className="muted">{SOURCE_LABEL[o.source]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {creating && (
          <aside className="po-panel" aria-label="New request">
            <NewRequestForm
              orders={orders}
              onCancel={closePanel}
              onCreated={(id) => {
                setFilter("all");
                select(id);
              }}
            />
          </aside>
        )}
        {!creating && current && (
          <aside className="po-panel" aria-label="Request detail">
            <Detail order={current} onClose={closePanel} />
          </aside>
        )}
      </div>
    </div>
  );
}

function Empty({ total, clear }: { total: number; clear(): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>No purchase orders yet</h2>
        <p>
          Purchase orders arrive here when they are imported from Ramp (Lightspeed's purchasing) and InvenTree, or when someone makes one with
          New request. This page updates live.
        </p>
      </div>
    );
  return (
    <div className="empty">
      <h2>No requests match</h2>
      <p>Try a different search or status, or start a new request.</p>
      <button type="button" className="btn" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
}

interface HistoryEntry {
  at: string;
  action: string;
  status: Status | null;
  note: string | null;
}

function Detail({ order: o, onClose }: { order: Order; onClose(): void }) {
  const row = useRow("purchase_orders", o.id);
  // A request still on its way to the server (no PO number yet) has no history to read.
  const onServer = !!row && (row.po_number !== null || row.source !== "omegastar");
  const history = useQuery<HistoryEntry[]>(onServer ? `/purchase-orders/${o.id}/history` : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const steps = Array.isArray(history.data) ? history.data : [];
  const at = (s: Status) => steps.filter((h) => h.status === s).at(-1)?.at;
  const next = nextStatus(o.status);
  const end = endStatus(o.status);
  const sum = linesTotal(o.lines);
  const move = async (status: Status) => {
    if (!row) return;
    setBusy(true);
    setError(null);
    try {
      await setOrderStatus(row, status, undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="po-detail">
      <div className="po-panel-head">
        <span className="mono po-id">{displayId(o)}</span>
        <StatusPill status={o.status} />
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2 className="po-h">{o.title || "Untitled"}</h2>

      <dl className="po-kv">
        <dt>Vendor</dt>
        <dd>{o.vendor || "—"}</dd>
        <dt>Requester</dt>
        <dd>{o.requester || "—"}</dd>
        <dt>Cost center / project</dt>
        <dd>{o.project || "—"}</dd>
        {o.category && (
          <>
            <dt>Category</dt>
            <dd>{o.category}</dd>
          </>
        )}
        <dt>Need by</dt>
        <dd>{fmtDate(o.needBy)}</dd>
        <dt>PO number</dt>
        <dd className="mono">{o.number || "—"}</dd>
        <dt>NetSuite PO</dt>
        <dd className="mono">{o.netsuitePo || "—"}</dd>
        <dt>Source</dt>
        <dd>
          {o.externalUrl ? (
            <a href={o.externalUrl} target="_blank" rel="noreferrer" className="po-src">
              {SOURCE_LABEL[o.source]} <ExternalLink aria-hidden />
            </a>
          ) : (
            SOURCE_LABEL[o.source]
          )}
        </dd>
      </dl>

      <div className="eyebrow po-sec">Line items</div>
      {o.lines.length === 0 ? (
        <p className="po-notes muted">No lines.</p>
      ) : (
        <table className="table po-lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="po-r">Qty</th>
              <th className="po-r">Unit</th>
              <th className="po-r">Ext.</th>
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l) => (
              <Fragment key={l.id}>
                <tr className={l.part.trim() ? "po-has-wh" : undefined}>
                  <td>
                    {l.part && <div className="mono po-part">{l.part}</div>}
                    <div className="po-desc">{l.desc}</div>
                  </td>
                  <td className="po-r">{l.qty === null ? "—" : l.qty.toLocaleString("en-US")}</td>
                  <td className="po-r po-nowrap">{fmtMoney(l.unit, o.currency)}</td>
                  <td className="po-r po-nowrap">{fmtMoney(lineTotal(l), o.currency)}</td>
                </tr>
                {l.part.trim() && (
                  <tr className="po-wh-row">
                    <td colSpan={4}>
                      <WarehouseLine part={{ partNumber: l.part }} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="po-r">
                <strong>Total</strong>
              </td>
              <td className="po-r po-nowrap" data-testid="po-total">
                <strong>{fmtMoney(o.total ?? sum, o.currency)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
      )}

      <div className="eyebrow po-sec">Status</div>
      <ol className="po-timeline">
        {STAGES.map((s) => {
          const t = at(s);
          return (
            <li key={s} className={t ? "done" : undefined} aria-current={o.status === s ? "step" : undefined}>
              <span className="po-dot">{t && <Check aria-hidden />}</span>
              <span className="po-tl-name">{STATUS_LABEL[s]}</span>
              <span className="muted po-tl-at">{t ? fmtStamp(t) : "—"}</span>
            </li>
          );
        })}
        {ENDED.includes(o.status) && (
          <li className="done rej">
            <span className="po-dot">
              <X aria-hidden />
            </span>
            <span className="po-tl-name">{STATUS_LABEL[o.status]}</span>
            <span className="muted po-tl-at">{at(o.status) ? fmtStamp(at(o.status)!) : "—"}</span>
          </li>
        )}
      </ol>

      <div className="eyebrow po-sec">Notes</div>
      <p className="po-notes muted">{o.notes || "No notes."}</p>

      {o.editable ? (
        <div className="po-actions">
          {next && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void move(next)}>
              Advance to {STATUS_LABEL[next]}
            </button>
          )}
          {end && (
            <button type="button" className="btn" disabled={busy} onClick={() => void move(end)}>
              {end === "cancelled" ? "Cancel" : "Reject"}
            </button>
          )}
          {!next && !end && <span className="muted">No further actions.</span>}
        </div>
      ) : (
        <p className="muted po-fine">Imported from {SOURCE_LABEL[o.source]}; change it there and it updates here on the next import.</p>
      )}
      {error && (
        <p className="po-err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface DraftLine {
  part: string;
  desc: string;
  qty: string;
  unit: string;
}
const blankLine = (): DraftLine => ({ part: "", desc: "", qty: "1", unit: "" });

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

function NewRequestForm({ orders, onCreated, onCancel }: { orders: Order[]; onCreated(id: Id): void; onCancel(): void }) {
  const vendors = useTable("vendors");
  const people = useTable("people");
  const [f, setF] = useState({ vendor: "", title: "", requester: "", needBy: "", project: "", notes: "" });
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const listIds = { vendors: useId(), projects: useId() };

  const parsed = lines.map((l) => ({ part: l.part, desc: l.desc, qty: Number(l.qty) || 0, unit: l.unit.trim() === "" ? null : Number(l.unit) }));
  const total = linesTotal(parsed.filter((l) => l.part.trim() || l.desc.trim()));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setLine = (i: number, k: keyof DraftLine, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const real = parsed.filter((l) => l.part.trim() || l.desc.trim() || l.qty || l.unit);
    const req: NewRequest = { ...f, lines: real };
    const errs = validateRequest(req);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFailed(null);
    try {
      const row = await createOrder(req, people);
      onCreated(row.id);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="po-form" onSubmit={(e) => void submit(e)} noValidate>
      <div className="po-panel-head">
        <strong>New request</strong>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onCancel}>
          <X aria-hidden />
        </button>
      </div>

      <Field label="Vendor" error={errors.vendor}>
        {(id) => <input id={id} className="field" list={listIds.vendors} value={f.vendor} onChange={set("vendor")} aria-invalid={!!errors.vendor} />}
      </Field>
      <datalist id={listIds.vendors}>
        {distinct(vendors.map((v) => v.name)).map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <Field label="Title" error={errors.title}>
        {(id) => <input id={id} className="field" value={f.title} onChange={set("title")} aria-invalid={!!errors.title} />}
      </Field>
      <div className="po-row2">
        <Field label="Requester">
          {(id) => <input id={id} className="field" placeholder="You" value={f.requester} onChange={set("requester")} />}
        </Field>
        <Field label="Need-by date" error={errors.needBy}>
          {(id) => <input id={id} className="field" type="date" value={f.needBy} onChange={set("needBy")} aria-invalid={!!errors.needBy} />}
        </Field>
      </div>
      <Field label="Project">
        {(id) => <input id={id} className="field" list={listIds.projects} value={f.project} onChange={set("project")} />}
      </Field>
      <datalist id={listIds.projects}>
        {distinct(orders.map((o) => o.project)).map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      <div className="eyebrow po-sec">Line items</div>
      {lines.map((l, i) => (
        <div className="po-line" key={i}>
          <input className="field" placeholder="Part no." aria-label={`Part no. ${i + 1}`} value={l.part} onChange={(e) => setLine(i, "part", e.target.value)} />
          <input className="field" placeholder="Description" aria-label={`Description ${i + 1}`} value={l.desc} onChange={(e) => setLine(i, "desc", e.target.value)} />
          <input className="field po-num" type="number" min="0" step="any" placeholder="Qty" aria-label={`Qty ${i + 1}`} value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} />
          <input className="field po-num" type="number" min="0" step="any" placeholder="Unit $" aria-label={`Unit price ${i + 1}`} value={l.unit} onChange={(e) => setLine(i, "unit", e.target.value)} />
          <button type="button" className="btn icon ghost" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
            <Trash2 aria-hidden />
          </button>
        </div>
      ))}
      {errors.lines && <em className="po-err">{errors.lines}</em>}
      <div className="po-form-foot">
        <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blankLine()])}>
          <Plus aria-hidden /> Add line
        </button>
        <span className="spacer" />
        <span className="muted">Total</span>
        <strong data-testid="po-form-total">{fmtMoney(total)}</strong>
      </div>

      <Field label="Notes">
        {(id) => <textarea id={id} className="field po-ta" rows={2} value={f.notes} onChange={set("notes")} />}
      </Field>

      <div className="po-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          Create request
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {failed && (
        <p className="po-err" role="alert">
          {failed}
        </p>
      )}
      <p className="muted po-fine">Saved to Omegastar as a request; its PO number is assigned there.</p>
    </form>
  );
}
