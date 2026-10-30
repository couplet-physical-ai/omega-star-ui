// "Create PO" for an approved request: the `create-po` tool endpoint makes the purchase order in
// Omegastar, then the request becomes `ordered` and points at it (`po_id`).
import { useState } from "react";
import { toast, useApi, useMutation, useNavigate, type ApiClient } from "@exowatt/omegastar-sdk";
import { Field, Form } from "@exowatt/omegastar-ui";
import { API, REQUESTS, partText, useLookups, uuidv7, type Api, type PurchaseRequest } from "./api";

const isConflict = (e: unknown) => (e as { code?: unknown } | null)?.code === "conflict";

/** Creates the PO with a client-chosen id, so a retry after a half-done attempt never makes a second one. */
async function createPo(api: ApiClient<Api>, r: PurchaseRequest, vendor: string, title: string, poId: string) {
  const body = { vendor, title, po_id: poId, part_id: r.part_id, qty: r.qty, ...(r.need_by ? { need_by: r.need_by } : {}), ...(r.notes ? { notes: r.notes } : {}) };
  const made = await api.call("create-po", body).catch((e: unknown) => {
    if (isConflict(e)) return { order: { id: poId, po_number: null, title, status: "requested" } };
    throw e;
  });
  await api.update(REQUESTS, r.id, { status: "ordered", po_id: made.order.id });
  return made.order;
}

export function CreatePoForm({ r }: { r: PurchaseRequest }) {
  const api = useApi<Api>(API);
  const nav = useNavigate();
  const look = useLookups();
  const [poId] = useState(uuidv7);
  const [vendor, setVendor] = useState("");
  const [title, setTitle] = useState(() => `${partText(look, r.part_id)} × ${r.qty}`);
  const [vendorError, setVendorError] = useState<string | null>(null);
  const make = useMutation(() => createPo(api, r, vendor.trim(), title.trim() || partText(look, r.part_id), poId));

  async function submit(): Promise<boolean> {
    setVendorError(vendor.trim() ? null : "Who sells it? A new name creates the vendor.");
    if (!vendor.trim()) return false;
    const order = await make.run().catch(() => null);
    if (order) toast(`Created ${order.po_number ?? "the purchase order"}`, { tone: "good", action: { label: "Open", run: () => nav.openRecord("purchase_order", order.id) } });
    return true;
  }

  return (
    <section className="exowatt_purchase_requests-po" aria-labelledby="exowatt_purchase_requests-po-h">
      <h3 id="exowatt_purchase_requests-po-h" className="exowatt_purchase_requests-subhead">
        Create purchase order
      </h3>
      <Form label="Create purchase order" submitLabel="Create PO" onSubmit={submit} pending={make.pending} error={make.error ? [make.error.message, make.error.hint].filter(Boolean).join(" · ") : null}>
        <Field label="Vendor" required value={vendor} onChange={setVendor} error={vendorError} hint="Matched by name; a new name creates the vendor." />
        <Field label="PO title" value={title} onChange={setTitle} maxLength={200} />
      </Form>
    </section>
  );
}
