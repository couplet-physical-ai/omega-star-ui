// Test fixtures for the live sheet pages: a small Omegastar mirror (parts, locations, stock,
// lots by PO, work orders, BOM) and helpers to sign a fake backend in with it.

import type { BomLine, Location, Lot, OsMirror, Part, PartRevision, Person, Station, StockLevel, Tool, WorkOrder } from "../../../omega/data";

const T0 = "2026-10-10T12:00:00Z";
const stamp = { created_at: T0, updated_at: T0 };

export const part = (id: string, part_number: string, name: string, extra: Partial<Part> = {}): Part =>
  ({ id, part_number, name, description: "", part_class: "component", trace_level: "lot", attrs: {}, netsuite_item_id: null, ...stamp, ...extra }) as Part;

export const loc = (id: string, code: string, name: string, kind: Location["kind"], parent_id: string | null = null): Location =>
  ({ id, code, name, kind, parent_id, ...stamp }) as Location;

export const level = (id: string, part_id: string, location_id: string, qty: number, lot_id: string | null = null, serial_id: string | null = null): StockLevel => ({
  id,
  part_id,
  location_id,
  lot_id: lot_id ?? (serial_id ? null : `lot-${id}`),
  serial_id,
  qty,
  last_move_id: `m-${id}`,
  updated_at: T0,
});

export const lot = (id: string, lot_code: string, part_id: string, status: Lot["status"], po: string | null, supplier: string | null, qty = 10, extra: Partial<Lot> = {}): Lot =>
  ({ id, lot_code, part_id, part_revision_id: null, supplier, supplier_lot: null, qty_received: qty, received_at: status === "expected" ? null : T0, netsuite_po_ref: po, status, attrs: {}, ...stamp, ...extra }) as Lot;

export const rev = (id: string, part_id: string, r: string): PartRevision => ({ id, part_id, rev: r, status: "released", released_at: T0, notes: "", ...stamp }) as PartRevision;
export const bom = (id: string, parent_revision_id: string, child_part_id: string, qty: number, find_number: string): BomLine =>
  ({ id, parent_revision_id, child_part_id, qty, find_number, ...stamp }) as BomLine;
export const wo = (id: string, wo_number: string, part_revision_id: string, status: WorkOrder["status"], extra: Partial<WorkOrder> = {}): WorkOrder =>
  ({ id, wo_number, part_revision_id, serial_id: null, station_id: null, status, started_at: status === "open" ? null : T0, completed_at: null, notes: "", ...stamp, ...extra }) as WorkOrder;
export const person = (id: string, name: string): Person => ({ id, email: `${id}@exowatt.com`, name, bingo_id: null, department: null, active: true, source: "bingo", synced_at: null, ...stamp }) as unknown as Person;

/** Warehouse WH-A with two bins, a lab; a lens (low), a frame (out), a bolt (ok, two bins) and a cable (no stock). */
export function inventoryMirror(): OsMirror {
  return {
    seq: 5,
    entities: {
      locations: [loc("L-wh", "WH-A", "Hondo warehouse A", "warehouse"), loc("L-a1", "A-01", "Bin A-01", "bin", "L-wh"), loc("L-a2", "A-02", "Bin A-02", "bin", "L-wh"), loc("L-lab", "LAB", "Test lab", "station")],
      parts: [
        part("p-lens", "P3-LENS-01", "Fresnel lens", { attrs: { uom: "ea", reorder_point: "20" } }),
        part("p-frame", "P3-FRAME-02", "Lens frame", { part_class: "assembly", attrs: { reorder_point: "5" } }),
        part("p-bolt", "HW-BOLT-M8", "M8 bolt", { part_class: "consumable", attrs: { uom: "pcs", reorder_point: "100" } }),
        part("p-cable", "EL-CABLE-9", "Harness cable"),
      ],
      stock_levels: [level("s1", "p-lens", "L-a1", 12, "lot-lens-1"), level("s2", "p-frame", "L-a2", 0, "lot-frame-1"), level("s3", "p-bolt", "L-a1", 300), level("s4", "p-bolt", "L-lab", 50)],
      lots: [lot("lot-lens-1", "LOT-LENS-1", "p-lens", "released", "PO-1001", "Lumen Optics")],
      people: [person("p-ada", "Ada Lovelace")],
    },
  };
}

/** Lots across three POs plus one without a PO. */
export function ordersMirror(): OsMirror {
  const base = inventoryMirror();
  return {
    ...base,
    entities: {
      ...base.entities,
      lots: [
        lot("l1", "LOT-A1", "p-lens", "expected", "PO-1001", "Lumen Optics", 40),
        lot("l2", "LOT-A2", "p-frame", "received", "PO-1001", "Lumen Optics", 8),
        lot("l3", "LOT-B1", "p-bolt", "released", "PO-1002", "Fastenal", 500),
        lot("l4", "LOT-B2", "p-bolt", "quarantined", "PO-1002", "Fastenal", 200),
        lot("l5", "LOT-C1", "p-cable", "expected", "PO-1003", "Wirecraft", 25),
        lot("l6", "LOT-X1", "p-lens", "received", null, "Lumen Optics", 5),
      ],
    },
  };
}

/** A P3 assembly revision with three BOM lines, two work orders. */
export function mfgMirror(): OsMirror {
  const base = inventoryMirror();
  const parts = [...(base.entities.parts as Part[]), part("p-p3", "P3-ASSY", "P3 thermal module", { part_class: "assembly", trace_level: "serial" })];
  return {
    ...base,
    entities: {
      ...base.entities,
      parts,
      part_revisions: [rev("r-p3", "p-p3", "C"), rev("r-lens", "p-lens", "A")],
      bom_lines: [bom("b1", "r-p3", "p-lens", 12, "10"), bom("b2", "r-p3", "p-frame", 1, "20"), bom("b3", "r-p3", "p-bolt", 48, "30")],
      work_orders: [wo("w1", "WO-0001", "r-p3", "in_progress", { notes: "First article" }), wo("w2", "WO-0002", "r-p3", "open")],
      stations: [{ id: "st1", code: "ST-01", name: "Assembly 1", location_id: null, ...stamp } as Station],
      tools: [{ id: "tool1", asset_tag: "TQ-7", name: "Torque wrench", kind: "torque", serial_no: null, station_id: "st1", ...stamp } as Tool],
    },
  };
}

/** n parts with one stock level each, for the 100k-row checks. */
export function bigMirror(n: number): OsMirror {
  const base = inventoryMirror();
  const parts: Part[] = [];
  const levels: StockLevel[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(part(`bp${i}`, `BULK-${String(i).padStart(6, "0")}`, `Bulk part ${i}`));
    levels.push(level(`bs${i}`, `bp${i}`, "L-a1", i % 7));
  }
  return { seq: 9, entities: { ...base.entities, parts, stock_levels: levels } };
}
