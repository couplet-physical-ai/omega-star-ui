// The "Purchase requests" section on a part's record page: that part's requests, newest first, and
// "Request this part" (the New request drawer with the part filled in).
import { useState } from "react";
import { useCollection, useNavigate, type PluginSectionProps } from "@exowatt/omegastar-sdk";
import { Button, ErrorLine, FlowEmpty, Glyph, HumanSection } from "@exowatt/omegastar-ui";
import { NewRequestDrawer } from "./NewRequestDrawer";
import { StatusPill } from "./RequestDrawer";
import { API, PAGE, REQUESTS, dateText, partText, requesterOf, useLookups, type PurchaseRequest } from "./api";
import "./plugin.css";

const SHOWN = 10;

function RequestRow({ r }: { r: PurchaseRequest }) {
  const nav = useNavigate();
  const look = useLookups();
  return (
    <li>
      <button type="button" className="exowatt_purchase_requests-row" onClick={() => nav.openPluginPage(PAGE, { id: r.id })}>
        <StatusPill status={r.status} />
        <span className="exowatt_purchase_requests-row-main">
          {r.qty} wanted{r.need_by ? ` by ${dateText(r.need_by)}` : ""}
        </span>
        <span className="exowatt_purchase_requests-muted">{look.person(requesterOf(r))}</span>
      </button>
    </li>
  );
}

function PartRequestsFor({ partId, title }: { partId: string; title: string }) {
  const look = useLookups();
  const list = useCollection<PurchaseRequest>(API, REQUESTS, { part_id: partId, limit: SHOWN });
  const [asking, setAsking] = useState(false);
  const action = (
    <Button size="sm" icon={<Glyph name="plus" />} onClick={() => setAsking(true)}>
      Request this part
    </Button>
  );
  return (
    <HumanSection title={title} count={list.items.length} action={action} className="exowatt_purchase_requests-section">
      <ErrorLine error={list.error} what="purchase requests" onRetry={list.refresh} />
      {!list.items.length && !list.error && <FlowEmpty>{list.loading ? "Loading…" : "No purchase requests for this part"}</FlowEmpty>}
      {list.items.length > 0 && (
        <ul className="exowatt_purchase_requests-rows">
          {list.items.map((r) => (
            <RequestRow key={r.id} r={r} />
          ))}
        </ul>
      )}
      <NewRequestDrawer open={asking} onClose={() => setAsking(false)} partId={partId} partLabel={partText(look, partId)} />
    </HumanSection>
  );
}

export default function PartRequests({ node, record }: PluginSectionProps) {
  if (record?.kind !== "part") return null;
  return <PartRequestsFor key={record.id} partId={record.id} title={node.title ?? "Purchase requests"} />;
}
