// Test history for the demo hero (P3-QRSIM-0001): a soak test's 35 commissioning cycles (34
// retired) ahead of its build story, with a doubled status row, and a server that pages it.

import type { HistoryActor, HistoryItem, QueryParams } from "../../omega/data";

export const HERO = "01a13f12-e2d0-7596-b3b2-f68047dddffd";
const SIM: HistoryActor = { kind: "sim", id: "ag-sim", name: "p3-qr-sim", on_behalf_of: null };
const ADA: HistoryActor = { kind: "person", id: "p-ada", name: "Ada Lovelace", on_behalf_of: null };
const QR = "10.0.0.5";

class Builder {
  rows: HistoryItem[] = [];
  t = Date.parse("2026-10-15T12:31:00Z");
  add(kind: string, title: string, ref: [string, string, string], actor = SIM, stepMs = 30_000) {
    const [refKind, id, code] = ref;
    const at = new Date(this.t).toISOString();
    const key_id = `k${String(this.rows.length).padStart(4, "0")}`;
    const provenance = { source: null, scenario: actor === SIM ? "p3-qr-sim" : null };
    this.rows.push({ at, key_id, kind, title, ref: { kind: refKind, id, code, title: code }, person_id: null, agent_id: actor.id, actor, provenance });
    this.t -= stepMs;
  }
  cycle(i: number, live: boolean) {
    const [c, p] = [`c${i}`, `p${i}`];
    if (!live) this.add("qr_retired", "QR retired", ["provisioning", p, QR]);
    this.add("commissioning_completed", "Commissioning completed", ["commissioning", c, "CX"]);
    this.add("ems_online", "EMS marks unit online", ["commissioning", c, "EMS-ONLINE"]);
    for (const code of ["GPS-FIX", "EMS-ENROLL", "QR-SCAN"]) this.add("commission_item", `${code} pass`, ["commissioning", c, code]);
    this.add("commissioning_created", "Commissioning opened", ["commissioning", c, "CX"]);
    this.add("ems_link_updated", "EMS link updated", ["ems_link", "l1", "lh-alpha-neb-001"]);
    this.add("ems_enroll", "Enrolled in EMS", ["provisioning", p, QR]);
    this.add("qr_scan", "QR scanned", ["provisioning", p, QR]);
    this.add("qr_planned", "QR planned", ["provisioning", p, QR]);
  }
  story() {
    this.t = Date.parse("2026-10-14T12:00:00Z");
    const self: [string, string, string] = ["serial", HERO, "P3-QRSIM-0001"];
    this.add("status", "Status -> installed", self, ADA, 0);
    this.add("status", "Status -> installed", self, ADA);
    this.add("site_install", "installed at SITE-ALPINE/P3-01", ["installed_asset", "a1", "a1"], ADA, 86_400_000);
    this.add("status", "Status -> shipped", self, ADA);
    this.add("shipped", "Shipped to SITE-ALPINE", ["stock_move", "m1", "m1"], ADA, 86_400_000);
    this.add("status", "Status -> tested", self, ADA);
    this.add("measurement", "Insulation 1.2 GOhm", ["measurement", "ms1", "INS"], ADA);
    this.add("step", "Torque check pass", ["step_execution", "se2", "TQ"], ADA);
    this.add("step", "Wiring check pass", ["step_execution", "se1", "WR"], ADA, 86_400_000);
    this.add("consume", "consume LOT-2026-0918", ["genealogy_event", "ge2", "consume"], ADA);
    this.add("consume", "consume LOT-2026-0917", ["genealogy_event", "ge1", "consume"], ADA);
  }
}

/** Newest first: 10 live-cycle rows, 34 × 11 earlier-cycle rows, then 11 build-story rows. */
export function heroHistory(cycles = 35): HistoryItem[] {
  const b = new Builder();
  for (let i = cycles; i >= 1; i--) b.cycle(i, i === cycles);
  b.story();
  return b.rows;
}

/** GET /serials/{id}/history over `rows`: limit + cursor paging, and `kinds` unless an older server. */
export function historyServer(rows: readonly HistoryItem[], honourKinds = true) {
  return (q?: QueryParams) => {
    const kinds = honourKinds && typeof q?.kinds === "string" ? new Set(q.kinds.split(",")) : null;
    const all = kinds ? rows.filter((h) => kinds.has(h.kind)) : rows;
    const start = q?.cursor ? Number(q.cursor) : 0;
    const end = start + Number(q?.limit ?? 50);
    return { items: all.slice(start, end), next_cursor: end < all.length ? String(end) : null };
  };
}
