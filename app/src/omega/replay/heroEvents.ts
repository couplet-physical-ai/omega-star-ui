// Test data: the demo hero P3-QRSIM-0001's real event sequence (Oct 14-15 2026, UTC), newest first
// as the history endpoint answers, plus the mirror rows that go with it.

import type { Commissioning, EmsLink, HistoryItem, InstalledAsset, Lot } from "../data/types";

export const HERO = "01a13f12-e2d0-7596-b3b2-f68047dddffd";
export const SITE = "site-austin";
export const CX = "cx-live";
export const LINK = "link-1";
export const LOTS = ["lot-a2", "lot-b7", "lot-c9"];

const ref = (kind: string, id: string, code: string) => ({ kind, id, code, title: code });
let n = 0;
const row = (at: string, kind: string, title: string, r = ref("serial", HERO, "P3-QRSIM-0001")): HistoryItem => ({
  at, key_id: `k${String(++n).padStart(3, "0")}`, kind, title, ref: r, person_id: null, agent_id: null,
  actor: { kind: "sim", id: "ag-sim", name: "p3-qr-sim", on_behalf_of: null }, provenance: { source: null, scenario: "omega-demo" },
});

/** Oldest first while building; exported newest first. */
const story: HistoryItem[] = [
  row("2026-10-14T13:00:00Z", "status", "Status -> in_build"),
  row("2026-10-14T13:10:00Z", "consume", "consume QRS1-E280-6894-00A2", ref("genealogy_event", "ge1", "consume")),
  row("2026-10-14T13:15:00Z", "consume", "consume QRS1-E280-6894-00B7", ref("genealogy_event", "ge2", "consume")),
  row("2026-10-14T13:20:00Z", "consume", "consume QRS1-E280-6894-00C9", ref("genealogy_event", "ge3", "consume")),
  row("2026-10-15T06:05:00Z", "status", "Status -> built"),
  row("2026-10-15T06:58:00Z", "step", "EOL-TEST pass", ref("step_execution", "se1", "EOL-TEST")),
  row("2026-10-15T06:58:00Z", "status", "Status -> tested"),
  row("2026-10-15T07:30:00Z", "shipped", "ship from DOCK-1 to SIM-AUSTIN-NUCLEUS BOL-QRS1-0001", ref("stock_move", "m1", "BOL-QRS1-0001")),
  row("2026-10-15T07:30:00Z", "status", "Status -> shipped"),
  row("2026-10-15T10:19:24Z", "site_install", "installed at SIM-AUSTIN-NUCLEUS/P3-QR-01", ref("installed_asset", "ia1", "ia1")),
  row("2026-10-15T10:19:24Z", "status", "Status -> installed"),
  row("2026-10-15T12:39:40Z", "commissioning_created", "Commissioning opened", ref("commissioning", CX, "CX")),
  row("2026-10-15T12:39:50Z", "commission_item", "QR-SCAN pass", ref("commissioning", CX, "QR-SCAN")),
  row("2026-10-15T12:40:00Z", "commission_item", "GPS-FIX pass", ref("commissioning", CX, "GPS-FIX")),
  row("2026-10-15T12:40:10Z", "ems_linked", "EMS link created", ref("ems_link", LINK, "lh-sim-001")),
  row("2026-10-15T12:40:10Z", "commission_item", "EMS-ENROLL pass", ref("commissioning", CX, "EMS-ENROLL")),
  row("2026-10-15T12:40:26Z", "ems_online", "EMS marks unit online", ref("commissioning", CX, "EMS-ONLINE")),
  row("2026-10-15T12:40:26Z", "commissioning_completed", "Commissioning completed", ref("commissioning", CX, "CX")),
];

export const heroHistory = (): HistoryItem[] => [...story].reverse();

const stamp = (created: string, updated = created) => ({ created_at: created, updated_at: updated });
const item = (code: string, at: string) => ({ code, title: code, status: "pass", at });

export const heroInstall: InstalledAsset = {
  id: "ia1", functional_location_id: "fl1", site_id: SITE, serial_id: HERO, valid_from: "2026-10-15T10:19:24Z", valid_to: null,
  note: "", recorded_at: "2026-10-15T10:19:24Z", person_id: null, agent_id: null,
} as InstalledAsset;

export const heroCommissioning: Commissioning = {
  id: CX, serial_id: HERO, site_id: SITE, functional_location_id: "fl1", ems_link_id: LINK, status: "complete", completed_at: "2026-10-15T12:40:26Z",
  checklist: [item("QR-SCAN", "2026-10-15T12:39:50Z"), item("GPS-FIX", "2026-10-15T12:40:00Z"), item("EMS-ENROLL", "2026-10-15T12:40:10Z"), item("EMS-ONLINE", "2026-10-15T12:40:26Z")],
  ...stamp("2026-10-15T12:39:40Z", "2026-10-15T12:40:26Z"),
} as Commissioning;

export const heroLink: EmsLink = {
  id: LINK, serial_id: HERO, ems_site_id: "sim-austin", ems_system_id: "lh-sim-001", tag_map: {}, active: true, person_id: null, agent_id: null,
  ...stamp("2026-10-15T12:40:10Z"),
} as EmsLink;

const lot = (id: string, code: string, received: string): Lot => ({
  id, lot_code: code, part_id: "kit", part_revision_id: null, supplier: "Acme", supplier_lot: null, qty_received: 1, received_at: received,
  netsuite_po_ref: null, status: "consumed", attrs: {}, ...stamp(received),
} as Lot);

export const heroLots: Lot[] = [
  lot(LOTS[0], "QRS1-E280-6894-00A2", "2026-10-14T09:05:00Z"),
  lot(LOTS[1], "QRS1-E280-6894-00B7", "2026-10-14T09:06:00Z"),
  lot(LOTS[2], "QRS1-E280-6894-00C9", "2026-10-14T09:07:00Z"),
];

/** GET /serials/{hero}/trace: three kit lots consumed straight into the P3. */
export const heroTrace = {
  root: { kind: "serial", id: HERO, code: "P3-QRSIM-0001", title: "" }, as_of: null, truncated: false, next_cursor: null,
  nodes: heroLots.map((l, i) => ({
    depth: 1, edge_id: `e${i}`, parent_serial_id: HERO, child_type: "lot", child_id: l.id, code: l.lot_code, part_number: "QRS1-KIT", position: null, qty: 1,
    valid_from: ["2026-10-14T13:10:00Z", "2026-10-14T13:15:00Z", "2026-10-14T13:20:00Z"][i], valid_to: null,
  })),
};
