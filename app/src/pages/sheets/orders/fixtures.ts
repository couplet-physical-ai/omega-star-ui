// Test fixtures for the Purchase orders page: a small Omegastar mirror with vendors, purchase orders
// (one created here, one imported from Ramp, one derived from InvenTree) and their lines. Never imported by the app.

import type { OsMirror, PurchaseOrder, PurchaseOrderLine, Vendor } from "../../../omega/data";
import { part, person } from "../live/fixtures";

const T0 = "2026-10-10T12:00:00Z";
const stamp = { created_at: T0, updated_at: T0, person_id: null, agent_id: null };

export const vendor = (id: string, name: string, extra: Partial<Vendor> = {}): Vendor => ({
  id,
  name,
  legal_name: null,
  source: "omegastar",
  ramp_vendor_id: null,
  inventree_company_id: null,
  netsuite_vendor_id: null,
  active: true,
  attrs: {},
  ...stamp,
  ...extra,
});

export const order = (id: string, extra: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id,
  po_number: null,
  title: "",
  vendor_id: null,
  status: "requested",
  requester_person_id: null,
  requester_name: null,
  project: "",
  category: "",
  currency: "USD",
  total: null,
  due_date: null,
  ordered_at: null,
  source: "omegastar",
  ramp_po_id: null,
  inventree_po_id: null,
  netsuite_po_ref: null,
  external_url: null,
  notes: "",
  attrs: {},
  ...stamp,
  ...extra,
});

export const poLine = (id: string, purchase_order_id: string, line_no: number, extra: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine => ({
  id,
  purchase_order_id,
  line_no,
  part_id: null,
  sku: "",
  description: "",
  qty: null,
  unit_price: null,
  received_qty: null,
  ramp_line_id: null,
  inventree_line_id: null,
  inventree_part_id: null,
  ...stamp,
  ...extra,
});

/** Three orders, newest first by id: po-3 (requested, here), po-2 (Ramp, ordered), po-1 (InvenTree-derived). */
export function procurementMirror(): OsMirror {
  return {
    seq: 9,
    entities: {
      people: [person("p-ada", "Ada Lovelace")],
      parts: [part("p-lens", "P3-LENS-01", "Fresnel lens")],
      vendors: [vendor("v-1", "Vendor One"), vendor("v-2", "Vendor Two", { source: "ramp", ramp_vendor_id: "rv-2" })],
      purchase_orders: [
        order("po-1", { status: "ordered", source: "inventree", ramp_po_id: "rpo-1" }),
        order("po-2", {
          po_number: "PO-2002",
          title: "Imported order",
          vendor_id: "v-2",
          status: "ordered",
          requester_name: "Grace Hopper",
          total: 250,
          source: "ramp",
          ramp_po_id: "rpo-2",
          external_url: "https://app.ramp.test/po/rpo-2",
        }),
        order("po-3", { po_number: "PO-000003-K", title: "Local request", vendor_id: "v-1", requester_person_id: "p-ada", project: "Pilot", total: 40, due_date: "2026-11-01" }),
      ],
      purchase_order_lines: [
        poLine("l-1", "po-1", 1, { sku: "IPN-9", description: "Derived line", inventree_part_id: 9, ramp_line_id: "rl-1" }),
        poLine("l-2", "po-2", 1, { description: "Imported line", qty: 5, unit_price: 50, ramp_line_id: "rl-2" }),
        poLine("l-3", "po-3", 1, { part_id: "p-lens", sku: "P3-LENS-01", description: "Lens", qty: 2, unit_price: 20, received_qty: 0 }),
      ],
    },
  };
}
