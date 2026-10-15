import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Plus, Trash2, X } from "lucide-react";
import type { PageProps } from "../types";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import {
  ALL_STATUSES,
  STAGES,
  STATUS_LABEL,
  advance,
  canReject,
  createRequest,
  displayId,
  fmtDate,
  fmtStamp,
  fmtUsd,
  fmtUsdShort,
  lineTotal,
  matchesQuery,
  nextStatus,
  orderTotal,
  reject,
  rejectLabel,
  sortOrders,
  stageSummary,
  validateRequest,
  type FormErrors,
  type Order,
  type SortKey,
  type Status,
} from "./orders/model";
import { SAMPLE_PROJECTS, SAMPLE_VENDORS, sampleOrders } from "./orders/sample";
import { WarehouseLine } from "./live/Warehouse";
import "./OrdersPage.css";

const PILL: Record<Status, string> = {
  pr: "",
  approved: "warn",
  po: "accent",
  received: "ok",
  closed: "",
  rejected: "bad",
};

function StatusPill({ status }: { status: Status }) {
  return <span className={`pill ${PILL[status]}`.trim()}>{STATUS_LABEL[status]}</span>;
}

/** Local wall-clock time as yyyy-mm-ddThh:mm:00 (matches the sample timestamps). */
function nowIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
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

export default function OrdersPage({ tab, setParams }: PageProps) {
  const storeKey = `procurement.orders/${tab.id}`;
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Status | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "id", dir: -1 });
  const [selected, setSelected] = useState<string | null>(tab.page.params?.selected ?? null);
  const [creating, setCreating] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [reload, setReload] = useState(0);

  // load (seed when absent)
  useEffect(() => {
    let live = true;
    store
      .get<Order[]>(storeKey)
      .catch(() => undefined)
      .then((v) => {
        if (live) setOrders(Array.isArray(v) && v.length > 0 ? v : sampleOrders());
      });
    return () => {
      live = false;
    };
  }, [storeKey, reload]);

  // debounced autosave, flushed on unmount
  const save = useMemo(
    () => debounce((list: Order[]) => void Promise.resolve(store.set(storeKey, list)).catch(() => undefined), 400),
    [storeKey],
  );
  useEffect(() => {
    if (orders) save(orders);
  }, [orders, save]);
  useEffect(() => () => save.flush(), [save]);
  // A page tool or another window changed the orders: drop our pending save and read them again.
  useStoreReload(storeKey, () => {
    save.cancel?.();
    setReload((n) => n + 1);
  });

  const select = useCallback(
    (key: string | null) => {
      setSelected(key);
      setCreating(false);
      setParams({ selected: key ?? "" });
    },
    [setParams],
  );

  const closePanel = useCallback(() => {
    setCreating(false);
    select(null);
  }, [select]);

  const visibleRows = useMemo(() => {
    if (!orders) return [];
    const rows = orders.filter((o) => (filter === "all" || o.status === filter) && matchesQuery(o, query));
    return sortOrders(rows, sort.key, sort.dir);
  }, [orders, filter, query, sort]);

  const summary = useMemo(() => stageSummary(orders ?? []), [orders]);
  const current = orders?.find((o) => o.key === selected) ?? null;
  const panelOpen = creating || current !== null;

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "amount" || key === "id" ? -1 : 1 }));

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (visibleRows.length === 0) return;
    e.preventDefault();
    const i = visibleRows.findIndex((o) => o.key === selected);
    const next = e.key === "ArrowDown" ? Math.min(visibleRows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    const key = visibleRows[next].key;
    select(key);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.scrollIntoView?.({ block: "nearest" }),
    );
  };

  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && panelOpen) {
      e.stopPropagation();
      closePanel();
    }
  };

  if (!orders) return <div className="page po po-loading" aria-busy="true" />;

  const onAdvance = (key: string) => setOrders((l) => (l ? advance(l, key, nowIso()) : l));
  const onReject = (key: string) => setOrders((l) => (l ? reject(l, key, nowIso()) : l));

  return (
    <div className="page po" onKeyDown={onRootKey}>
      <div className="toolbar">
        <span className="title">Purchase orders</span>
        <input
          className="field po-search"
          type="search"
          placeholder="Search requests, vendors, parts"
          aria-label="Search requests"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="field po-select"
          aria-label="Status filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value as Status | "all")}
        >
          <option value="all">All statuses</option>
          {ALL_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <span className="pill">Sample data — connect Zip / NetSuite</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            setCreating(true);
            setSelected(null);
          }}
        >
          <Plus aria-hidden /> New request
        </button>
      </div>

      <p className="po-note" role="note">
        Purchasing isn't in Omegastar yet — local requests
      </p>

      <div className="po-pipeline" role="group" aria-label="Pipeline">
        {summary
          .filter((s) => s.status !== "rejected")
          .map((s, i) => (
            <div className="po-stage-wrap" key={s.status}>
              {i > 0 && <ChevronRight className="po-sep" aria-hidden />}
              <button
                type="button"
                className={`po-stage${filter === s.status ? " on" : ""}`}
                aria-pressed={filter === s.status}
                data-stage={s.status}
                onClick={() => setFilter(filter === s.status ? "all" : s.status)}
              >
                <span className="eyebrow">{STATUS_LABEL[s.status]}</span>
                <span className="po-stage-n">{s.count}</span>
                <span className="po-stage-t muted">{fmtUsdShort(s.total)}</span>
              </button>
            </div>
          ))}
        <button
          type="button"
          className={`po-stage po-stage-rej${filter === "rejected" ? " on" : ""}`}
          aria-pressed={filter === "rejected"}
          data-stage="rejected"
          onClick={() => setFilter(filter === "rejected" ? "all" : "rejected")}
        >
          <span className="eyebrow">Rejected</span>
          <span className="po-stage-n">{summary.find((s) => s.status === "rejected")?.count ?? 0}</span>
        </button>
      </div>

      <div className="po-main">
        <div className="po-list" ref={listRef} tabIndex={0} onKeyDown={onListKey} aria-label="Requests">
          {visibleRows.length === 0 ? (
            <div className="empty">
              <h2>No requests match</h2>
              <p>Try a different search or status, or start a new request.</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <table className="table po-table">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      className={c.right ? "po-r" : undefined}
                      aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                    >
                      <button type="button" className="po-th" onClick={() => onSort(c.key)}>
                        {c.label}
                        {sort.key === c.key && (sort.dir === 1 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
                      </button>
                    </th>
                  ))}
                  <th>Zip</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((o) => (
                  <tr
                    key={o.key}
                    data-key={o.key}
                    className={o.key === selected ? "sel" : undefined}
                    aria-selected={o.key === selected}
                    onClick={() => select(o.key)}
                  >
                    <td className="mono po-nowrap">{displayId(o)}</td>
                    <td className="po-title-cell">{o.title}</td>
                    <td>{o.vendor}</td>
                    <td className="po-r po-nowrap">{fmtUsd(orderTotal(o.lines))}</td>
                    <td>{o.requester}</td>
                    <td className="po-nowrap">{fmtDate(o.needBy)}</td>
                    <td>
                      <StatusPill status={o.status} />
                    </td>
                    <td className="muted" title="Zip link — not connected">
                      —
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {creating && (
          <aside className="po-panel" aria-label="New request">
            <NewRequestForm
              onCancel={closePanel}
              onSubmit={(req) => {
                const created = createRequest(orders, req, nowIso());
                setOrders([...orders, created]);
                setFilter("all");
                select(created.key);
              }}
            />
          </aside>
        )}
        {!creating && current && (
          <aside className="po-panel" aria-label="Request detail">
            <Detail order={current} onClose={closePanel} onAdvance={onAdvance} onReject={onReject} />
          </aside>
        )}
      </div>
    </div>
  );
}

function Detail({
  order: o,
  onClose,
  onAdvance,
  onReject,
}: {
  order: Order;
  onClose(): void;
  onAdvance(key: string): void;
  onReject(key: string): void;
}) {
  const next = nextStatus(o.status);
  const total = orderTotal(o.lines);
  const at = (s: Status) => o.history.find((h) => h.status === s)?.at;
  const rejected = o.history.find((h) => h.status === "rejected");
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
      <h2 className="po-h">{o.title}</h2>

      <dl className="po-kv">
        <dt>Vendor</dt>
        <dd>{o.vendor}</dd>
        <dt>Requester</dt>
        <dd>{o.requester}</dd>
        <dt>Cost center / project</dt>
        <dd>{o.project}</dd>
        <dt>Need by</dt>
        <dd>{fmtDate(o.needBy)}</dd>
        <dt>PR</dt>
        <dd className="mono">{o.prId}</dd>
        <dt>NetSuite PO no.</dt>
        <dd className="mono">{o.netsuitePo ? `${o.netsuitePo} (placeholder)` : "Not issued yet"}</dd>
        <dt>Zip request</dt>
        <dd>
          <a href="#" className="po-zip" aria-disabled="true" tabIndex={-1} onClick={(e) => e.preventDefault()}>
            Zip link — not connected
          </a>
        </dd>
      </dl>

      <div className="eyebrow po-sec">Line items</div>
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
          {o.lines.map((l, i) => (
            <Fragment key={i}>
              <tr className={l.part.trim() ? "po-has-wh" : undefined}>
                <td>
                  <div className="mono po-part">{l.part}</div>
                  <div className="po-desc">{l.desc}</div>
                </td>
                <td className="po-r">{l.qty.toLocaleString("en-US")}</td>
                <td className="po-r po-nowrap">{fmtUsd(l.unit)}</td>
                <td className="po-r po-nowrap">{fmtUsd(lineTotal(l))}</td>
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
              <strong>{fmtUsd(total)}</strong>
            </td>
          </tr>
        </tfoot>
      </table>

      <div className="eyebrow po-sec">Status</div>
      <ol className="po-timeline">
        {STAGES.map((s) => {
          const t = at(s);
          const isCurrent = o.status === s;
          return (
            <li key={s} className={t ? "done" : undefined} aria-current={isCurrent ? "step" : undefined}>
              <span className="po-dot">{t && <Check aria-hidden />}</span>
              <span className="po-tl-name">{STATUS_LABEL[s]}</span>
              <span className="muted po-tl-at">{t ? fmtStamp(t) : "—"}</span>
            </li>
          );
        })}
        {rejected && (
          <li className="done rej">
            <span className="po-dot">
              <X aria-hidden />
            </span>
            <span className="po-tl-name">Rejected</span>
            <span className="muted po-tl-at">{fmtStamp(rejected.at)}</span>
          </li>
        )}
      </ol>

      <div className="eyebrow po-sec">Notes</div>
      <p className="po-notes muted">{o.notes || "No notes."}</p>

      <div className="po-actions">
        {next && (
          <button type="button" className="btn primary" onClick={() => onAdvance(o.key)}>
            Advance to {STATUS_LABEL[next]}
          </button>
        )}
        {canReject(o.status) && (
          <button type="button" className="btn" onClick={() => onReject(o.key)}>
            {rejectLabel(o.status)}
          </button>
        )}
        {!next && !canReject(o.status) && <span className="muted">No further actions.</span>}
      </div>
      <p className="muted po-fine">Status changes are saved locally only.</p>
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

function NewRequestForm({
  onSubmit,
  onCancel,
}: {
  onSubmit(req: Parameters<typeof createRequest>[1]): void;
  onCancel(): void;
}) {
  const [f, setF] = useState({ vendor: "", title: "", requester: "", needBy: "", project: "", notes: "" });
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [errors, setErrors] = useState<FormErrors>({});

  const parsed = lines.map((l) => ({ part: l.part, desc: l.desc, qty: Number(l.qty) || 0, unit: Number(l.unit) || 0 }));
  const total = orderTotal(parsed);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setLine = (i: number, k: keyof DraftLine, v: string) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const real = parsed.filter((l) => l.part.trim() || l.desc.trim() || l.qty || l.unit);
    const req = { ...f, lines: real };
    const errs = validateRequest(req);
    setErrors(errs);
    if (Object.keys(errs).length === 0) onSubmit(req);
  };

  return (
    <form className="po-form" onSubmit={submit} noValidate>
      <div className="po-panel-head">
        <strong>New request</strong>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onCancel}>
          <X aria-hidden />
        </button>
      </div>

      <Field label="Vendor" error={errors.vendor}>
        {(id) => <input id={id} className="field" list="po-vendors" value={f.vendor} onChange={set("vendor")} aria-invalid={!!errors.vendor} />}
      </Field>
      <datalist id="po-vendors">
        {SAMPLE_VENDORS.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <Field label="Title" error={errors.title}>
        {(id) => <input id={id} className="field" value={f.title} onChange={set("title")} aria-invalid={!!errors.title} />}
      </Field>
      <div className="po-row2">
        <Field label="Requester" error={errors.requester}>
          {(id) => <input id={id} className="field" value={f.requester} onChange={set("requester")} aria-invalid={!!errors.requester} />}
        </Field>
        <Field label="Need-by date" error={errors.needBy}>
          {(id) => <input id={id} className="field" type="date" value={f.needBy} onChange={set("needBy")} aria-invalid={!!errors.needBy} />}
        </Field>
      </div>
      <Field label="Project">
        {(id) => <input id={id} className="field" list="po-projects" value={f.project} onChange={set("project")} />}
      </Field>
      <datalist id="po-projects">
        {SAMPLE_PROJECTS.map((v) => (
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
          <button
            type="button"
            className="btn icon ghost"
            aria-label={`Remove line ${i + 1}`}
            disabled={lines.length === 1}
            onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
          >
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
        <strong data-testid="po-form-total">{fmtUsd(total)}</strong>
      </div>

      <Field label="Notes">
        {(id) => <textarea id={id} className="field po-ta" rows={2} value={f.notes} onChange={set("notes")} />}
      </Field>

      <div className="po-actions">
        <button type="submit" className="btn primary">
          Create request
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
