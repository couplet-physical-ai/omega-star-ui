// My Zip's detail pane: one request (approval chain, comments, lines, its POs), one PO (receipts, invoices,
// lines) or one approval waiting on me (and its request when it is mine too). The list's row shows at once;
// the full record replaces it when it arrives. Nothing here writes: actions are "Open in Zip".

import { X } from "lucide-react";
import type { ReactNode } from "react";
import type { PageRef } from "../../omega/types";
import { requestLink, poLink, zipLink, type ZipApproval, type ZipApprovalStep, type ZipComment, type ZipInvoice, type ZipLine, type ZipMatch, type ZipPurchaseOrder, type ZipReceipt, type ZipRequest, type ZipRequestDetail, type ZipState } from "./api";
import { invalidateZip, useZipPurchaseOrder, useZipRequest } from "./hooks";
import { OpenInZip, ZipError, ZipStatus } from "./parts";
import { count, fmtAmount, fmtDay, invoiceWord, numberOf, receivedWord, relationWord, typeWord, viaWord } from "./words";

export interface Selected {
  kind: "rq" | "po" | "ap";
  id: string;
}

export interface Lists {
  approvals: ZipApproval[];
  requests: ZipRequest[];
  orders: ZipPurchaseOrder[];
  /** The approvals list is still on its way (an approval's detail comes from it). */
  approvalsLoading?: boolean;
}

interface Props {
  sel: Selected;
  lists: Lists;
  select(s: Selected | null): void;
  open(p: PageRef): void;
}

export function Detail(props: Props) {
  const { sel } = props;
  const label = sel.kind === "rq" ? "Zip request" : sel.kind === "po" ? "Zip purchase order" : "Waiting on your approval";
  return (
    <aside className="zp-detail" aria-label={label}>
      {sel.kind === "rq" ? <RequestDetail {...props} /> : sel.kind === "po" ? <OrderDetail {...props} /> : <ApprovalDetail {...props} />}
    </aside>
  );
}

// ---------- pieces ----------

function Head({ eyebrow, title, state, label, meta, href, onClose }: { eyebrow: string; title: string; state?: ZipState; label?: string; meta: (string | null | undefined)[]; href: string; onClose(): void }) {
  return (
    <header className="zp-dhead">
      <div className="zp-dtop">
        <span className="zp-eyebrow">{eyebrow}</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close detail" onClick={onClose}>
          <X size={14} aria-hidden />
        </button>
      </div>
      <h2 className="zp-h">{title}</h2>
      <div className="zp-meta">
        {state && <ZipStatus state={state} label={label} />}
        {meta.filter(Boolean).map((m, i) => (
          <span key={i}>{m}</span>
        ))}
      </div>
      <div className="zp-dactions">
        <OpenInZip href={href} button />
      </div>
    </header>
  );
}

function Sec({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="zp-dsec" aria-label={title}>
      <h3 className="zp-dsec-h">{title}</h3>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!shown.length) return null;
  return (
    <dl className="zp-facts">
      {shown.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Loading({ what, error }: { what: string; error: unknown }) {
  if (error) return <ZipError error={error} what={what} onRetry={invalidateZip} />;
  return <p className="zp-muted">Loading {what}…</p>;
}

function Lines({ lines, received }: { lines: ZipLine[]; received?: boolean }) {
  if (!lines.length) return null;
  return (
    <Sec title="Line items">
      <table className="zp-lines">
        <thead>
          <tr>
            <th>Item</th>
            <th className="n">Qty</th>
            <th className="n">Rate</th>
            <th className="n">Total</th>
            {received && <th className="n">Received</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.line_number ?? ""}:${i}`}>
              <td>{l.description || `Line ${l.line_number ?? i + 1}`}</td>
              <td className="n">{l.quantity ?? ""}</td>
              <td className="n">{fmtAmount(l.rate, l.currency)}</td>
              <td className="n">{fmtAmount(l.total, l.currency)}</td>
              {received && <td className="n">{l.received_amount ?? ""}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Sec>
  );
}

function Chain({ steps }: { steps: ZipApprovalStep[] }) {
  if (!steps.length) return null;
  return (
    <Sec title="Approval chain">
      <ol className="zp-steps">
        {steps.map((s, i) => (
          <li key={i}>
            <span>{s.name}</span>
            <ZipStatus state={s.state} label={s.status_label} />
            <span className="zp-who">{[s.assignee?.name, s.queue ? `queue ${s.queue}` : "", s.completed_at ? `done ${fmtDay(s.completed_at)}` : s.started_at ? `since ${fmtDay(s.started_at)}` : ""].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ol>
    </Sec>
  );
}

function Comments({ comments }: { comments: ZipComment[] }) {
  if (!comments.length) return null;
  return (
    <Sec title="Comments">
      <ul className="zp-comments">
        {comments.map((c, i) => (
          <li key={i}>
            <span className="zp-sub">
              <b>{c.author}</b>
              {c.created_at ? ` · ${fmtDay(c.created_at)}` : ""}
            </span>
            <p>{c.text}</p>
          </li>
        ))}
      </ul>
    </Sec>
  );
}

function Receipts({ receipts }: { receipts: ZipReceipt[] }) {
  if (!receipts.length) return null;
  return (
    <Sec title="Receipts">
      <ul className="zp-plain">
        {receipts.map((r) => (
          <li key={r.zip_id || r.receipt_number}>
            <span>{r.receipt_number ?? "Receipt"}</span>
            <span className="zp-sub">{[r.status ? r.status.toLowerCase() : "", fmtDay(r.received_date)].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
    </Sec>
  );
}

function Invoices({ invoices }: { invoices: ZipInvoice[] }) {
  if (!invoices.length) return null;
  return (
    <Sec title="Invoices">
      <ul className="zp-plain">
        {invoices.map((v) => (
          <li key={v.zip_id || v.invoice_number}>
            <span>{v.invoice_number ?? "Invoice"}</span>
            <ZipStatus state={v.state} label={v.status_label} />
            {v.due_date && <span className="zp-sub">due {fmtDay(v.due_date)}</span>}
          </li>
        ))}
      </ul>
    </Sec>
  );
}

/** "In Omega Star: PO-1042": the Omegastar purchase order this Zip record is linked to. */
function InOmegaStar({ match, open }: { match: ZipMatch | null; open(p: PageRef): void }) {
  if (!match) return null;
  return (
    <Sec title="In Omega Star">
      <p className="zp-muted">
        Purchase order{" "}
        <button type="button" className="zp-inline" onClick={() => open({ kind: "procurement.orders", params: { selected: match.entity_id } })}>
          {match.number || "open it"}
        </button>
      </p>
    </Sec>
  );
}

// ---------- the three kinds ----------

function RequestDetail({ sel, lists, select, open }: Props) {
  const q = useZipRequest(sel.id);
  const base = lists.requests.find((r) => r.id === sel.id) ?? null;
  const r: ZipRequest | ZipRequestDetail | null = q.data ?? base;
  if (!r) return <Loading what="this request" error={q.error} />;
  const full = q.data;
  return (
    <>
      <Head eyebrow={`Zip request ${numberOf(r)}`} title={r.title || numberOf(r)} state={r.state} label={r.status_label} meta={[r.vendor, fmtAmount(r.amount, r.currency)]} href={zipLink(r)} onClose={() => select(null)} />
      <Sec title="Details">
        <Facts
          rows={[
            ["Type", typeWord(r.request_type)],
            ["Requester", r.requester?.name],
            ["Created by", r.creator && r.creator.name !== r.requester?.name ? r.creator.name : ""],
            ["Department", r.department],
            ["You", relationWord(r)],
            ["Created", fmtDay(r.zip_created_at)],
            ["Updated", fmtDay(r.zip_updated_at)],
          ]}
        />
      </Sec>
      {full ? (
        <>
          <Chain steps={full.approvals} />
          <Comments comments={full.comments} />
          <Lines lines={full.line_items} />
          <LinkedOrders request={full} lists={lists} select={select} />
        </>
      ) : (
        <Loading what="the approval chain and comments" error={q.error} />
      )}
      <InOmegaStar match={r.os_match} open={open} />
    </>
  );
}

/** The request's POs: a PO of mine opens here; one I can't list opens in Zip. */
function LinkedOrders({ request, lists, select }: { request: ZipRequestDetail; lists: Lists; select(s: Selected): void }) {
  const pos = request.purchase_orders.length ? request.purchase_orders : null;
  const only = !pos && request.purchase_order ? request.purchase_order : null;
  if (!pos && !only) return null;
  const mine = (zipId: string) => lists.orders.find((o) => o.zip_id === zipId);
  return (
    <Sec title="Purchase orders">
      <ul className="zp-plain">
        {pos?.map((p) => <LinkedOrder key={p.zip_id || p.id} po={p} known={mine(p.zip_id)} select={select} />)}
        {only && <LinkedOrder po={{ zip_id: only.zip_id, po_number: only.po_number }} known={mine(only.zip_id)} select={select} />}
      </ul>
    </Sec>
  );
}

function LinkedOrder({ po, known, select }: { po: Partial<ZipPurchaseOrder> & { zip_id: string }; known?: ZipPurchaseOrder; select(s: Selected): void }) {
  const p = known ?? po;
  const name = p.po_number ?? "Purchase order";
  const facts = p.invoices ? [receivedWord(p as ZipPurchaseOrder), invoiceWord(p as ZipPurchaseOrder), p.receipts?.length ? count(p.receipts.length, "receipt") : ""] : [];
  return (
    <li>
      {known ? (
        <button type="button" className="zp-inline" onClick={() => select({ kind: "po", id: known.id })}>
          {name}
        </button>
      ) : (
        <OpenInZip href={p.zip_url && /^https:/.test(p.zip_url) ? p.zip_url : poLink(p.zip_id)}>{name}</OpenInZip>
      )}
      {p.state ? <ZipStatus state={p.state} label={p.status_label} /> : <span />}
      {facts.some(Boolean) && <span className="zp-sub">{facts.filter(Boolean).join(" · ")}</span>}
    </li>
  );
}

function OrderDetail({ sel, lists, select, open }: Props) {
  const q = useZipPurchaseOrder(sel.id);
  const base = lists.orders.find((o) => o.id === sel.id) ?? null;
  const p = q.data ?? base;
  if (!p) return <Loading what="this purchase order" error={q.error} />;
  const req = p.request_zip_id ? lists.requests.find((r) => r.zip_id === p.request_zip_id) : undefined;
  const request: ReactNode = req ? (
    <button type="button" className="zp-inline" onClick={() => select({ kind: "rq", id: req.id })}>
      {p.request_number ?? numberOf(req)}
    </button>
  ) : p.request_zip_id ? (
    <OpenInZip href={requestLink(p.request_zip_id)}>{p.request_number ?? "Open request"}</OpenInZip>
  ) : (
    p.request_number
  );
  return (
    <>
      <Head eyebrow={`Zip purchase order ${numberOf(p)}`} title={p.vendor || p.title || numberOf(p)} state={p.state} label={p.status_label} meta={[fmtAmount(p.amount, p.currency), receivedWord(p)]} href={zipLink(p)} onClose={() => select(null)} />
      <Sec title="Details">
        <Facts
          rows={[
            ["Request", request],
            ["Vendor", p.vendor],
            ["Amount", fmtAmount(p.amount, p.currency)],
            ["Billed", fmtAmount(p.billed_amount, p.currency)],
            ["Received", receivedWord(p)],
            ["Invoices", invoiceWord(p)],
            ["Created", fmtDay(p.zip_created_at)],
          ]}
        />
      </Sec>
      <Receipts receipts={p.receipts} />
      <Invoices invoices={p.invoices} />
      <Lines lines={p.line_items} received={p.line_items.some((l) => l.received_amount)} />
      {!q.data && <Loading what="receipts and invoices" error={q.error} />}
      <InOmegaStar match={p.os_match} open={open} />
    </>
  );
}

function ApprovalDetail({ sel, lists, select, open }: Props) {
  const a = lists.approvals.find((x) => x.id === sel.id);
  if (!a) return <p className="zp-muted">{lists.approvalsLoading ? "Loading this approval…" : "This approval isn't waiting on you any more."}</p>;
  const req = lists.requests.find((r) => r.zip_id === a.request.zip_id);
  return (
    <>
      <Head eyebrow={`Approval for ${a.request.number ?? "a request"}`} title={a.request.name || a.title} state={a.state} label={a.status_label} meta={[a.vendor, fmtAmount(a.amount, a.currency)]} href={zipLink(a)} onClose={() => select(null)} />
      <Sec title="Details">
        <Facts
          rows={[
            ["Step", a.title && a.title !== a.request.name ? a.title : ""],
            ["Requester", a.request.requester],
            ["Type", typeWord(a.request.request_type)],
            ["Reached you", viaWord(a)],
            ["Waiting since", fmtDay(a.started_at)],
            ["Due", fmtDay(a.due_date)],
            [
              "Request",
              req ? (
                <button type="button" className="zp-inline" onClick={() => select({ kind: "rq", id: req.id })}>
                  {numberOf(req)}
                </button>
              ) : (
                ""
              ),
            ],
          ]}
        />
      </Sec>
      <InOmegaStar match={a.os_match} open={open} />
    </>
  );
}
