// One request in a side sheet: its facts, then the moves the signed-in person may make. Submit is the
// requester's; Approve / Reject / Create PO are an approver's (plugin settings) or an admin's.
import { useState, type ReactNode } from "react";
import { toast, useApi, useMutation, useNavigate, useRecord, type OmegastarError } from "@exowatt/omegastar-sdk";
import { Badge, Button, ConfirmDialog, Drawer, ErrorLine, Toolbar } from "@exowatt/omegastar-ui";
import { CreatePoForm } from "./CreatePoForm";
import { API, REQUESTS, dateText, partText, requesterOf, statusMeta, useLookups, usePermissions, type Api, type Permissions, type PurchaseRequest, type Status } from "./api";

export interface RequestDrawerProps {
  id: string | null;
  onClose(): void;
}

const errorWords = (e: OmegastarError | null) => (e ? [e.message, e.hint].filter(Boolean).join(" · ") : null);

export function StatusPill({ status }: { status: string | undefined }) {
  const m = statusMeta(status);
  return (
    <Badge tone={m.tone} tip={m.hint} plain>
      {m.label}
    </Badge>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Facts({ r }: { r: PurchaseRequest }) {
  const look = useLookups();
  const nav = useNavigate();
  return (
    <dl className="exowatt_purchase_requests-facts">
      <Fact term="Status">
        <StatusPill status={r.status} />
      </Fact>
      <Fact term="Part">
        <button type="button" className="exowatt_purchase_requests-link" onClick={() => nav.openRecord("part", r.part_id)}>
          {partText(look, r.part_id)}
        </button>
      </Fact>
      <Fact term="Quantity">{r.qty}</Fact>
      <Fact term="Need by">{dateText(r.need_by)}</Fact>
      <Fact term="Requested by">{look.person(requesterOf(r))}</Fact>
      <Fact term="Notes">{r.notes || "—"}</Fact>
      {r.po_id && (
        <Fact term="Purchase order">
          <button type="button" className="exowatt_purchase_requests-link" onClick={() => nav.openRecord("purchase_order", r.po_id!)}>
            Open purchase order
          </button>
        </Fact>
      )}
    </dl>
  );
}

interface Moves {
  submit: boolean;
  approve: boolean;
  reject: boolean;
  order: boolean;
}

/** What the person may do with `r` now. The server enforces the API's own access rules as well. */
export function movesFor(r: PurchaseRequest, p: Permissions): Moves {
  const s = r.status ?? "draft";
  return {
    submit: s === "draft" && (p.mine(r) || p.approver),
    approve: s === "submitted" && p.approver,
    reject: (s === "submitted" || s === "approved") && p.approver,
    order: s === "approved" && p.approver,
  };
}

const DONE: Partial<Record<Status, string>> = { submitted: "Request submitted", approved: "Request approved", rejected: "Request rejected" };

function Actions({ r, moves }: { r: PurchaseRequest; moves: Moves }) {
  const api = useApi<Api>(API);
  const nav = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const move = useMutation((status: Status) => api.update(REQUESTS, r.id, { status }));
  const run = (status: Status) =>
    move.run(status).then(
      () => toast(DONE[status] ?? "Saved", { tone: status === "rejected" ? "neutral" : "good" }),
      () => undefined,
    );
  return (
    <>
      <Toolbar label="Request actions" className="exowatt_purchase_requests-actions">
        {moves.submit && (
          <Button variant="primary" pending={move.pending} onClick={() => run("submitted")}>
            Submit for approval
          </Button>
        )}
        {moves.approve && (
          <Button variant="primary" pending={move.pending} onClick={() => run("approved")}>
            Approve
          </Button>
        )}
        {moves.reject && (
          <Button variant="danger" disabled={move.pending} onClick={() => setConfirm(true)}>
            Reject
          </Button>
        )}
        <Button variant="ghost" onClick={() => nav.openRecord("part", r.part_id)}>
          Open part
        </Button>
      </Toolbar>
      {move.error && <p className="exowatt_purchase_requests-error" role="alert">{errorWords(move.error)}</p>}
      <ConfirmDialog
        open={confirm}
        title="Reject this request?"
        message="The requester sees it as rejected. They can ask again with a new request."
        confirmLabel="Reject"
        tone="danger"
        onCancel={() => setConfirm(false)}
        onConfirm={() => move.run("rejected").then(() => (setConfirm(false), toast(DONE.rejected!)))}
      />
    </>
  );
}

export function RequestDrawer({ id, onClose }: RequestDrawerProps) {
  const { record: r, loading, error, refresh } = useRecord<PurchaseRequest>(API, REQUESTS, id);
  const perms = usePermissions();
  const look = useLookups();
  const title = r ? `Request · ${look.part(r.part_id)?.code || "part"} × ${r.qty}` : "Purchase request";
  const moves = r ? movesFor(r, perms) : null;
  return (
    <Drawer open={id !== null} title={title} onClose={onClose} className="exowatt_purchase_requests-drawer">
      <ErrorLine error={error} what="this request" onRetry={refresh} />
      {!r && loading && <p className="exowatt_purchase_requests-muted" role="status">Loading…</p>}
      {r && moves && (
        <>
          <Facts r={r} />
          <Actions r={r} moves={moves} />
          {moves.order && <CreatePoForm r={r} />}
        </>
      )}
    </Drawer>
  );
}
