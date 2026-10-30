// The "Open requests" widget: how many requests wait on someone (draft, submitted, approved), each a
// button into the page filtered to that status; medium and large sizes also list the newest waiting ones.
import { useCollection, useNavigate, type PluginWidgetProps } from "@exowatt/omegastar-sdk";
import { ErrorLine, FlowEmpty, Panel } from "@exowatt/omegastar-ui";
import { StatusPill } from "./RequestDrawer";
import { API, OPEN, PAGE, REQUESTS, partText, statusMeta, useLookups, useStatusCounts, type PurchaseRequest } from "./api";
import "./plugin.css";

const WAITING: Record<string, string> = { draft: "Drafts", submitted: "Waiting for approval", approved: "Approved, needs a PO" };

function Waiting({ limit }: { limit: number }) {
  const nav = useNavigate();
  const look = useLookups();
  const list = useCollection<PurchaseRequest>(API, REQUESTS, { status: "submitted", limit });
  if (!list.items.length) return null;
  return (
    <ul className="exowatt_purchase_requests-rows" aria-label="Newest waiting for approval">
      {list.items.map((r) => (
        <li key={r.id}>
          <button type="button" className="exowatt_purchase_requests-row" onClick={() => nav.openPluginPage(PAGE, { id: r.id })}>
            <StatusPill status={r.status} />
            <span className="exowatt_purchase_requests-row-main">{partText(look, r.part_id)}</span>
            <span className="exowatt_purchase_requests-muted">× {r.qty}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function OpenRequests({ node, size }: PluginWidgetProps) {
  const nav = useNavigate();
  const { counts, error, refresh } = useStatusCounts();
  const total = OPEN.reduce<number | null>((n, s) => (counts[s] === null ? n : (n ?? 0) + counts[s]!), null);
  return (
    <Panel title={node.title ?? "Open requests"} count={total} className="exowatt_purchase_requests-widget">
      <ErrorLine error={error} what="request counts" onRetry={refresh} />
      <div className="exowatt_purchase_requests-tiles">
        {OPEN.map((s) => (
          <button key={s} type="button" className="exowatt_purchase_requests-tile" data-tone={statusMeta(s).tone} aria-label={`${WAITING[s]}, ${counts[s] ?? "not known yet"}`} onClick={() => nav.openPluginPage(PAGE, { stage: s })}>
            <b>{counts[s] ?? "—"}</b>
            <span>{WAITING[s]}</span>
          </button>
        ))}
      </div>
      {total === 0 && <FlowEmpty good>Nothing waiting</FlowEmpty>}
      {size !== "s" && <Waiting limit={size === "l" ? 8 : 4} />}
    </Panel>
  );
}
