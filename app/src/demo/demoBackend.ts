// The demo's Omegastar DataBackend. It speaks the app's normal mirror/query contract but has
// no transport to Rust, fetch, a proxy, or the Omega Star service.
import { fakeData, signedInStatus, type FakeData } from "../omega/data/fake";
import { normPath, OsError } from "../omega/data/backend";
import type { DataBackend } from "../omega/data/backend";
import type { OsDelta, OsMirror, QueryParams, Row, Serial, StockMove } from "../omega/data/types";
import { DEMO_IDS, demoSeed, demoSerials, demoShipments } from "./seed";
import { summary as zipSummary, zipAnswers } from "../pages/zip/fixtures";
import type { ShipmentTracking } from "../pages/transit/model";

export interface DemoState {
  mirror: OsMirror;
  serials: Serial[];
  stockMoves: StockMove[];
  shipments: ShipmentTracking[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const entityRows = (state: DemoState, type: string): Record<string, unknown>[] => (state.mirror.entities[type] ?? []) as unknown as Record<string, unknown>[];
export function freshDemoState(): DemoState {
  return { mirror: clone(demoSeed.mirror), serials: clone(demoSerials), stockMoves: clone(demoSeed.stockMoves), shipments: clone(demoShipments) };
}

const REST_TABLES: Record<string, string> = {
  "part-revisions": "part_revisions", "bom-lines": "bom_lines", "stock-levels": "stock_levels",
  "work-orders": "work_orders", "functional-locations": "functional_locations", "installed-assets": "installed_assets",
  "ems-links": "ems_links", "purchase-orders": "purchase_orders", "purchase-order-lines": "purchase_order_lines",
  "space-goals": "space_goals", "space-profiles": "space_profiles", "tool-calibrations": "tool_calibrations",
};
const typeFor = (segment: string) => REST_TABLES[segment] ?? segment.replace(/-/g, "_");
const decode = (value: string) => {
  try { return decodeURIComponent(value); } catch { return value; }
};
const page = <T>(items: T[], q: QueryParams = {}) => {
  const limit = Math.max(1, Math.min(1000, Number(q.limit) || 200));
  const cursor = typeof q.cursor === "string" ? Number(q.cursor) : 0;
  const offset = Number.isFinite(cursor) && cursor > 0 ? cursor : Math.max(0, Number(q.offset) || 0);
  const selected = items.slice(offset, offset + limit);
  return { items: selected, next_cursor: offset + limit < items.length ? String(offset + limit) : null };
};
const contains = (row: unknown, value: string) => JSON.stringify(row).toLowerCase().includes(value.toLowerCase());

function filterRows<T extends object>(items: T[], q: QueryParams): T[] {
  return items.filter((row) => Object.entries(q).every(([key, value]) => {
    if (value == null || value === "" || ["limit", "cursor", "offset", "after_seq", "before_seq"].includes(key)) return true;
    if (key === "q" || key === "search") return contains(row, String(value));
    const actual = (row as Record<string, unknown>)[key];
    if (actual === undefined) return true;
    const alternatives = String(value).split(",").map((x) => x.trim());
    return alternatives.includes(String(actual));
  }));
}

const collectionRows = (state: DemoState, segment: string): Row[] => {
  const type = typeFor(segment);
  if (type === "serials") return state.serials;
  if (type === "stock_moves") return state.stockMoves;
  if (type === "shipments") return state.shipments.map((x) => x.shipment as unknown as Row);
  if (type === "step_executions") return demoSeed.stepExecutions as unknown as Row[];
  return (state.mirror.entities[type] ?? []) as Row[];
};

function rowCode(row: Record<string, unknown>): string {
  for (const key of ["serial_no", "part_number", "lot_code", "code", "wo_number", "ncr_number", "email", "po_number"]) {
    if (typeof row[key] === "string" && row[key]) return row[key] as string;
  }
  return "";
}
function rowTitle(row: Record<string, unknown>): string {
  for (const key of ["name", "title", "description", "serial_no", "part_number", "lot_code", "code"]) {
    if (typeof row[key] === "string" && row[key]) return row[key] as string;
  }
  return "";
}
const ENTITY_KIND: Record<string, string> = {
  parts: "part", part_revisions: "part_revision", lots: "lot", serials: "serial", sites: "site",
  installed_assets: "installed_asset", ncrs: "ncr", faults: "fault", work_orders: "work_order",
  commissionings: "commissioning", locations: "location", people: "person", purchase_orders: "purchase_order",
};

function searchRows(state: DemoState): { type: string; row: Row }[] {
  const tableNames = ["parts", "part_revisions", "lots", "serials", "sites", "installed_assets", "ncrs", "faults", "work_orders", "commissionings", "locations", "people", "purchase_orders"];
  return tableNames.flatMap((type) => collectionRows(state, type).map((row) => ({ type, row })));
}

function journeyFor(serial: Serial, state: DemoState): Record<string, unknown> {
  const parts = entityRows(state, "parts");
  const installedAssets = entityRows(state, "installed_assets");
  const sites = entityRows(state, "sites");
  const locations = entityRows(state, "functional_locations");
  const part = parts.find((x) => x.id === serial.part_id);
  const onSite = installedAssets.find((x) => x.serial_id === serial.id);
  const site = onSite ? sites.find((x) => x.id === onSite.site_id) : undefined;
  const loc = onSite ? locations.find((x) => x.id === onSite.functional_location_id) : undefined;
  const shipped = state.shipments.find((x) => x.units.some((u) => u.serial_id === serial.id));
  const history = demoSeed.history[serial.id] ?? [];
  const isP3 = serial.part_id === DEMO_IDS.parts.unit;
  const roots = state.serials.filter((s) => s.attrs.parent_serial_id === serial.id);
  const steps = demoSeed.stepExecutions.filter((x) => x.serial_id === serial.id);
  return {
    serial_id: serial.id, serial_no: serial.serial_no, part_number: String(part?.part_number ?? ""), part_name: String(part?.name ?? ""),
    status: serial.status, journey_status: serial.status, status_since: serial.updated_at, classification: null,
    simulated: false, scenario: "field-demo", sim_clock: false,
    in_transit: shipped ? { since: shipped.shipment.departed_at, vehicle: shipped.vehicle_name, reference: shipped.shipment.reference, source: "demo-seed", tracking: shipped } : null,
    stages: [
      { key: "procure", label: "Procure", section: "manufacturing", state: "done", at: "2026-10-03T12:00:00.000Z", detail: "Lens lot received and inspected", evidenced: true },
      { key: "build", label: "Build", section: "manufacturing", state: serial.status === "in_build" ? "current" : "done", at: serial.created_at, detail: "Austin P3 assembly line", evidenced: true },
      { key: "ship", label: "Ship", section: "deployment", state: shipped ? "current" : "done", at: shipped?.shipment.departed_at ?? onSite?.valid_from ?? null, detail: shipped ? "Westline Freight · TRK-042" : "Delivered to site", evidenced: true },
      { key: "deploy", label: "Install", section: "deployment", state: onSite ? "done" : shipped ? "pending" : "pending", at: onSite?.valid_from ?? null, detail: site?.name ?? "Not installed", evidenced: !!onSite },
      { key: "commission", label: "Commission", section: "deployment", state: serial.status === "operating" ? "done" : onSite ? "current" : "pending", at: serial.status === "operating" ? "2026-10-11T12:00:00.000Z" : null, detail: serial.status === "operating" ? "EMS link active" : "Checklist in progress", evidenced: serial.status === "operating" },
      { key: "operate", label: "Operate", section: "deployment", state: serial.status === "operating" ? "current" : "pending", at: serial.status === "operating" ? serial.updated_at : null, detail: serial.status === "operating" ? "Marfa pilot" : "Awaiting commissioning", evidenced: serial.status === "operating" },
    ],
    units: [{ depth: 0, serial_id: serial.id, serial_no: serial.serial_no, part_number: String(part?.part_number ?? ""), part_name: String(part?.name ?? ""), status: serial.status, role: "p3", parent_serial_no: null, position: null, installed_at: onSite?.valid_from ?? null },
      ...roots.map((s) => { const p = parts.find((x) => x.id === s.part_id); return { depth: 1, serial_id: s.id, serial_no: s.serial_no, part_number: String(p?.part_number ?? ""), part_name: String(p?.name ?? ""), status: s.status, role: "subassembly", parent_serial_no: serial.serial_no, position: null, installed_at: null }; })],
    steps: steps.map((s) => ({ serial_no: serial.serial_no, step_code: s.step_code, station: s.station, performed_by: s.performed_by, actor: s.performed_by, occurred_at: s.occurred_at, started_at: s.started_at, result: s.result, crew: [] })),
    materials: [{ lot_id: DEMO_IDS.lot, lot_code: "LOT-2026-0917", part_number: "HIVE-LENS", part_name: "Hive Fresnel lens, PMMA", supplier: "Lumen Optics", received_at: "2026-10-03T12:00:00.000Z", scans: 4, last_scan_location: "WH-AUS-A3", consumed_into: "P3 hive assembly", consumed_at: "2026-10-05T12:00:00.000Z" }],
    status_changes: history.map((h) => ({ serial_no: serial.serial_no, status: h.kind, note: h.title, by: h.actor?.name ?? null, at: h.at, recorded_at: h.at, clock: "event" })),
    moves: state.stockMoves.filter((m) => m.serial_id === serial.id).map((m) => ({ kind: m.kind, from: m.from_location_id, to: m.to_location_id, reference: m.reference, by: null, at: m.occurred_at })),
    bom: isP3 ? [
      { level: 1, parent_serial_no: serial.serial_no, parent_part_number: "P3-UNIT", find_number: "10", part_number: "P3-HIVE", part_name: "P3 hive, solar collector sub-assembly", uom: "ea", qty_expected: 4, qty_filled: 4, state: "filled", fills: roots.filter((s) => s.part_id === DEMO_IDS.parts.hive).map((s) => ({ kind: "serial", id: s.id, code: s.serial_no, qty: 1, at: s.created_at, by: "Mira Solis" })) },
      { level: 1, parent_serial_no: serial.serial_no, parent_part_number: "P3-UNIT", find_number: "20", part_number: "P3-TSM", part_name: "P3 thermal storage module", uom: "ea", qty_expected: 1, qty_filled: 1, state: "filled", fills: [{ kind: "serial", code: "TSM-000001", qty: 1, at: "2026-10-05T12:00:00.000Z", by: "Mira Solis" }] },
    ] : [],
    people: [{ name: "Mira Solis", kind: "person", steps: ["TORQUE-LENS", "EOL-TEST"], stations: ["ST-HIVE-1", "ST-EOL-1"], serials: [serial.serial_no], first_at: serial.created_at, last_at: serial.updated_at, total_s: 8640 }],
    tests: [{ serial_no: serial.serial_no, step_code: "EOL-TEST", name: "End-of-line acceptance", value: 1, unit: "pass", lower_limit: null, upper_limit: null, pass: true, source: "demo-seed", at: "2026-10-07T11:00:00.000Z" }],
    deployment: onSite ? { site: { id: site?.id, code: site?.code, name: site?.name, address: site?.address, lat: site?.lat, lon: site?.lon, status: site?.status }, slot_path: [{ id: loc?.id, code: loc?.code, name: loc?.name, kind: loc?.kind }], installs: [{ id: onSite.id, site_code: site?.code, slot_code: loc?.code, slot_name: loc?.name, from: onSite.valid_from, until: onSite.valid_to, by: "Ines Valdez", note: onSite.note }], logistics: [], cables: [], provisionings: [], commissionings: entityRows(state, "commissionings").filter((c) => c.serial_id === serial.id), scans: [], ems_links: entityRows(state, "ems_links").filter((e) => e.serial_id === serial.id), qr: null, position: site?.lat && site?.lon ? [site.lat, site.lon] : null } : null,
    timeline: history.map((h) => ({ at: h.at, end_at: null, duration_s: null, kind: h.kind, section: "manufacturing", serial_no: serial.serial_no, title: h.title, detail: h.ref.title, by: h.actor?.name ?? null, clock: "event" })),
  };
}

export function queryDemoSeed(path: string, q: QueryParams = {}, state: DemoState = freshDemoState()): unknown {
  const normalized = normPath(path).split("?")[0];
  const parts = normalized.split("/").filter(Boolean).map(decode);
  const segment = parts[0] ?? "";
  if (segment === "zip" && parts[1] === "me") {
    // My Zip in the demo: the page's sample requests, approvals and purchase order, for the demo person.
    const answers = zipAnswers();
    answers["/zip/me"] = zipSummary({ zip_user: { email: "demo@exowatt.com", name: "Demo Reviewer" }, zip_web_url: null });
    return answers[normalized] ?? page([], q);
  }
  if (segment === "search" || segment === "resolve") {
    const term = String(q.q ?? "").trim();
    const hits = searchRows(state).flatMap(({ type, row }) => {
      const r = row as unknown as Record<string, unknown>;
      const code = rowCode(r);
      const title = rowTitle(r);
      if (!term || !contains({ code, title, ...r }, term)) return [];
      return [{ kind: ENTITY_KIND[type] ?? type, id: row.id, code, title, status: String(r.status ?? "") }];
    });
    const exact = hits.find((x) => x.code.toLowerCase() === term.toLowerCase() || x.id.toLowerCase() === term.toLowerCase());
    return segment === "resolve" ? (exact ? { outcome: "exact", entity: exact } : hits.length ? { outcome: "ambiguous", candidates: hits.slice(0, 8) } : { outcome: "none" }) : { items: hits.slice(0, Number(q.limit) || 20), next_cursor: null };
  }
  if (segment === "serials") {
    if (parts.length === 1) return page(filterRows(state.serials, q), q);
    const serial = state.serials.find((x) => x.id === parts[1] || x.serial_no === parts[1]);
    if (parts[2] === "journey") return serial ? journeyFor(serial, state) : { not_available: true, message: "Not available in the demo" };
    if (parts[2] === "history") return page(demoSeed.history[serial?.id ?? parts[1]] ?? [], q);
    if (parts[2] === "measurements" || parts[2] === "genealogy-events" || parts[2] === "genealogy") return page([], q);
    return serial ?? { not_available: true, message: "Not available in the demo" };
  }
  if (segment === "journeys") {
    const roots = state.serials.filter((s) => s.part_id === DEMO_IDS.parts.unit);
    const items = roots.map((s) => {
      const installed = entityRows(state, "installed_assets").find((x) => x.serial_id === s.id);
      const site = installed ? entityRows(state, "sites").find((x) => x.id === installed.site_id) : undefined;
      const slot = installed ? entityRows(state, "functional_locations").find((x) => x.id === installed.functional_location_id) : undefined;
      const part = entityRows(state, "parts").find((x) => x.id === s.part_id);
      return { serial_id: s.id, serial_no: s.serial_no, part_number: part?.part_number ?? "P3-UNIT", part_name: part?.name ?? "P3 thermal battery unit", status: s.status, journey_status: s.status, simulated: false, scenario: "field-demo", site_id: site?.id ?? null, site_code: site?.code ?? null, site_name: site?.name ?? null, slot_code: slot?.code ?? null, place: site?.name ?? null, last_at: s.updated_at };
    });
    const counts = Object.entries(roots.reduce<Record<string, number>>((out, row) => (out[row.status] = (out[row.status] ?? 0) + 1, out), {})).map(([status, count]) => ({ status, count }));
    return { ...page(filterRows(items, q), q), counts, total: items.length };
  }
  if (segment === "tracking" && parts[1] === "shipments") {
    const found = state.shipments.filter((t) => {
      const status = q.status == null ? "" : String(q.status);
      const ref = q.reference == null ? "" : String(q.reference).toLowerCase();
      return (!status || status.split(",").includes(t.shipment.status) || status === "live") && (!ref || t.shipment.reference.toLowerCase().includes(ref));
    });
    return page(found, q);
  }
  if (segment === "shipments" && parts[2] === "tracking") {
    return state.shipments.find((x) => x.shipment.id === parts[1]) ?? { not_available: true, message: "Not available in the demo" };
  }
  if (segment === "ems" && parts[1] === "sites") {
    if (parts.length === 2) return demoSeed.emsFleet;
    const details = demoSeed.emsDetails as Record<string, unknown>;
    return details[parts[2]] ?? { not_available: true, message: "Not available in the demo" };
  }
  if (segment === "ems") return { not_available: true, message: "Not available in the demo" };
  if (!segment) return { items: [], next_cursor: null };
  const rows = collectionRows(state, segment);
  if (parts.length === 1) return page(filterRows(rows as object[], q), q);
  const one = rows.find((r) => r.id === parts[1]);
  if (parts.length === 2) return one ?? { not_available: true, message: "Not available in the demo" };
  if (segment === "lots" && parts[2] === "serials") return page(state.serials.filter((s) => s.lot_id === parts[1]), q);
  if (segment === "parts" && parts[2] === "revisions") return page(entityRows(state, "part_revisions").filter((r) => r.part_id === parts[1]), q);
  if (segment === "parts" && parts[2] === "bom") return page(entityRows(state, "bom_lines").filter((r) => r.parent_revision_id === parts[1]), q);
  if (segment === "stock-moves") return page(state.stockMoves, q);
  if (segment === "step-executions") return page(filterRows(demoSeed.stepExecutions, q), q);
  if (segment === "tool-calibrations") return page([], q);
  if (segment === "changewatch") return demoChangewatch(state, q);
  return page([], q);
}

/** Activity (GET /changewatch) in the demo: the seed's own records as past changes, newest last; nothing new arrives. */
export function demoChangewatch(state: DemoState, q: QueryParams = {}): { items: Record<string, unknown>[]; head: number; more: boolean; cursor: number } {
  const ev = (kind: string, row: Record<string, unknown>, label: string, summary: string, link: string | null) => ({
    id: `demo-cw-${kind}-${String(row.id)}`, at: String(row.updated_at ?? row.created_at ?? ""), op: "edit", action: `${kind}.updated`,
    entity_type: kind, entity_id: String(row.id), label, summary,
    actor: { kind: "person", name: "Demo Reviewer", on_behalf_of: null, person_id: DEMO_IDS.reviewer, agent_id: null },
    scenario: null, link: link ? { type: link, id: String(row.id) } : null, changes: [],
  });
  const rows = [
    ...state.serials.map((r) => ev("serial", r as unknown as Record<string, unknown>, r.serial_no, `${r.serial_no} is ${r.status.replace(/_/g, " ")}`, "serial")),
    ...entityRows(state, "lots").map((r) => ev("lot", r, String(r.lot_code), `${String(r.lot_code)} is ${String(r.status)}`, "lot")),
    ...entityRows(state, "faults").map((r) => ev("fault", r, String(r.code), String(r.title), null)),
  ].sort((a, b) => a.at.localeCompare(b.at)).map((e, i) => ({ ...e, seq: i + 1 }));
  const head = rows.length;
  const after = Number(q.after);
  const limit = Math.max(1, Number(q.limit) || 50);
  const items = Number.isFinite(after) ? rows.filter((e) => e.seq > after).slice(0, limit) : rows.slice(-limit).reverse();
  return { items, head, more: false, cursor: head };
}

/** A fresh, always-online local backend. `via: demo` is intentionally not a real auth method. */
export function createDemoBackend(): DataBackend & { calls: FakeData["calls"]; current: FakeData["current"] } {
  const state = freshDemoState();
  const counts = Object.fromEntries(Object.entries(state.mirror.entities).map(([key, rows]) => [key, rows?.length ?? 0]));
  const f = fakeData({
    status: signedInStatus({
      serverUrl: "demo://local-only", account: { email: "demo@exowatt.com", name: "Demo Reviewer", personId: DEMO_IDS.reviewer },
      via: "demo", online: true, syncing: false, seq: state.mirror.seq, lastSyncAt: null, counts,
    }),
    mirror: state.mirror,
  });
  let writeSeq = state.mirror.seq;
  let writeId = 1000;
  f.onQuery = (path, query) => queryDemoSeed(path, query, state);
  f.onWrite = async (method, path, body) => {
    const parts = normPath(path).split("?")[0].split("/").filter(Boolean).map(decode);
    const type = typeFor(parts[0] ?? "");
    const idFromPath = parts.length > 1 && !["status", "release", "start", "complete", "disposition"].includes(parts[1]) ? parts[1] : null;
    const bodyValue = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const existingRows = (type === "serials" ? state.serials : type === "stock_moves" ? state.stockMoves : state.mirror.entities[type] ?? []) as (Row & Record<string, unknown>)[];
    const existing = idFromPath ? existingRows.find((r) => r.id === idFromPath) : undefined;
    if (method === "DELETE") {
      if (!existing || !idFromPath) return { ok: true };
      const kept = existingRows.filter((r) => r.id !== idFromPath);
      if (type === "serials") state.serials = kept as unknown as Serial[];
      else if (type === "stock_moves") state.stockMoves = kept as unknown as StockMove[];
      else state.mirror.entities[type] = kept;
      if (type === "serials" || type === "stock_moves") f.emitDelta({ seq: ++writeSeq, touched: { [type]: [idFromPath] } });
      else { state.mirror.seq = ++writeSeq; f.mirrorValue = state.mirror; f.emitDelta({ seq: writeSeq, removed: { [type]: [idFromPath] } }); }
      return { ok: true };
    }
    const idValue = typeof bodyValue.id === "string" ? bodyValue.id : idFromPath ?? `demo-local-${writeId++}`;
    const updated = { ...(existing ?? {}), ...bodyValue, id: idValue } as Row & Record<string, unknown>;
    const nextRows = existing ? existingRows.map((r) => r.id === idValue ? updated : r) : [...existingRows, updated];
    if (type === "serials") state.serials = nextRows as unknown as Serial[];
    else if (type === "stock_moves") state.stockMoves = nextRows as unknown as StockMove[];
    else if (Object.hasOwn(state.mirror.entities, type)) state.mirror.entities[type] = nextRows;
    else return { ...updated, ok: true, demo: true };
    if (type === "serials" || type === "stock_moves") {
      f.emitDelta({ seq: ++writeSeq, touched: { [type]: [idValue] } });
    } else {
      state.mirror.seq = ++writeSeq;
      f.mirrorValue = state.mirror;
      const delta: OsDelta = { seq: writeSeq, upserts: { [type]: [updated] } };
      f.emitDelta(delta);
    }
    return updated;
  };
  f.signIn = async () => f.setStatus({ ...f.current, signedIn: true, account: { email: "demo@exowatt.com", name: "Demo Reviewer", personId: DEMO_IDS.reviewer }, via: "demo", online: true, error: null });
  f.signInWithKey = async () => { throw new OsError("Demo workspace does not accept account keys.", 403, "demo_unavailable"); };
  f.signOut = async () => f.setStatus({ serverUrl: "demo://local-only", signedIn: false, account: null, via: "demo", online: true, syncing: false, error: null });
  f.syncNow = async () => {};
  f.clearCache = async () => {};
  return f;
}
