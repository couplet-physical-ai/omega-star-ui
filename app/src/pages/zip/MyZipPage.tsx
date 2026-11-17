// procurement.zip (My Zip): my own Zip records through Omega Star, read-only. A summary strip (who I am in
// Zip, when it last synced, Sync now), what's waiting on my approval, my requests and my purchase orders;
// picking one opens its detail beside the lists. Every action happens in Zip: "Open in Zip" deep links.
// Tab params: sel = rq:<id> | po:<id> | ap:<id> (Omega Star ids of the Zip rows).

import { useCallback, type ReactNode } from "react";
import { RefreshCw, LoaderCircle } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { navLabel } from "../../shell/nav";
import { When } from "../../ui/human";
import { Empty, FlowPage, PageHeader, Section } from "../../ui/flow";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf } from "../../platform/sections";
import type { PageRef } from "../../omega/types";
import type { PageProps } from "../types";
import { hasRecords, ZIP_WEB, type ZipApproval, type ZipMode, type ZipPurchaseOrder, type ZipRequest, type ZipSummary } from "./api";
import { invalidateZip, useZipApprovals, useZipPurchaseOrders, useZipRequests, useZipSummary, useZipSync, type ZipList, type ZipSummaryState } from "./hooks";
import { Detail, type Selected } from "./Detail";
import { OpenInZip, ZipError, ZipStatus } from "./parts";
import { count, fmtAmount, invoiceWord, numberOf, receivedWord, relationWord, viaWord } from "./words";
import "./zip.css";

export const KIND = "procurement.zip";
const PAGE = `page:${KIND}`;
const TIP = "Your own Zip requests, approvals and purchase orders, read from Zip through Omega Star. Approve, comment and change them in Zip.";
export const READ_ONLY_NOTE = "Read-only here: approve, comment on and change requests in Zip.";

/** "rq:<id>" → the kind and id picked; anything else → nothing. */
export function parseSel(v: string | undefined): Selected | null {
  const m = /^(rq|po|ap):(.+)$/.exec(v ?? "");
  return m ? { kind: m[1] as Selected["kind"], id: m[2] } : null;
}

export default function MyZipPage({ tab, space, setParams, open }: PageProps) {
  const gate = useOsGate();
  const z = useZipSummary(gate.show);
  const sel = parseSel(tab.page.params?.sel);
  const select = useCallback((s: Selected | null) => setParams({ sel: s ? `${s.kind}:${s.id}` : "" }), [setParams]);
  const home = z.summary?.zip_web_url ?? ZIP_WEB;
  return (
    <FlowPage width="wide" className="zp">
      <PageHeader title={navLabel(KIND, space.id)} tip={TIP} actions={<OpenInZip href={home} button>Open Zip</OpenInZip>} />
      <SignInGate skeleton={<GateSkeleton rows={8} />}>
        {hasRecords(z.mode) && z.summary ? <Mine z={z} summary={z.summary} sel={sel} select={select} open={open} /> : <NoZip z={z} />}
      </SignInGate>
    </FlowPage>
  );
}

const NO_ZIP: Partial<Record<ZipMode, string>> = {
  no_zip_user: "You don't have a Zip account; ask procurement.",
  not_configured: "Zip isn't connected to Omega Star yet.",
  requires_person: "My Zip shows a person's own Zip records: sign in as yourself (a service key can't see them).",
  unavailable: "My Zip isn't available on this Omega Star server yet.",
};

/** Why there's nothing to list: no Zip account, Zip not connected, a service key, an old server, or a failed read. */
function NoZip({ z }: { z: ZipSummaryState }) {
  if (z.mode === "loading") return <GateSkeleton rows={6} />;
  const words = NO_ZIP[z.mode];
  if (words) return <Empty>{words}</Empty>;
  return <ZipError error={z.error} what="your Zip records" onRetry={invalidateZip} />;
}

interface MineProps {
  z: ZipSummaryState;
  summary: ZipSummary;
  sel: Selected | null;
  select(s: Selected | null): void;
  open(p: PageRef): void;
}

function Mine({ summary, sel, select, open }: MineProps) {
  const approvals = useZipApprovals(true);
  const requests = useZipRequests(true);
  const orders = useZipPurchaseOrders(true);
  const lists = { approvals: approvals.items, requests: requests.items, orders: orders.items, approvalsLoading: approvals.loading };
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    strip: () => <Strip summary={summary} />,
    lists: () => (
      <div className="zp-lists">
        <SectionList
          address={`${PAGE}/section:lists`}
          render={{
            approvals: (n) => <Approvals title={titleOf(n, "Waiting on you")} list={approvals} sel={sel} select={select} />,
            requests: (n) => <Requests title={titleOf(n, "My requests")} list={requests} sel={sel} select={select} />,
            orders: (n) => <Orders title={titleOf(n, "Purchase orders")} list={orders} sel={sel} select={select} />,
          }}
        />
      </div>
    ),
    detail: () => (sel ? <Detail key={`${sel.kind}:${sel.id}`} sel={sel} lists={lists} select={select} open={open} /> : null),
  };
  return (
    <div className={`zp-grid${sel ? " with-detail" : ""}`}>
      <SectionList address={PAGE} render={render} />
    </div>
  );
}

/** Who I am in Zip, when it last synced, the counts, Sync now; a failed sync says so. */
function Strip({ summary: s }: { summary: ZipSummary }) {
  const { sync, busy, error } = useZipSync();
  const c = s.counts;
  return (
    <div className="zp-strip-wrap">
      <div className="zp-strip" role="group" aria-label="Zip summary">
        {s.zip_user && (
          <span>
            Zip user <b>{s.zip_user.name}</b>
            {s.zip_user.email && s.zip_user.email !== s.zip_user.name ? ` · ${s.zip_user.email}` : ""}
          </span>
        )}
        <span>{s.syncing ? "Refreshing from Zip" : s.synced_at ? <When ts={s.synced_at} prefix="Synced" /> : "Not synced yet"}</span>
        <span className="zp-counts">
          <span>
            <b className={c.approvals_waiting ? "warn" : undefined}>{c.approvals_waiting}</b> waiting on you
          </span>
          <span>
            <b>{c.open_requests}</b> open {c.open_requests === 1 ? "request" : "requests"}
          </span>
          <span>
            <b>{c.purchase_orders}</b> {c.purchase_orders === 1 ? "PO" : "POs"}
          </span>
        </span>
        <button type="button" className="btn zp-sync" disabled={busy} onClick={() => void sync()} aria-busy={busy || undefined}>
          {busy ? <LoaderCircle className="zp-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {busy ? "Syncing…" : "Sync now"}
        </button>
      </div>
      {s.status === "error" && <ZipError>{s.message || "The last sync from Zip failed; showing what was synced before."}</ZipError>}
      {error && <ZipError error={error} what="Zip" />}
      <p className="zp-muted">{READ_ONLY_NOTE}</p>
    </div>
  );
}

interface ListProps<T> {
  title: string;
  list: ZipList<T>;
  sel: Selected | null;
  select(s: Selected | null): void;
}

/** A list section: its count, the rows, Show more, and its own loading / error / empty line. */
function ListSection<T>({ title, list, empty, persist, children }: { title: string; list: ZipList<T>; empty: string; persist: string; children: ReactNode }) {
  const body = list.error ? (
    <ZipError error={list.error} what={title.toLowerCase()} onRetry={invalidateZip} />
  ) : list.loading ? (
    <p className="zp-muted">Loading…</p>
  ) : !list.items.length ? (
    <Empty>{empty}</Empty>
  ) : (
    <>
      {children}
      {list.more && (
        <button type="button" className="btn ghost zp-more" disabled={list.loadingMore} onClick={list.loadMore}>
          {list.loadingMore ? "Loading…" : "Show more"}
        </button>
      )}
    </>
  );
  return (
    <Section title={title} count={list.loading || list.error ? null : list.items.length} persistKey={`${KIND}.${persist}`}>
      {body}
    </Section>
  );
}

const isSel = (sel: Selected | null, kind: Selected["kind"], id: string) => !!sel && sel.kind === kind && sel.id === id;

function Approvals({ title, list, sel, select }: ListProps<ZipApproval>) {
  return (
    <ListSection title={title} list={list} empty="Nothing waiting on your approval." persist="approvals">
      <ul className="zp-rows apr" aria-label={title}>
        {list.items.map((a) => (
          <li key={a.id}>
            <button type="button" className="zp-row" aria-current={isSel(sel, "ap", a.id) || undefined} onClick={() => select({ kind: "ap", id: a.id })}>
              <span className="zp-num">{a.request.number ?? numberOf(a)}</span>
              <span>{a.request.name || a.title}</span>
              <span className="zp-sub zp-wide">{a.request.requester ?? ""}</span>
              <span className="zp-amt">{fmtAmount(a.amount, a.currency)}</span>
              <span className="zp-sub">{viaWord(a)}</span>
            </button>
          </li>
        ))}
      </ul>
    </ListSection>
  );
}

function Requests({ title, list, sel, select }: ListProps<ZipRequest>) {
  return (
    <ListSection title={title} list={list} empty="No Zip requests of yours yet." persist="requests">
      <ul className="zp-rows req" aria-label={title}>
        {list.items.map((r) => (
          <li key={r.id}>
            <button type="button" className="zp-row" aria-current={isSel(sel, "rq", r.id) || undefined} onClick={() => select({ kind: "rq", id: r.id })}>
              <span className="zp-num">{numberOf(r)}</span>
              <span>{r.title}</span>
              <span className="zp-sub zp-wide">{r.vendor ?? ""}</span>
              <span className="zp-amt">{fmtAmount(r.amount, r.currency)}</span>
              <ZipStatus state={r.state} label={r.status_label} />
              <span className="zp-sub zp-wide">{relationWord(r)}</span>
            </button>
          </li>
        ))}
      </ul>
    </ListSection>
  );
}

function Orders({ title, list, sel, select }: ListProps<ZipPurchaseOrder>) {
  return (
    <ListSection title={title} list={list} empty="No Zip purchase orders of yours yet." persist="orders">
      <ul className="zp-rows po" aria-label={title}>
        {list.items.map((p) => (
          <li key={p.id}>
            <button type="button" className="zp-row" aria-current={isSel(sel, "po", p.id) || undefined} onClick={() => select({ kind: "po", id: p.id })}>
              <span className="zp-num">{numberOf(p)}</span>
              <span>{p.vendor ?? p.title}</span>
              <span className="zp-sub">{receivedWord(p)}</span>
              <span className="zp-sub zp-wide">{invoiceWord(p)}</span>
              <span className="zp-sub zp-wide">{p.receipts.length ? count(p.receipts.length, "receipt") : ""}</span>
              <ZipStatus state={p.state} label={p.status_label} />
            </button>
          </li>
        ))}
      </ul>
    </ListSection>
  );
}
