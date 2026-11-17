// The little Zip the procurement pages add to what they already show: a Zip mark on an Omega Star PO that
// matches one of my Zip POs, a Zip section on that PO, my Zip receipts on Inbound's PO panel, and one line on
// Home. All fail quiet: no Zip on the server, no Zip account or a failed read, and the page is as before.

import { ArrowRight } from "lucide-react";
import { useMemo } from "react";
import type { PageRef } from "../../omega/types";
import { type ZipPurchaseOrder, type ZipRecord, type ZipSummary, zipLink } from "./api";
import { useZipMatches, useZipOn, useZipPurchaseOrder, useZipPurchaseOrders, useZipSummary } from "./hooks";
import { OpenInZip, ZipStatus } from "./parts";
import { count, fmtDay, invoiceWord, numberOf, receivedWord, stateWord, toneOfState } from "./words";

export const MY_ZIP = "procurement.zip";
const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export interface ZipPoIndex {
  /** Zip answered with my records (the summary is ok, never synced or kept from an older sync). */
  on: boolean;
  summary: ZipSummary | null;
  /** My Zip PO linked to this Omega Star PO: by the server's match, else by PO number / NetSuite PO. */
  find(o: { id: string; number?: string | null; netsuitePo?: string | null }): ZipPurchaseOrder | undefined;
  /** My Zip PO with this PO number (Inbound's NetSuite PO). */
  byNumber(n: string | null | undefined): ZipPurchaseOrder | undefined;
}

/** My Zip POs, indexed for the procurement pages; empty (and off) unless Zip answers with records. */
export function useZipPoIndex(enabled: boolean): ZipPoIndex {
  const { on, summary } = useZipOn(enabled);
  const pos = useZipPurchaseOrders(on);
  return useMemo(() => {
    const byMatch = new Map<string, ZipPurchaseOrder>();
    const byNo = new Map<string, ZipPurchaseOrder>();
    for (const p of on ? pos.items : []) {
      if (p.os_match) byMatch.set(p.os_match.entity_id, p);
      if (p.po_number) byNo.set(key(p.po_number), p);
    }
    const byNumber = (n: string | null | undefined) => (key(n) ? byNo.get(key(n)) : undefined);
    const find = (o: { id: string; number?: string | null; netsuitePo?: string | null }) => byMatch.get(o.id) ?? byNumber(o.number) ?? byNumber(o.netsuitePo);
    return { on, summary, find, byNumber };
  }, [on, pos.items, summary]);
}

/** "● Zip" after a PO's title: the dot in the Zip PO's state color, its status in words on hover. */
export function ZipMark({ rec }: { rec: ZipRecord | undefined }) {
  if (!rec) return null;
  const what = [`Zip ${numberOf(rec)}`, stateWord(rec), rec.kind === "purchase_order" ? receivedWord(rec as ZipPurchaseOrder) : ""].filter(Boolean).join(" · ");
  return (
    <span className="zp-mark" title={what}>
      <span className="zp-st" data-tone={toneOfState(rec.state)}>
        <span className="zp-dot" aria-hidden />
        Zip
      </span>
      <span className="zp-sr">{what}</span>
    </span>
  );
}

/** The "Zip" section of an Omega Star PO: my Zip records matched to it, each with Open in Zip. */
export function ZipOrderSection({ order, index, title = "Zip", open }: { order: { id: string; number?: string | null; netsuitePo?: string | null }; index: ZipPoIndex; title?: string; open(p: PageRef): void }) {
  const matched = useZipMatches(order.id, index.on);
  const joined = index.find(order);
  const recs = useMemo(() => {
    const out = [...matched];
    if (joined && !out.some((r) => r.zip_id === joined.zip_id)) out.push(joined);
    return out;
  }, [matched, joined]);
  if (!index.on || !recs.length) return null;
  return (
    <section className="po-sec" aria-label={title}>
      <h3 className="po-sec-h">{title}</h3>
      <ul className="zp-panel-recs">
        {recs.map((r) => (
          <ZipRecordLine key={`${r.kind}:${r.zip_id}`} rec={r} open={open} />
        ))}
      </ul>
    </section>
  );
}

const SEL: Partial<Record<ZipRecord["kind"], string>> = { request: "rq", purchase_order: "po", approval: "ap" };

function ZipRecordLine({ rec, open }: { rec: ZipRecord; open(p: PageRef): void }) {
  const po = rec.kind === "purchase_order" ? (rec as ZipPurchaseOrder) : null;
  const facts = po ? [receivedWord(po), invoiceWord(po), po.receipts?.length ? count(po.receipts.length, "receipt") : ""] : [rec.vendor ?? ""];
  const sel = SEL[rec.kind];
  return (
    <li>
      <span className="zp-rhead">
        <b>{`${rec.kind === "purchase_order" ? "Zip PO" : "Zip request"} ${numberOf(rec)}`}</b>
        <ZipStatus state={rec.state} label={rec.status_label} />
        <OpenInZip href={zipLink(rec)} />
        {sel && rec.id && (
          <button type="button" className="btn ghost sm" onClick={() => open({ kind: MY_ZIP, params: { sel: `${sel}:${rec.id}` } })}>
            My Zip <ArrowRight size={12} aria-hidden />
          </button>
        )}
      </span>
      {facts.some(Boolean) && <span className="zp-sub">{facts.filter(Boolean).join(" · ")}</span>}
    </li>
  );
}

/** Inbound's PO panel: my Zip PO with this number, its receipts and invoice status (nothing when not mine). */
export function ZipPoReceipts({ poNumber, index }: { poNumber: string | null | undefined; index: ZipPoIndex }) {
  const hit = index.on ? index.byNumber(poNumber) : undefined;
  const full = useZipPurchaseOrder(hit?.id ?? null);
  if (!hit) return null;
  const po = full.data ?? hit;
  return (
    <section className="lt-sec" aria-label="In Zip">
      <span className="eyebrow">In Zip</span>
      <p className="zp-glance">
        <ZipStatus state={po.state} label={po.status_label} />
        {[receivedWord(po), invoiceWord(po)].filter(Boolean).join(" · ")}
        <OpenInZip href={zipLink(po)} />
      </p>
      {po.receipts.length > 0 && (
        <ul className="zp-plain">
          {po.receipts.map((r) => (
            <li key={r.zip_id || r.receipt_number}>
              <span>{r.receipt_number ?? "Receipt"}</span>
              <span className="zp-sub">{[r.status.toLowerCase(), fmtDay(r.received_date)].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Approvals waiting on me plus my open requests, when Zip answered ok (0 otherwise). */
export const zipWaiting = (s: ZipSummary | null | undefined) => (s && s.enabled && s.status === "ok" ? s.counts.approvals_waiting + s.counts.open_requests : 0);

/** Purchase orders' header: "My Zip" with what waits on me there; nothing when Zip has nothing for me. */
export function ZipHeaderLink({ index, open }: { index: Pick<ZipPoIndex, "summary">; open(p: PageRef): void }) {
  const s = index.summary;
  const n = zipWaiting(s);
  if (!s || !n) return null;
  const tip = `${count(s.counts.approvals_waiting, "approval")} waiting on you · ${count(s.counts.open_requests, "open request")} in Zip`;
  return (
    <button type="button" className="btn ghost" title={tip} onClick={() => open({ kind: MY_ZIP })}>
      My Zip <span className="zp-muted">{n}</span>
    </button>
  );
}

/** Home's one line: "Zip: 2 approvals waiting on you · 3 open requests", only when there is something. */
export function ZipGlanceLine({ enabled, onOpen }: { enabled: boolean; onOpen(): void }) {
  const { summary: s, mode } = useZipSummary(enabled);
  if (!s || mode !== "ok") return null;
  const { approvals_waiting: a, open_requests: r } = s.counts;
  if (a + r <= 0) return null;
  return (
    <p className="zp-glance" role="status">
      <span>Zip:</span>
      {a > 0 && (
        <span>
          <b className="warn">{a}</b> {a === 1 ? "approval" : "approvals"} waiting on you
        </span>
      )}
      {a > 0 && r > 0 && <span aria-hidden>·</span>}
      {r > 0 && (
        <span>
          <b>{r}</b> open {r === 1 ? "request" : "requests"}
        </span>
      )}
      <button type="button" className="btn ghost sm" onClick={onOpen}>
        Open My Zip <ArrowRight size={12} aria-hidden />
      </button>
    </p>
  );
}
