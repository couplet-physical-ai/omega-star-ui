// A fictional, read-only-at-rest snapshot shaped like Omega Star's shared demo story.
// Every identifier is deterministic; the live DemoBackend owns edits in memory only.
import type {
  Agent, BomLine, Commissioning, EmsLink, Fault, FunctionalLocation, InstalledAsset, Location,
  Lot, Machine, Milestone, Ncr, OsMirror, Part, PartRevision, Person, PurchaseOrder,
  PurchaseOrderLine, Qualification, Serial, Site, SpaceGoal, SpaceProfile, StockLevel,
  StockMove, Tool, Vendor, WorkOrder,
} from "../omega/data/types";
import type { HistoryItem } from "../omega/data/types";
import type { ShipmentTracking } from "../pages/transit/model";

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const at = (day: number, hour = 12) => `2026-10-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const stamp = (day: number) => ({ created_at: at(day, 8), updated_at: at(day, 12) });

export const DEMO_IDS = {
  reviewer: id(1),
  people: { mira: id(2), noah: id(3), ines: id(4) },
  parts: { unit: id(20), hive: id(21), lens: id(22), receiver: id(23), tsm: id(24), cell: id(25) },
  revisions: { unit: id(30), hive: id(31), lens: id(32), receiver: id(33), tsm: id(34), cell: id(35) },
  lot: id(40), freshLot: id(41),
  locations: { warehouse: id(50), aisle: id(51), line: id(52), marfa: id(53), alpine: id(54) },
  sites: { marfa: id(60), alpine: id(61) },
  pads: { marfa: id(62), alpine: id(63) },
  units: { marfa: id(100), alpine: id(110), transit: id(120) },
  workOrders: { marfa: id(140), alpine: id(141), transit: id(142) },
  fault: id(160), ncr: id(161), shipment: id(170),
};

const { parts: partIds, revisions: revIds, locations: locIds, sites: siteIds, pads, units } = DEMO_IDS;

const people: Person[] = [
  { id: DEMO_IDS.reviewer, email: "demo@exowatt.com", name: "Demo Reviewer", bingo_id: null, department: "Demo", active: true, source: "seed", synced_at: null, ...stamp(1) },
  { id: DEMO_IDS.people.mira, email: "mira.solis@example.test", name: "Mira Solis", bingo_id: null, department: "Manufacturing", active: true, source: "seed", synced_at: null, ...stamp(1) },
  { id: DEMO_IDS.people.noah, email: "noah.park@example.test", name: "Noah Park", bingo_id: null, department: "Quality", active: true, source: "seed", synced_at: null, ...stamp(1) },
  { id: DEMO_IDS.people.ines, email: "ines.valdez@example.test", name: "Ines Valdez", bingo_id: null, department: "Deployment", active: true, source: "seed", synced_at: null, ...stamp(1) },
];

const parts: Part[] = [
  { id: partIds.unit, part_number: "P3-UNIT", name: "P3 thermal battery unit", description: "Four solar-collector hives charge a thermal storage module that drives the power block.", part_class: "assembly", trace_level: "serial", attrs: { platform: "P3", unit_kind: "p3", drawing: "P3-UNIT-GA-001" }, netsuite_item_id: null, ...stamp(1) },
  { id: partIds.hive, part_number: "P3-HIVE", name: "P3 hive, solar collector sub-assembly", description: "Lens frame, Fresnel lens and receiver; four per P3 unit.", part_class: "sub_assembly", trace_level: "serial", attrs: { platform: "P3", drawing: "P3-HIVE-ASM-010" }, netsuite_item_id: null, ...stamp(1) },
  { id: partIds.lens, part_number: "HIVE-LENS", name: "Hive Fresnel lens, PMMA", description: "UV-stabilised PMMA lens; the clamp ring is torqued in an eight-bolt star pattern.", part_class: "component", trace_level: "lot", attrs: { material: "PMMA", supplier: "Lumen Optics" }, netsuite_item_id: null, ...stamp(1) },
  { id: partIds.receiver, part_number: "HIVE-RECEIVER", name: "Hive solar receiver", description: "Selective-coated absorber that transfers concentrated solar heat to the storage loop.", part_class: "component", trace_level: "serial", attrs: { coating: "selective black", supplier: "Permian Thermal" }, netsuite_item_id: null, ...stamp(1) },
  { id: partIds.tsm, part_number: "P3-TSM", name: "P3 thermal storage module", description: "Insulated module of thermal storage cells for charge and dispatch.", part_class: "assembly", trace_level: "serial", attrs: { platform: "P3", drawing: "P3-TSM-ASM-020" }, netsuite_item_id: null, ...stamp(1) },
  { id: partIds.cell, part_number: "TSM-CELL", name: "Thermal storage cell", description: "Sintered ceramic storage cell, tracked by bill of materials.", part_class: "component", trace_level: "none", attrs: { material: "sintered ceramic" }, netsuite_item_id: null, ...stamp(1) },
];

const partRevisions: PartRevision[] = parts.map((p, i) => ({ id: Object.values(revIds)[i], part_id: p.id, rev: "A", status: "released", released_at: at(2), notes: "Pilot release for the 2026 P3 field builds", ...stamp(2) }));
const bomLines: BomLine[] = [
  { id: id(70), parent_revision_id: revIds.unit, child_part_id: partIds.hive, find_number: "10", qty: 4, ...stamp(2) },
  { id: id(71), parent_revision_id: revIds.unit, child_part_id: partIds.tsm, find_number: "20", qty: 1, ...stamp(2) },
  { id: id(72), parent_revision_id: revIds.hive, child_part_id: partIds.lens, find_number: "10", qty: 1, ...stamp(2) },
  { id: id(73), parent_revision_id: revIds.hive, child_part_id: partIds.receiver, find_number: "20", qty: 1, ...stamp(2) },
  { id: id(74), parent_revision_id: revIds.tsm, child_part_id: partIds.cell, find_number: "10", qty: 48, ...stamp(2) },
];

const locations: Location[] = [
  { id: locIds.warehouse, code: "WH-AUS", name: "Austin warehouse", kind: "warehouse", parent_id: null, ...stamp(1) },
  { id: locIds.aisle, code: "WH-AUS-A3", name: "Austin warehouse, aisle A3", kind: "bin", parent_id: locIds.warehouse, ...stamp(1) },
  { id: locIds.line, code: "AUS-LINE-1", name: "Austin P3 assembly line 1", kind: "station", parent_id: null, ...stamp(1) },
  { id: locIds.marfa, code: "MARFA-YARD", name: "SITE-MARFA laydown yard", kind: "site", parent_id: null, ...stamp(1) },
  { id: locIds.alpine, code: "ALPINE-YARD", name: "SITE-ALPINE laydown yard", kind: "site", parent_id: null, ...stamp(1) },
];

const sites: Site[] = [
  { id: siteIds.marfa, code: "SITE-MARFA", name: "Marfa pilot site", ems_site_id: "site-0042", address: "US-90 W, Marfa, Presidio County, TX", lat: 30.3094, lon: -104.0206, status: "operating", ...stamp(8) },
  { id: siteIds.alpine, code: "SITE-ALPINE", name: "Alpine pilot site", ems_site_id: "site-0057", address: "TX-118 N, Alpine, Brewster County, TX", lat: 30.3743, lon: -103.6611, status: "commissioning", ...stamp(9) },
];
const functionalLocations: FunctionalLocation[] = [
  { id: pads.marfa, site_id: siteIds.marfa, code: "P3-01", name: "P3 pad 01", kind: "slot", parent_id: null, ...stamp(8) },
  { id: id(64), site_id: siteIds.marfa, code: "P3-02", name: "P3 pad 02", kind: "slot", parent_id: null, ...stamp(8) },
  { id: pads.alpine, site_id: siteIds.alpine, code: "P3-01", name: "P3 pad 01", kind: "slot", parent_id: null, ...stamp(9) },
  { id: id(65), site_id: siteIds.alpine, code: "P3-02", name: "P3 pad 02", kind: "slot", parent_id: null, ...stamp(9) },
];

const lots: Lot[] = [
  { id: DEMO_IDS.lot, lot_code: "LOT-2026-0917", part_id: partIds.lens, part_revision_id: revIds.lens, supplier: "Lumen Optics", supplier_lot: "LO-88213", qty_received: 500, received_at: at(3), netsuite_po_ref: "PO-4471", status: "quarantined", attrs: { carton_count: 25, coa: "LO-88213-COA", hold_note: "One lens fracture under field review" }, ...stamp(3) },
  { id: DEMO_IDS.freshLot, lot_code: "LOT-2026-0922", part_id: partIds.lens, part_revision_id: revIds.lens, supplier: "Lumen Optics", supplier_lot: "LO-88406", qty_received: 240, received_at: at(6), netsuite_po_ref: "PO-4488", status: "released", attrs: { carton_count: 12, coa: "LO-88406-COA" }, ...stamp(6) },
];
const stockLevels: StockLevel[] = [
  { id: id(80), part_id: partIds.lens, location_id: locIds.aisle, lot_id: DEMO_IDS.lot, serial_id: null, qty: 484, last_move_id: id(86), updated_at: at(13) },
  { id: id(81), part_id: partIds.lens, location_id: locIds.aisle, lot_id: DEMO_IDS.freshLot, serial_id: null, qty: 232, last_move_id: id(87), updated_at: at(13) },
  { id: id(82), part_id: partIds.receiver, location_id: locIds.aisle, lot_id: null, serial_id: null, qty: 18, last_move_id: id(88), updated_at: at(10) },
  { id: id(83), part_id: partIds.cell, location_id: locIds.aisle, lot_id: null, serial_id: null, qty: 384, last_move_id: id(89), updated_at: at(10) },
];

const vendors: Vendor[] = [
  { id: id(90), name: "Lumen Optics", legal_name: "Lumen Optics LLC", source: "omegastar", ramp_vendor_id: null, inventree_company_id: null, netsuite_vendor_id: "LO-0082", active: true, attrs: { region: "Texas" }, person_id: null, agent_id: null, ...stamp(1) },
  { id: id(91), name: "Permian Thermal", legal_name: "Permian Thermal Systems", source: "omegastar", ramp_vendor_id: null, inventree_company_id: null, netsuite_vendor_id: "PT-0031", active: true, attrs: { region: "Texas" }, person_id: null, agent_id: null, ...stamp(1) },
];
const purchaseOrders: PurchaseOrder[] = [
  { id: id(92), po_number: "PO-4471", title: "P3 pilot Fresnel lenses", vendor_id: vendors[0].id, status: "received", requester_person_id: DEMO_IDS.people.mira, requester_name: "Mira Solis", project: "P3 pilot", category: "Components", currency: "USD", total: 62_500, due_date: "2026-10-03", ordered_at: at(1), source: "omegastar", ramp_po_id: null, inventree_po_id: null, netsuite_po_ref: "PO-4471", external_url: null, notes: "AQL 1.0 incoming inspection; certificate attached.", attrs: {}, person_id: DEMO_IDS.people.mira, agent_id: null, ...stamp(1) },
  { id: id(93), po_number: "PO-4488", title: "Replacement lens lot", vendor_id: vendors[0].id, status: "approved", requester_person_id: DEMO_IDS.people.noah, requester_name: "Noah Park", project: "P3 pilot", category: "Quality recovery", currency: "USD", total: 30_000, due_date: "2026-10-19", ordered_at: at(6), source: "omegastar", ramp_po_id: null, inventree_po_id: null, netsuite_po_ref: "PO-4488", external_url: null, notes: "Separate supplier lot for the second pilot build.", attrs: {}, person_id: DEMO_IDS.people.noah, agent_id: null, ...stamp(6) },
];
const purchaseOrderLines: PurchaseOrderLine[] = [
  { id: id(94), purchase_order_id: purchaseOrders[0].id, line_no: 1, part_id: partIds.lens, sku: "HIVE-LENS", description: "PMMA Fresnel lens", qty: 500, unit_price: 125, received_qty: 500, ramp_line_id: null, inventree_line_id: null, inventree_part_id: null, person_id: null, agent_id: null, ...stamp(1) },
  { id: id(95), purchase_order_id: purchaseOrders[1].id, line_no: 1, part_id: partIds.lens, sku: "HIVE-LENS", description: "Replacement PMMA Fresnel lens", qty: 240, unit_price: 125, received_qty: 0, ramp_line_id: null, inventree_line_id: null, inventree_part_id: null, person_id: null, agent_id: null, ...stamp(6) },
];

const agents: Agent[] = [
  { id: id(96), name: "dexi-5-01", kind: "robot", owner_person_id: null, meta: { vendor: "Dodo", model: "DEXI-5", home_site: "SITE-MARFA", payload: "RGB + LWIR" }, ...stamp(1) },
  { id: id(97), name: "rig-aus-1", kind: "gateway", owner_person_id: null, meta: { line: "AUS-LINE-1", forwards: ["TQ-017", "EOL-AUS-1"] }, ...stamp(1) },
  { id: id(98), name: "ems-bridge", kind: "service", owner_person_id: DEMO_IDS.reviewer, meta: { source: "cloud-ems", forwards: "alarms as faults" }, ...stamp(1) },
];
const stations = [
  { id: id(130), code: "ST-HIVE-1", name: "Hive build cell 1", location_id: locIds.line, ...stamp(2) },
  { id: id(131), code: "ST-EOL-1", name: "P3 end-of-line test bay", location_id: locIds.line, ...stamp(2) },
];
const tools: Tool[] = [
  { id: id(132), asset_tag: "TQ-017", name: "Atlas Copco QST torque spindle", kind: "torque", serial_no: "QST-50-8812", station_id: stations[0].id, ...stamp(2) },
  { id: id(133), asset_tag: "EOL-AUS-1", name: "P3 end-of-line test rig", kind: "test_rig", serial_no: "EOLR-0001", station_id: stations[1].id, ...stamp(2) },
];
const qualifications: Qualification[] = [
  { id: id(134), person_id: DEMO_IDS.people.mira, skill: "torque-L2", granted_at: at(2), expires_at: "2027-04-01T00:00:00.000Z", created_at: at(2) },
  { id: id(135), person_id: DEMO_IDS.people.noah, skill: "final-inspection", granted_at: at(2), expires_at: null, created_at: at(2) },
];

export const demoSerials: Serial[] = [
  { id: units.marfa, serial_no: "P3-000001", part_id: partIds.unit, part_revision_id: revIds.unit, lot_id: null, status: "operating", firmware: "p3-control 1.8.2", attrs: { site_code: "SITE-MARFA", installed_at: at(10), scenario: "field-demo" }, ...stamp(4) },
  { id: units.alpine, serial_no: "P3-000002", part_id: partIds.unit, part_revision_id: revIds.unit, lot_id: null, status: "installed", firmware: "p3-control 1.8.2", attrs: { site_code: "SITE-ALPINE", scenario: "field-demo" }, ...stamp(6) },
  { id: units.transit, serial_no: "P3-000003", part_id: partIds.unit, part_revision_id: revIds.unit, lot_id: null, status: "in_transit", firmware: "p3-control 1.8.2", attrs: { destination: "SITE-ALPINE", scenario: "field-demo" }, ...stamp(10) },
];
const workOrders: WorkOrder[] = [
  { id: DEMO_IDS.workOrders.marfa, wo_number: "WO-26042", part_revision_id: revIds.unit, serial_id: units.marfa, station_id: stations[0].id, status: "complete", started_at: at(4), completed_at: at(7), notes: "P3-000001 build for SITE-MARFA", ...stamp(4) },
  { id: DEMO_IDS.workOrders.alpine, wo_number: "WO-26057", part_revision_id: revIds.unit, serial_id: units.alpine, station_id: stations[0].id, status: "complete", started_at: at(6), completed_at: at(9), notes: "P3-000002 build for SITE-ALPINE", ...stamp(6) },
  { id: DEMO_IDS.workOrders.transit, wo_number: "WO-26063", part_revision_id: revIds.unit, serial_id: units.transit, station_id: stations[0].id, status: "in_progress", started_at: at(10), completed_at: null, notes: "Final inspection before shipment to SITE-ALPINE", ...stamp(10) },
];

const installedAssets: InstalledAsset[] = [
  { id: id(144), functional_location_id: pads.marfa, site_id: siteIds.marfa, serial_id: units.marfa, valid_from: at(10), valid_to: null, note: "Set on pad P3-01 by 60 t crane; BOL-AUS-26-1002", recorded_at: at(10), person_id: DEMO_IDS.people.ines, agent_id: null },
  { id: id(145), functional_location_id: pads.alpine, site_id: siteIds.alpine, serial_id: units.alpine, valid_from: at(12), valid_to: null, note: "Set on pad P3-01; electrical inspection in progress", recorded_at: at(12), person_id: DEMO_IDS.people.ines, agent_id: null },
];
const checklist = (done: boolean) => [
  { code: "MECH-ANCHOR", title: "Anchor bolts torqued and paint-marked", status: done ? "pass" : "pending", note: done ? "Verified at 118 N·m" : "Awaiting field sign-off" },
  { code: "ELEC-ISO", title: "DC insulation resistance ≥1 GΩ", status: done ? "pass" : "pending", note: done ? "2.1 GΩ at 1 kV" : "Test scheduled" },
  { code: "EMS-COMMS", title: "EMS telemetry live for 15 minutes", status: done ? "pass" : "pending", note: done ? "All tags reporting at 1 Hz" : "Gateway paired; soak test pending" },
  { code: "SAFETY-ESTOP", title: "E-stop and fire-panel interlock tested", status: done ? "pass" : "pending", note: done ? "Witnessed by site lead" : "Awaiting witness" },
  { code: "FIRST-CHARGE", title: "First solar charge: storage temperature rising", status: done ? "pass" : "pending", note: done ? "Storage +38 K in first afternoon" : "Scheduled for clear weather" },
];
const commissionings: Commissioning[] = [
  { id: id(146), serial_id: units.marfa, site_id: siteIds.marfa, functional_location_id: pads.marfa, ems_link_id: id(147), checklist: checklist(true), status: "complete", completed_at: at(11), ...stamp(10) },
  { id: id(148), serial_id: units.alpine, site_id: siteIds.alpine, functional_location_id: pads.alpine, ems_link_id: null, checklist: checklist(false), status: "open", completed_at: null, ...stamp(12) },
];
const emsLinks: EmsLink[] = [
  { id: id(147), serial_id: units.marfa, ems_site_id: "site-0042", ems_system_id: "p3-01", tag_map: { soc_pct: "p3_01/tsm/soc", storage_temp_c: "p3_01/tsm/t_core", charge_kw: "p3_01/pcs/p_charge" }, active: true, person_id: DEMO_IDS.people.ines, agent_id: null, ...stamp(11) },
];
const faults: Fault[] = [
  { id: DEMO_IDS.fault, serial_id: units.marfa, site_id: siteIds.marfa, functional_location_id: pads.marfa, source: "ems", severity: "major", code: "HIVE-DT-HIGH", title: "Hive 3 lens delta-T above fleet baseline", description: "Site telemetry found a 31 K delta against a 4 K fleet median. A field inspection is underway; output is reduced while the lens is checked.", photo_blob_ids: [], ems_event_ref: "evt-site-0042-20261012-194200-0007", status: "acknowledged", acknowledged_at: at(13), closed_at: null, occurred_at: at(13, 19), recorded_at: at(13, 19), person_id: DEMO_IDS.people.ines, agent_id: null, ...stamp(13) },
];
const ncrs: Ncr[] = [
  { id: DEMO_IDS.ncr, ncr_number: "NCR-2026-014", title: "Inspect Fresnel lens from LOT-2026-0917", description: "A hairline crack appeared at the lower clamp boss after field operation. Contain the lot and inspect lenses before the next build.", serial_id: units.marfa, lot_id: DEMO_IDS.lot, part_revision_id: revIds.lens, fault_id: DEMO_IDS.fault, site_id: siteIds.marfa, severity: "major", status: "review", disposition: null, disposition_note: "Replacement lot approved; supplier analysis pending.", record_blob_ids: [], closed_at: null, person_id: DEMO_IDS.people.noah, agent_id: null, ...stamp(13) },
];

// Subassemblies mirror the build story: four hives, four receivers and one thermal module per unit.
const componentSpecs: { no: string; part: keyof typeof partIds; parent: string; status: Serial["status"]; lot?: string }[] = [];
for (const [unitNo, rootId, hiveStart, receiverStart, tsmNo, status] of [
  [1, units.marfa, 101, 311, "000001", "installed"],
  [2, units.alpine, 91, 297, "000002", "installed"],
  [3, units.transit, 105, 315, "000003", "built"],
] as const) {
  for (let i = 0; i < 4; i++) {
    const hive = `P3H-${String(hiveStart + i).padStart(6, "0")}`;
    componentSpecs.push({ no: hive, part: "hive", parent: rootId, status, lot: DEMO_IDS.lot });
    componentSpecs.push({ no: `RCV-24-${String(receiverStart + i).padStart(4, "0")}`, part: "receiver", parent: rootId, status: "built" });
  }
  componentSpecs.push({ no: `TSM-${tsmNo}`, part: "tsm", parent: rootId, status: "built" });
  // Keep the unit number in the array construction explicit: it anchors the storyline in the demo seeder.
  void unitNo;
}
for (const [i, spec] of componentSpecs.entries()) {
  demoSerials.push({
    id: id(200 + i), serial_no: spec.no, part_id: partIds[spec.part],
    part_revision_id: revIds[spec.part], lot_id: spec.lot ?? null, status: spec.status,
    firmware: null, attrs: { parent_serial_id: spec.parent, field_story: true }, ...stamp(4 + Math.floor(i / 9)),
  });
}

const stockMoves: StockMove[] = [
  { id: id(86), kind: "receive", lot_id: DEMO_IDS.lot, serial_id: null, qty: 500, from_location_id: null, to_location_id: locIds.aisle, reference: "PO-4471", occurred_at: at(3), recorded_at: at(3), person_id: DEMO_IDS.people.mira, agent_id: null },
  { id: id(87), kind: "receive", lot_id: DEMO_IDS.freshLot, serial_id: null, qty: 240, from_location_id: null, to_location_id: locIds.aisle, reference: "PO-4488", occurred_at: at(6), recorded_at: at(6), person_id: DEMO_IDS.people.mira, agent_id: null },
  { id: id(88), kind: "issue", lot_id: DEMO_IDS.lot, serial_id: null, qty: 16, from_location_id: locIds.aisle, to_location_id: locIds.line, reference: "WO-26042 / WO-26057", occurred_at: at(10), recorded_at: at(10), person_id: DEMO_IDS.people.mira, agent_id: null },
  { id: id(89), kind: "ship", lot_id: null, serial_id: units.transit, qty: 1, from_location_id: locIds.line, to_location_id: locIds.alpine, reference: "BOL-AUS-26-1014", occurred_at: at(14), recorded_at: at(14), person_id: DEMO_IDS.people.ines, agent_id: null },
];

const shipment: ShipmentTracking = {
  shipment: {
    id: DEMO_IDS.shipment, reference: "BOL-AUS-26-1014", vehicle_location_id: locIds.alpine,
    origin_location_id: locIds.line, origin_lat: 30.2672, origin_lon: -97.7431,
    destination_site_id: siteIds.alpine, planned_departure_at: at(14, 7), planned_arrival_at: at(16, 18),
    departed_at: at(14, 8), arrived_at: null, status: "in_transit", geofence_m: 500,
    attrs: { carrier: "Westline Freight", simulated: false }, scenario: null, created_at: at(14, 7), updated_at: at(14, 12),
  },
  vehicle_code: "TRK-042", vehicle_name: "Westline flatbed 42",
  destination: { site_id: siteIds.alpine, code: "SITE-ALPINE", name: "Alpine pilot site", lat: 30.3743, lon: -103.6611 },
  last_fix: { lat: 30.083, lon: -101.978, speed_mps: 22.4, heading_deg: 254, occurred_at: at(14, 12) },
  fix_count: 8,
  eta: { eta: at(16, 16), method: "gps_pace", remaining_km: 193, total_km: 610, progress: 0.684, pace_kmh: 74, at_destination: false, late_by_s: -7200 },
  units: [{ serial_id: units.transit, serial_no: "P3-000003", status: "in_transit", shipped_at: at(14, 8) }],
  trail: [
    { lat: 30.2672, lon: -97.7431, speed_mps: 0, heading_deg: 0, occurred_at: at(14, 8) },
    { lat: 30.242, lon: -98.493, speed_mps: 20.2, heading_deg: 258, occurred_at: at(14, 9) },
    { lat: 30.181, lon: -99.369, speed_mps: 22.1, heading_deg: 256, occurred_at: at(14, 10) },
    { lat: 30.083, lon: -101.978, speed_mps: 22.4, heading_deg: 254, occurred_at: at(14, 12) },
  ],
};
export const demoShipments: ShipmentTracking[] = [shipment];

const machines: Machine[] = [
  { id: id(150), name: "DEXI-5 inspection rover", kind: "robot", space_id: "operations", description: "RGB + LWIR inspection robot assigned to the Marfa pilot.", host: null, agent_id: agents[0].id, status: "busy", last_heartbeat_at: at(14, 11), attrs: { site_code: "SITE-MARFA", model: "DEXI-5" }, ...stamp(2) },
  { id: id(151), name: "Austin P3 line gateway", kind: "robot", space_id: "manufacturing", description: "Forwards torque spindle and end-of-line test station events.", host: "AUS-LINE-1", agent_id: agents[1].id, status: "online", last_heartbeat_at: at(14, 12), attrs: { station_count: 2 }, ...stamp(2) },
  { id: id(152), name: "P3 field scenario host", kind: "sim_host", space_id: "dodo", description: "Offline replay host for the fictional field-service storyline.", host: null, agent_id: null, status: "offline", last_heartbeat_at: at(12), attrs: { scenario: "field-demo", simulated: true }, ...stamp(2) },
];

const spaceProfiles: SpaceProfile[] = [
  { id: id(180), space_id: "procurement", owner_person_id: DEMO_IDS.people.mira, summary: "Pilot components, supplier lots and purchase orders for the P3 build.", where_it_stands: "Two lens lots are on the books; one is held for a field-quality review.", links: [{ label: "Incoming inspection standard", url: "https://example.test/p3/incoming", note: "Demo reference only" }], ...stamp(4) },
  { id: id(181), space_id: "manufacturing", owner_person_id: DEMO_IDS.people.mira, summary: "Build and test P3 thermal battery units in Austin.", where_it_stands: "Two units passed build; the third is in final inspection.", links: [], ...stamp(7) },
  { id: id(182), space_id: "deployment", owner_person_id: DEMO_IDS.people.ines, summary: "Move finished units to pilot sites, install them and commission their EMS links.", where_it_stands: "Marfa is live. Alpine is on its commissioning checklist; another crate is in transit.", links: [], ...stamp(12) },
  { id: id(183), space_id: "operations", owner_person_id: DEMO_IDS.people.ines, summary: "Keep the pilot sites healthy and investigate the first field findings.", where_it_stands: "One acknowledged thermal alarm is being reviewed with Quality.", links: [], ...stamp(13) },
  { id: id(184), space_id: "rnd", owner_person_id: DEMO_IDS.people.noah, summary: "Prototype improvements and tooling for the next P3 pilot iteration.", where_it_stands: "Clamp-ring inspection notes are feeding the next drawing review.", links: [], ...stamp(11) },
  { id: id(185), space_id: "dodo", owner_person_id: null, summary: "Fictional robotics and simulation data used by this offline review workspace.", where_it_stands: "The inspection run is represented as static sample data; no simulator is connected.", links: [], ...stamp(11) },
];
const spaceGoals: SpaceGoal[] = [
  { id: id(186), space_id: "procurement", title: "Complete incoming review for replacement lens lot", status: "open", owner_person_id: DEMO_IDS.people.noah, due_on: "2026-12-10", position: 0, ...stamp(12) },
  { id: id(187), space_id: "manufacturing", title: "Finish final inspection on P3-000003", status: "open", owner_person_id: DEMO_IDS.people.mira, due_on: "2026-12-06", position: 0, ...stamp(12) },
  { id: id(188), space_id: "deployment", title: "Close the Alpine P3-01 commissioning checklist", status: "open", owner_person_id: DEMO_IDS.people.ines, due_on: "2026-12-08", position: 0, ...stamp(12) },
  { id: id(189), space_id: "operations", title: "Complete field inspection and supplier feedback", status: "open", owner_person_id: DEMO_IDS.people.noah, due_on: "2026-12-09", position: 0, ...stamp(13) },
  { id: id(190), space_id: "rnd", title: "Review lens clamp-ring drawing update", status: "open", owner_person_id: DEMO_IDS.people.noah, due_on: "2026-12-12", position: 0, ...stamp(13) },
  { id: id(191), space_id: "dodo", title: "Review static DEXI inspection sample", status: "done", owner_person_id: DEMO_IDS.people.ines, due_on: "2026-11-30", position: 0, ...stamp(13) },
];
const milestones: Milestone[] = [
  { id: id(192), space_id: "procurement", date: "2026-12-06", title: "Replacement lens delivery window", status: "planned", url: null, ...stamp(12) },
  { id: id(193), space_id: "manufacturing", date: "2026-12-05", title: "P3-000003 end-of-line test", status: "planned", url: null, ...stamp(12) },
  { id: id(194), space_id: "deployment", date: "2026-12-08", title: "Alpine EMS soak test complete", status: "planned", url: null, ...stamp(12) },
  { id: id(195), space_id: "operations", date: "2026-12-09", title: "Lens supplier review", status: "planned", url: null, ...stamp(13) },
  { id: id(196), space_id: "rnd", date: "2026-12-12", title: "Clamp-ring drawing review", status: "planned", url: null, ...stamp(13) },
  { id: id(197), space_id: "dodo", date: "2026-12-01", title: "Static inspection replay captured", status: "done", url: null, ...stamp(13) },
];

const demoMirror: OsMirror = {
  seq: 1,
  entities: {
    people, agents, parts, part_revisions: partRevisions, bom_lines: bomLines, locations, stations,
    tools, qualifications, sites, functional_locations: functionalLocations, stock_levels: stockLevels,
    lots, work_orders: workOrders, commissionings, installed_assets: installedAssets, faults, ncrs,
    ems_links: emsLinks, documents: [
      { id: id(198), title: "P3 lens clamp inspection", kind: "quality_record", created_at: at(13) },
      { id: id(199), title: "Marfa pilot site handover", kind: "site_record", created_at: at(11) },
    ] as { id: string; title: string; kind: string; created_at: string }[],
    tuesday_links: [], vendors, purchase_orders: purchaseOrders, purchase_order_lines: purchaseOrderLines,
    space_goals: spaceGoals, space_profiles: spaceProfiles, milestones, machines,
  },
};

const history: Record<string, HistoryItem[]> = {
  [units.marfa]: [
    { at: at(4), kind: "serial.created", title: "P3-000001 serial opened", ref: { kind: "serial", id: units.marfa, code: "P3-000001", title: "P3 thermal battery unit" }, actor: { kind: "person", id: DEMO_IDS.people.mira, name: "Mira Solis", on_behalf_of: null }, provenance: { source: "demo-seed", scenario: "field-demo" } },
    { at: at(7), kind: "work_order.complete", title: "Assembly and end-of-line test passed", ref: { kind: "work_order", id: workOrders[0].id, code: "WO-26042", title: "P3-000001 build" }, actor: { kind: "person", id: DEMO_IDS.people.noah, name: "Noah Park", on_behalf_of: null }, provenance: { source: "demo-seed", scenario: "field-demo" } },
    { at: at(10), kind: "installed_asset.created", title: "Installed at SITE-MARFA · P3-01", ref: { kind: "site", id: siteIds.marfa, code: "SITE-MARFA", title: "Marfa pilot site" }, actor: { kind: "person", id: DEMO_IDS.people.ines, name: "Ines Valdez", on_behalf_of: null }, provenance: { source: "demo-seed", scenario: "field-demo" } },
    { at: at(13, 19), kind: "fault.created", title: "Hive 3 lens delta-T above fleet baseline", ref: { kind: "fault", id: DEMO_IDS.fault, code: "HIVE-DT-HIGH", title: "Field alarm" }, actor: { kind: "agent", id: agents[2].id, name: "ems-bridge", on_behalf_of: "Demo Reviewer" }, provenance: { source: "demo-seed", scenario: "field-demo" } },
  ],
};

const stepExecutions = [
  { id: id(300), work_order_id: workOrders[0].id, serial_id: units.marfa, step_code: "TORQUE-LENS", station: "ST-HIVE-1", performed_by: "Mira Solis", verified_by: "Noah Park", result: "pass", notes: "Clamp ring · 12.38 N·m", started_at: at(5, 9), occurred_at: at(5, 9) },
  { id: id(301), work_order_id: workOrders[0].id, serial_id: units.marfa, step_code: "EOL-TEST", station: "ST-EOL-1", performed_by: "Noah Park", verified_by: "Noah Park", result: "pass", notes: "Thermal loop and charge response nominal", started_at: at(7, 10), occurred_at: at(7, 11) },
  { id: id(302), work_order_id: workOrders[1].id, serial_id: units.alpine, step_code: "EOL-TEST", station: "ST-EOL-1", performed_by: "Mira Solis", verified_by: "Noah Park", result: "pass", notes: "Passed pilot acceptance sequence", started_at: at(9, 10), occurred_at: at(9, 11) },
];

const emsSources = {
  fleet: { fetched_at: "2026-12-03T07:35:00.000Z", stale: false, error: null },
  fleet_generated_at: "2026-12-03T07:34:45.000Z",
  sla: { fetched_at: "2026-12-03T07:35:00.000Z", stale: false, error: null },
  power: { fetched_at: "2026-12-03T07:35:00.000Z", stale: false, error: null },
  alarms: { fetched_at: "2026-12-03T07:35:00.000Z", stale: false, error: null },
};
const emsSites = [
  {
    site_id: "site-0042", name: "Marfa pilot site", location: "Marfa, Presidio County, TX", latitude: 30.3094, longitude: -104.0206,
    timezone: "America/Chicago", status: "online", directory_status: "online", heartbeat_stale: false, health: "amber",
    reasons: ["HIVE-DT-HIGH is under field review"], heartbeat_age_s: 14, controller_version: "1.14.2",
    systems: { total: 1, offline: 0, faulted: 1, degraded: 0 }, worst_severity: "WARNING",
    faults: [{ kind: "nebula_v1", code: "HIVE-DT-HIGH", severity: "WARNING", systems: 1, of: 1, system_ids: ["p3-01"], raised_at: "2026-12-03T06:22:00.000Z", raised_source: "site" }], faults_truncated: false,
    sla: { status: "at_risk", headline: "Availability", actual: 99.2, target: 99.5, unit: "pct", objectives_met: 2, objectives_total: 3, open_incidents: 1, measured_pct: 98.7, site_minutes: "live" },
    power: { hour: "2026-12-03T07:00:00.000Z", minutes: 60, delivered_kw: 312, available_kw: 420, load_kw: 280, setpoint_kw: 320, soc_thermal_pct: 62.3, soc_electrical_pct: 88.9 },
    power_source: { rated_kw: 420, contracted_kw: 400, source: "site" },
  },
  {
    site_id: "site-0057", name: "Alpine pilot site", location: "Alpine, Brewster County, TX", latitude: 30.3743, longitude: -103.6611,
    timezone: "America/Chicago", status: "registered", directory_status: "online", heartbeat_stale: false, health: "unknown",
    reasons: ["Commissioning is in progress"], heartbeat_age_s: null, controller_version: null,
    systems: { total: 0, offline: 0, faulted: 0, degraded: 0 }, worst_severity: null, faults: [], faults_truncated: false,
    sla: null, power: null, power_source: { rated_kw: 420, contracted_kw: null, source: "site" },
  },
];
const emsDetails = {
  "site-0042": {
    site: emsSites[0], sla_period: { key: "2026-12", label: "December 2026", from: "2026-12-01", to: "2026-12-31" },
    systems: [{ system_id: "p3-01", name: "P3-01 thermal battery", kind: "nebula_v1", status: "running", online: true, fault_active: true, fault_code: "HIVE-DT-HIGH", severity: "WARNING", message: "Hive 3 lens delta-T above baseline", age_s: 14, fault_raised_at: "2026-12-03T06:22:00.000Z" }],
    systems_freshness: emsSources.fleet,
    recent: Array.from({ length: 8 }, (_, i) => ({ hour: `2026-12-03T${String(i).padStart(2, "0")}:00:00.000Z`, minutes: 60, delivered_kw: 285 + i * 4, available_kw: 420, load_kw: 270 + i * 3, setpoint_kw: 320, soc_thermal_pct: 58 + i * 0.6, soc_electrical_pct: 87 })),
    sources: emsSources,
    alarms: [{ alarm_id: "demo-alarm-0042", site_id: "site-0042", site_name: "Marfa pilot site", system_id: "p3-01", system_kind: "nebula_v1", code: "HIVE-DT-HIGH", severity: "WARNING", raised_at: "2026-12-03T06:22:00.000Z", raised_after: null, cleared_at: null, cleared_after: null, active: true, duration_s: null, source: "site", clear_source: null, event_id: "demo-event-0042", clear_event_id: null }],
    alarms_freshness: emsSources.alarms,
  },
  "site-0057": { site: emsSites[1], sla_period: null, systems: [], systems_freshness: emsSources.fleet, recent: [], sources: emsSources, alarms: [], alarms_freshness: emsSources.alarms },
};
const demoEmsFleet = { counts: { green: 0, amber: 1, red: 0, unknown: 1 }, stale_after_s: 90, sla_period: { key: "2026-12", label: "December 2026", from: "2026-12-01", to: "2026-12-31" }, sites: emsSites, sources: emsSources };
const demoAuditRows = [
  { seq: 4, agent_id: agents[2].id, entity_type: "fault", action: "fault.created", occurred_at: "2026-12-03T06:22:00.000Z", payload: { id: DEMO_IDS.fault, code: "HIVE-DT-HIGH", site: "SITE-MARFA" } },
  { seq: 3, agent_id: null, entity_type: "commissioning", action: "commissioning.item.completed", occurred_at: "2026-12-03T06:05:00.000Z", payload: { id: id(148), site: "SITE-ALPINE" } },
  { seq: 2, agent_id: null, entity_type: "stock_move", action: "stock_move.received", occurred_at: "2026-12-03T05:48:00.000Z", payload: { id: id(87), lot: "LOT-2026-0922" } },
  { seq: 1, agent_id: null, entity_type: "work_order", action: "work_order.complete", occurred_at: "2026-12-03T05:15:00.000Z", payload: { id: workOrders[1].id, serial: "P3-000002" } },
];

export const demoCanvasOps = [
  { op: "add", shape: { type: "text", id: "demo-p3-title", x: -155, y: -310, w: 310, h: 48, fontSize: 28, text: "# P3 Pilot review" } },
  { op: "add", shape: { type: "frame", id: "demo-p3-frame", x: -165, y: -240, w: 330, h: 450, title: "Field review" } },
  { op: "add", shape: { type: "sticky", id: "demo-p3-checklist", x: -145, y: -200, w: 290, h: 160, color: "yellow", text: "### Commissioning\nVerify the thermal loop, inspect the lens array, and record the site handoff." } },
  { op: "add", shape: { type: "sticky", id: "demo-p3-site-notes", x: -145, y: 0, w: 290, h: 160, color: "blue", text: "### Marfa pilot\nP3-000001 is operating. Review the Hive 3 temperature alert before the next field run." } },
] as const;

export const demoSeed = {
  mirror: demoMirror,
  serials: demoSerials,
  stockMoves,
  shipments: demoShipments,
  history,
  stepExecutions,
  emsFleet: demoEmsFleet,
  emsDetails,
  auditRows: demoAuditRows,
};

export type DemoSeed = typeof demoSeed;
