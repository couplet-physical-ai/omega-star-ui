// The "Purchase requests" page (Procurement): status strip, a searchable, filterable table, the
// "New request" drawer (also opened by the command, `?new=1`) and one request's drawer (`?id=`).
import { useMemo } from "react";
import { useCollection, type PluginPageProps } from "@exowatt/omegastar-sdk";
import { Button, DataTable, day, Field, FlowPage, Glyph, PageHeader, SearchInput, StageStrip, stageParam, type Column, type Stage } from "@exowatt/omegastar-ui";
import { NewRequestDrawer } from "./NewRequestDrawer";
import { RequestDrawer, StatusPill } from "./RequestDrawer";
import { API, REQUESTS, STATUSES, dateText, requesterOf, useLookups, usePermissions, useStatusCounts, type Lookups, type PurchaseRequest } from "./api";
import "./plugin.css";

const PAGE_SIZE = 50;

function columnsFor(look: Lookups): Column<PurchaseRequest>[] {
  return [
    { id: "part", title: "Part", value: (r) => look.part(r.part_id)?.code ?? "", render: (r) => <PartCell look={look} id={r.part_id} /> },
    { id: "qty", title: "Qty", value: (r) => r.qty, align: "end", width: "72px" },
    { id: "need_by", title: "Need by", value: (r) => r.need_by ?? "", render: (r) => dateText(r.need_by) },
    { id: "requester", title: "Requested by", value: (r) => look.person(requesterOf(r)) },
    { id: "status", title: "Status", value: (r) => STATUSES.findIndex((s) => s.key === (r.status ?? "draft")), render: (r) => <StatusPill status={r.status} /> },
    { id: "created", title: "Asked", value: (r) => r.created_at, render: (r) => day(r.created_at) },
  ];
}

function PartCell({ look, id }: { look: Lookups; id: string }) {
  const p = look.part(id);
  if (!p) return <span className="exowatt_purchase_requests-muted">Unknown part</span>;
  return (
    <span className="exowatt_purchase_requests-part">
      <b>{p.code}</b>
      <span>{p.name}</span>
    </span>
  );
}

/** The list query from the page params: `stage`, `q` and `who=me`. */
function listQuery(stage: string | null, q: string, me: string | null): Record<string, string | number> {
  return { limit: PAGE_SIZE, ...(stage ? { status: stage } : {}), ...(q ? { q } : {}), ...(me ? { requester: me } : {}) };
}

function useStages(): Stage[] {
  const { counts } = useStatusCounts();
  return STATUSES.map((s) => ({ key: s.key, label: s.label, count: counts[s.key], hint: s.hint }));
}

export default function RequestsPage({ node, params, setParams }: PluginPageProps) {
  const look = useLookups();
  const { actor } = usePermissions();
  const [stage, setStage] = stageParam(params, setParams);
  const q = params.q ?? "";
  const mine = params.who === "me" && !!actor;
  const query = useMemo(() => listQuery(stage, q, mine ? actor!.personId : null), [stage, q, mine, actor]);
  const list = useCollection<PurchaseRequest>(API, REQUESTS, query);
  const columns = useMemo(() => columnsFor(look), [look]);
  const stages = useStages();
  const tools = (
    <>
      <SearchInput value={q} onChange={(v) => setParams({ q: v })} label="Search requests" placeholder="Search notes…" />
      <Field
        label="Requested by"
        hideLabel
        type="select"
        required
        value={mine ? "me" : "anyone"}
        onChange={(v) => setParams({ who: v === "me" ? "me" : "" })}
        options={[
          { value: "anyone", label: "Anyone" },
          { value: "me", label: "Me" },
        ]}
        className="exowatt_purchase_requests-who"
      />
    </>
  );
  const newButton = (
    <Button key="new" variant="primary" icon={<Glyph name="plus" />} onClick={() => setParams({ new: "1" })}>
      New request
    </Button>
  );
  return (
    <FlowPage className="exowatt_purchase_requests-page">
      <PageHeader title={node.title ?? "Purchase requests"} tip="Ask to buy a part. Approvers approve or reject requests and turn approved ones into purchase orders." actions={newButton} />
      <StageStrip stages={stages} value={stage} onSelect={setStage} label="Request status" noun="request" arrows={false} tools={tools} />
      <DataTable
        label="Purchase requests"
        columns={columns}
        rows={list.items}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${look.part(r.part_id)?.code ?? "Request"} × ${r.qty}`}
        loading={list.loading}
        error={list.error ? list.error.message : null}
        onRetry={list.refresh}
        empty={stage || q || mine ? "No requests match" : "No purchase requests yet"}
        onRowClick={(r) => setParams({ id: r.id })}
        footer={list.more ? <Button onClick={list.next} pending={list.loading}>Load more</Button> : null}
      />
      <NewRequestDrawer open={params.new === "1"} onClose={() => setParams({ new: "" })} onCreated={(r) => setParams({ new: "", id: r.id })} />
      <RequestDrawer id={params.id || null} onClose={() => setParams({ id: "" })} />
    </FlowPage>
  );
}
