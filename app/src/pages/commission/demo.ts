// Demo mode: a simulated Omegastar and site EMS that answer the PLAN.md contract, so the
// Commission and Sites pages work (and can be shown) with no servers. Everything here is sim
// data, tagged scenario p3-qr-sim like the agent-made units on aws-lh-alpha, built from the
// PLAN's example documents. Its state lives in memory (and localStorage, so a reload keeps
// what was commissioned); "Reset demo" puts it back.
//
// Units worth knowing:
//   P3-SIM-0101    the PLAN's example label; goes through cleanly
//   P3-QRSIM-0102  planned, clean
//   P3-QRSIM-0103  already enrolled: a replay answers "unchanged"
//   P3-QRSIM-0104  the site EMS times out on the first enroll; Retry works
//   P3-QRSIM-0105  its OPC UA endpoint is taken by 0103: the site answers 409 every time
//   P3-QRSIM-0106  failed last time (wrong contract); now fixed, enrolls on a new scan
//   P3-QRSIM-0108  enrolls before the PLC answers (connected: false); online on the second check
//   P3-0042        a Marfa unit: the site EMS here is Austin's, so the wrong-site guard stops it
//   any other well-formed code → Omegastar 404 (no provisioning)

import { ConnectError, type Method, type Reply, type Service } from "../../omega/connect";
import { formatP3Qr, parseP3Qr } from "./p3Qr";
import { PROVISIONING_SCHEMA, RESULT_SCHEMA, SIM_SCENARIO } from "./contract";
import type { Transport } from "./flow";

const STORE_KEY = "omega.commission.demo.v1";
const SITE_CONTROLLER_SHA = "9f3c2e1a7b4d";

interface DemoSite {
  id: string;
  code: string;
  name: string;
  ems_site_id: string | null;
  address: string;
  lat: number;
  lon: number;
  status: string;
}

type Behavior = "flaky" | "conflict" | "offline" | null;

interface DemoUnit {
  serialId: string;
  serial: string;
  hw: string;
  made: string;
  provId: string;
  siteId: string;
  flId: string;
  slot: string;
  row: string;
  host: string;
  port: number;
  contract: string;
  moduleId: number;
  kw: number;
  emsSystemId: string | null;
  status: string;
  scenario: string | null;
  behavior: Behavior;
  lastScan: Record<string, unknown> | null;
  lastResult: Record<string, unknown> | null;
  commissioningId: string | null;
  checklist: { code: string; title: string; status: string; at: string | null; note: string | null }[];
  createdAt: string;
  updatedAt: string;
}

interface Enrollment {
  serial: string;
  emsSystemId: string;
  host: string;
  port: number;
  enrolledAt: string;
  updatedAt: string;
  /** Status reads since it enrolled (a slow PLC comes online on the second). */
  reads?: number;
}

interface World {
  v: 1;
  sites: DemoSite[];
  units: DemoUnit[];
  /** The demo site EMS (Austin's): serial → enrollment. */
  enrollments: Record<string, Enrollment>;
  enrollAttempts: Record<string, number>;
  seq: number;
}

const uuid = (kind: string, n: number) => `0192f3a1-7c2e-7${kind}-9e01-${n.toString(16).padStart(12, "0")}`;
const AUSTIN = uuid("a00", 1);
const MARFA = uuid("a00", 2);
const DAY = 86_400_000;

const CHECKLIST: [string, string][] = [
  ["QR-SCAN", "QR label scanned on site"],
  ["GPS-FIX", "Position recorded with the scan"],
  ["EMS-ENROLL", "Unit enrolled in the site EMS"],
  ["EMS-ONLINE", "Site EMS reads the unit"],
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function seed(now = Date.now()): World {
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const sites: DemoSite[] = [
    {
      id: AUSTIN,
      code: "SIM-AUSTIN-NUCLEUS",
      name: "Austin Lighthouse - Nucleus",
      ems_site_id: "site-3ad8f5d8",
      address: "Austin, TX · aws-lh-alpha sandbox",
      lat: 30.2672,
      lon: -97.7431,
      status: "commissioning",
    },
    { id: MARFA, code: "SITE-MARFA", name: "Marfa Pilot", ems_site_id: "site-7c21e0b4", address: "Marfa, TX", lat: 30.3094, lon: -104.0206, status: "planned" },
  ];
  const austin = (n: number, serial: string, extra: Partial<DemoUnit> = {}): DemoUnit => ({
    serialId: uuid("b00", n),
    serial,
    hw: "0.5.1",
    made: "2026-10-15",
    provId: uuid("c00", n),
    siteId: AUSTIN,
    flId: uuid("d00", n),
    slot: `P3-${String(n - 100).padStart(2, "0")}`,
    row: "B00",
    host: `lh-alpha-neb-${n}.b0729a.lh-alpha.sims.example.internal`,
    port: 4840,
    contract: "v5",
    moduleId: n,
    kw: 5.0,
    emsSystemId: `p3-${slug(serial)}`,
    status: "planned",
    scenario: SIM_SCENARIO,
    behavior: null,
    lastScan: null,
    lastResult: null,
    commissioningId: null,
    checklist: [],
    createdAt: iso(3 * DAY),
    updatedAt: iso(3 * DAY),
    ...extra,
  });
  const scanAt = (msAgo: number, acc: number) => ({
    qr: "",
    scan: {
      scanned_at: iso(msAgo),
      operator: "farce@exowatt.com",
      gps: { lat: 30.26731, lon: -97.74296, accuracy_m: acc, captured_at: iso(msAgo), source: "phone" },
      device: { kind: "phone", id: "exoapp-7d1f", app: "exoapp/1.2.0" },
    },
  });
  const passed = (msAgo: number) =>
    CHECKLIST.map(([code, title]) => ({ code, title, status: "pass", at: iso(msAgo), note: null }));
  const units: DemoUnit[] = [
    austin(101, "P3-SIM-0101"),
    austin(102, "P3-QRSIM-0102", { emsSystemId: null }),
    austin(103, "P3-QRSIM-0103", {
      status: "enrolled",
      lastScan: scanAt(5 * 3_600_000, 4.8),
      lastResult: { schema: RESULT_SCHEMA, result: "created", ems_system_id: "p3-p3-qrsim-0103", connected: true },
      commissioningId: uuid("e00", 103),
      checklist: passed(5 * 3_600_000),
      updatedAt: iso(5 * 3_600_000),
    }),
    austin(104, "P3-QRSIM-0104", { behavior: "flaky" }),
    austin(105, "P3-QRSIM-0105", { behavior: "conflict", host: "lh-alpha-neb-103.b0729a.lh-alpha.sims.example.internal" }),
    austin(106, "P3-QRSIM-0106", {
      status: "failed",
      lastScan: scanAt(26 * 3_600_000, 9.2),
      lastResult: { error: { code: "unsupported_contract", message: "PLC contract v4 isn't supported (the site has v5)" } },
      commissioningId: uuid("e00", 106),
      checklist: CHECKLIST.map(([code, title], i) => ({ code, title, status: i < 2 ? "pass" : "pending", at: i < 2 ? iso(26 * 3_600_000) : null, note: null })),
      updatedAt: iso(26 * 3_600_000),
    }),
    austin(107, "P3-QRSIM-0107", { status: "retired", updatedAt: iso(2 * DAY) }),
    austin(108, "P3-QRSIM-0108", { behavior: "offline" }),
    {
      ...austin(142, "P3-0042"),
      siteId: MARFA,
      slot: "P3-01",
      row: "A01",
      host: "10.40.2.11",
      port: 4840,
      moduleId: 1,
      emsSystemId: null,
      scenario: null,
      made: "2026-09-30",
    },
    { ...austin(143, "P3-0043"), siteId: MARFA, slot: "P3-02", row: "A01", host: "10.40.2.12", port: 4840, moduleId: 2, emsSystemId: null, scenario: null, made: "2026-09-30" },
  ];
  for (const u of units) if (u.lastScan) u.lastScan.qr = formatP3Qr(u.hw, u.made, u.serial);
  const enrollments: Record<string, Enrollment> = {
    "P3-QRSIM-0103": {
      serial: "P3-QRSIM-0103",
      emsSystemId: "p3-p3-qrsim-0103",
      host: "lh-alpha-neb-103.b0729a.lh-alpha.sims.example.internal",
      port: 4840,
      enrolledAt: iso(5 * 3_600_000),
      updatedAt: iso(5 * 3_600_000),
    },
  };
  return { v: 1, sites, units, enrollments, enrollAttempts: {}, seq: 1 };
}

let world: World | null = null;
let latencyScale = 1;
const listeners = new Set<() => void>();

function load(): World {
  if (world) return world;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORE_KEY) : null;
    const w = raw ? (JSON.parse(raw) as World) : null;
    world = w && w.v === 1 && Array.isArray(w.units) ? w : seed();
  } catch {
    world = seed();
  }
  return world;
}

function save() {
  try {
    if (world && typeof localStorage !== "undefined") localStorage.setItem(STORE_KEY, JSON.stringify(world));
  } catch {
    /* demo only */
  }
  for (const l of listeners) l();
}

export const demo = {
  /** Back to the seeded units. */
  reset() {
    world = seed();
    save();
  },
  /** 0 in tests; 1 = realistic. */
  setLatency(scale: number) {
    latencyScale = scale;
  },
  /** Called whenever demo data changes (the Sites page reloads). */
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  /** The sample QR codes the page offers. */
  samples(): { qr: string; serial: string; note: string }[] {
    const notes: Record<string, string> = {
      "P3-SIM-0101": "clean run",
      "P3-QRSIM-0103": "already enrolled",
      "P3-QRSIM-0104": "site times out once",
      "P3-QRSIM-0105": "endpoint conflict",
      "P3-QRSIM-0108": "PLC slow to come online",
      "P3-0042": "wrong site",
    };
    return load()
      .units.filter((u) => notes[u.serial])
      .map((u) => ({ qr: formatP3Qr(u.hw, u.made, u.serial), serial: u.serial, note: notes[u.serial] }));
  },
  /** The demo's site position (the locate step's fallback in demo mode). */
  sitePosition(siteId: string | null): { lat: number; lon: number } | null {
    const s = load().sites.find((x) => x.id === siteId) ?? load().sites[0];
    return s ? { lat: s.lat, lon: s.lon } : null;
  },
};

const wait = (ms: number) => (latencyScale > 0 ? new Promise((r) => setTimeout(r, ms * latencyScale)) : Promise.resolve());
const jitter = (base: number) => Math.round(base * (0.8 + Math.random() * 0.4));

/** What Rust says about a 409 when the server gives no hint (omega_core::connect::default_hint). */
const SITE_409_HINT = "It conflicts with what the server already has. Read the message, fix the record, then Retry.";

function err(status: number, code: string, message: string, hint: string, body?: unknown, ms = 0): never {
  throw new ConnectError({ status, code, message, hint, body: body ?? { error: { code, message, hint } }, ms });
}

function ok(body: unknown, ms: number, status = 200, contentType = "application/json"): Reply {
  return { status, body: JSON.parse(JSON.stringify(body)), contentType, ms };
}

const siteOf = (w: World, id: string) => w.sites.find((s) => s.id === id)!;

function doc(w: World, u: DemoUnit, withScan: boolean) {
  const s = siteOf(w, u.siteId);
  const scan = withScan ? (u.lastScan?.scan ?? null) : null;
  return {
    schema: PROVISIONING_SCHEMA,
    qr: formatP3Qr(u.hw, u.made, u.serial),
    unit: { serial_no: u.serial, hw_version: u.hw, manufactured_on: u.made, part_number: "P3-ASSY", part_revision: "B", omegastar_serial_id: u.serialId },
    deployment: {
      omegastar_site_id: s.id,
      site_code: s.code,
      site_name: s.name,
      ems_site_id: s.ems_site_id,
      omegastar_functional_location_id: u.flId,
      slot_code: u.slot,
      scenario: u.scenario,
      meta: { row: u.row },
    },
    provisioning: {
      omegastar_provisioning_id: u.provId,
      protocol: "opcua",
      host: u.host,
      port: u.port,
      plc_contract_version: u.contract,
      module_id: u.moduleId,
      nameplate_kw: u.kw,
      ems_system_id: u.emsSystemId,
    },
    commissioning: { omegastar_commissioning_id: withScan ? u.commissioningId : null },
    scan,
    warnings: [] as string[],
  };
}

function row(u: DemoUnit) {
  return {
    id: u.provId,
    serial_id: u.serialId,
    site_id: u.siteId,
    functional_location_id: u.flId,
    protocol: "opcua",
    host: u.host,
    port: u.port,
    plc_contract_version: u.contract,
    module_id: u.moduleId,
    nameplate_kw: u.kw,
    ems_system_id: u.emsSystemId,
    deployment_meta: { row: u.row },
    status: u.status,
    last_scan: u.lastScan,
    last_result: u.lastResult,
    scenario: u.scenario,
    created_at: u.createdAt,
    updated_at: u.updatedAt,
  };
}

const unitBy = (w: World, f: (u: DemoUnit) => boolean) => w.units.find(f);

function notFound(what: string, hint: string, ms: number): never {
  return err(404, "not_found", what, hint, undefined, ms);
}

async function omegastar(method: Method, path: string, body: unknown): Promise<Reply> {
  const w = load();
  const [route, query = ""] = path.split("?");
  const q = new URLSearchParams(query);
  const ms = jitter(220);
  await wait(ms);
  const now = new Date().toISOString();

  if (method === "GET" && route === "/api/v1/sites") return ok({ items: w.sites.map((s) => ({ ...s, created_at: now, updated_at: now })), next_cursor: null }, ms);

  if (method === "GET" && route === "/api/v1/provisionings") {
    const items = w.units
      .filter((u) => (!q.get("site_id") || u.siteId === q.get("site_id")) && (!q.get("status") || u.status === q.get("status")) && (!q.get("scenario") || u.scenario === q.get("scenario")))
      .map(row)
      .reverse();
    return ok({ items, next_cursor: null }, ms);
  }

  if (method === "GET" && route === "/api/v1/functional-locations") {
    const items = w.units
      .filter((u) => !q.get("site_id") || u.siteId === q.get("site_id"))
      .map((u) => ({ id: u.flId, site_id: u.siteId, code: u.slot, name: `P3 pad ${u.slot}`, kind: "pad", parent_id: null }));
    return ok({ items, next_cursor: null }, ms);
  }

  let m = /^\/api\/v1\/serials\/([^/]+)$/.exec(route);
  if (method === "GET" && m) {
    const u = unitBy(w, (x) => x.serialId === m![1]) ?? notFound(`No serial ${m[1]}`, "Check the id.", ms);
    return ok({ id: u.serialId, serial_no: u.serial, status: "installed", hw_version: u.hw, manufactured_on: u.made }, ms);
  }

  if (method === "GET" && route === "/api/v1/p3/resolve") {
    const qr = q.get("qr") ?? "";
    const p = parseP3Qr(qr);
    if (!p.ok) err(400, "bad_qr", p.error, "Pass the QR exactly as scanned: exowatt://p3-v<MAJ>-<MIN>-<PATCH>-<YYYYMMDD>-<SERIAL>.", undefined, ms);
    const u = unitBy(w, (x) => x.serial.toLowerCase() === p.serial.toLowerCase() && x.status !== "retired");
    if (!u) {
      const retired = unitBy(w, (x) => x.serial.toLowerCase() === p.serial.toLowerCase());
      if (retired)
        err(409, "provisioning_retired", `${retired.serial}'s provisioning is retired`, "Plan the unit again in Omegastar (POST /api/v1/provisionings), then scan it.", undefined, ms);
      notFound(
        `No provisioning for serial ${p.serial}`,
        "Plan the unit in Omegastar first (POST /api/v1/provisionings with its serial, site, slot and OPC UA endpoint), then scan again.",
        ms,
      );
    }
    return ok(doc(w, u, false), ms);
  }

  m = /^\/api\/v1\/provisionings\/([^/]+)\/(scan|enrolled|qr\.svg)$/.exec(route);
  if (m) {
    const u = unitBy(w, (x) => x.provId === m![1]) ?? notFound(`No provisioning ${m[1]}`, "Resolve the QR again.", ms);
    const action = m[2];
    if (action === "qr.svg" && method === "GET") return ok(await localQrSvg(formatP3Qr(u.hw, u.made, u.serial), [u.serial, `v${u.hw} · ${u.made}`]), ms, 200, "image/svg+xml");
    if (action === "scan" && method === "POST") {
      const b = (body ?? {}) as { qr?: string; gps?: unknown; device?: unknown; operator?: string | null };
      const p = parseP3Qr(b.qr ?? "");
      if (!p.ok || p.serial !== u.serial)
        err(409, "qr_mismatch", `QR names serial ${p.ok ? p.serial : "?"}, provisioning ${u.provId} is for ${u.serial}`, "Scan the QR of the unit this provisioning is for, or GET /api/v1/p3/resolve?qr= to find its own.", undefined, ms);
      const reopen = !u.commissioningId || u.status === "failed";
      if (reopen) {
        u.commissioningId = uuid("e00", 1000 + w.seq++);
        u.checklist = CHECKLIST.map(([code, title]) => ({ code, title, status: "pending", at: null, note: null }));
      }
      const scan = { scanned_at: now, operator: b.operator ?? "demo@exowatt.com", gps: b.gps ?? null, device: b.device ?? null };
      for (const c of u.checklist) {
        if (c.code === "QR-SCAN" && c.status !== "pass") Object.assign(c, { status: "pass", at: now });
        if (c.code === "GPS-FIX" && b.gps && c.status !== "pass") Object.assign(c, { status: "pass", at: now });
      }
      u.lastScan = { qr: b.qr, scan };
      if (u.status !== "enrolled") u.status = "scanned";
      u.updatedAt = now;
      save();
      return ok(doc(w, u, true), ms);
    }
    if (action === "enrolled" && method === "POST") {
      const r = (body ?? {}) as { schema?: string; ems_site_id?: string; ems_system_id?: string; connected?: boolean };
      if (!String(r.schema ?? "").startsWith("exowatt.p3-enrollment-result/v1"))
        err(422, "schema_major", `expected exowatt.p3-enrollment-result/v1, got ${r.schema}`, "Send the site controller's result document as it came.", undefined, ms);
      if (!u.commissioningId) err(409, "not_scanned", `${u.serial} hasn't been scanned`, "POST /provisionings/{id}/scan first.", undefined, ms);
      for (const c of u.checklist) {
        if (c.code === "EMS-ENROLL" && c.status !== "pass") Object.assign(c, { status: "pass", at: now });
        if (c.code === "EMS-ONLINE" && r.connected && c.status !== "pass") Object.assign(c, { status: "pass", at: now });
      }
      u.emsSystemId = r.ems_system_id ?? u.emsSystemId;
      u.status = "enrolled";
      u.lastResult = body as Record<string, unknown>;
      u.updatedAt = now;
      save();
      // As Omegastar does: the provisioning document again (status and checklist are read separately).
      return ok(doc(w, u, true), ms);
    }
  }

  m = /^\/api\/v1\/provisionings\/([^/]+)$/.exec(route);
  if (method === "GET" && m) {
    const u = unitBy(w, (x) => x.provId === m![1]) ?? notFound(`No provisioning ${m[1]}`, "Check the id.", ms);
    return ok(row(u), ms);
  }

  m = /^\/api\/v1\/commissionings\/([^/]+)$/.exec(route);
  if (method === "GET" && m) {
    const u = unitBy(w, (x) => x.commissioningId === m![1]) ?? notFound(`No commissioning ${m[1]}`, "Scan the unit first.", ms);
    const complete = u.checklist.every((c) => c.status === "pass");
    return ok(
      {
        id: u.commissioningId,
        serial_id: u.serialId,
        site_id: u.siteId,
        functional_location_id: u.flId,
        ems_link_id: u.emsSystemId ? uuid("e10", 2000 + Number(u.moduleId)) : null,
        checklist: u.checklist.map((c) => ({ ...c, note: c.note ?? "" })),
        status: complete ? "complete" : "open",
        completed_at: complete ? u.updatedAt : null,
        created_at: u.createdAt,
        updated_at: u.updatedAt,
      },
      ms,
    );
  }
  return notFound(`No route ${method} ${route} in the demo`, "This demo serves the P3 commissioning routes only.", ms);
}

async function siteEms(method: Method, path: string, body: unknown): Promise<Reply> {
  const w = load();
  const route = path.split("?")[0];
  const austin = siteOf(w, AUSTIN);
  if (method === "GET" && route === "/api/v1/enrollments/capabilities") {
    const ms = jitter(120);
    await wait(ms);
    return ok({ schemas: [PROVISIONING_SCHEMA], plc_contract_versions: ["v5"], protocols: ["opcua"], default_port: 4840, ems_site_id: austin.ems_site_id }, ms);
  }
  if (method === "GET" && route === "/api/v1/enrollments") {
    const ms = jitter(140);
    await wait(ms);
    return ok({ items: Object.values(w.enrollments) }, ms);
  }
  const one = /^\/api\/v1\/enrollments\/([^/]+)$/.exec(route);
  if (method === "GET" && one) {
    const ms = jitter(110);
    await wait(ms);
    const serial = decodeURIComponent(one[1]);
    const e = w.enrollments[serial];
    if (!e) return err(404, "not_found", `Unknown enrollment: ${serial}`, "Enroll it first (POST /api/v1/enrollments).", { detail: `Unknown enrollment: ${serial}` }, ms);
    e.reads = (e.reads ?? 0) + 1;
    save();
    const u = unitBy(w, (x) => x.serial === serial);
    return ok({ serial_no: serial, status: "enrolled", ems_system_id: e.emsSystemId, host: e.host, port: e.port, system_present: true, connected: online(u, e), created_at: e.enrolledAt, updated_at: e.updatedAt }, ms);
  }
  if (method === "POST" && route === "/api/v1/enrollments") {
    const d = body as ReturnType<typeof doc>;
    const serial = d?.unit?.serial_no ?? "";
    const u = unitBy(w, (x) => x.serial === serial);
    const attempts = (w.enrollAttempts[serial] = (w.enrollAttempts[serial] ?? 0) + 1);
    save();
    if (u?.behavior === "flaky" && attempts === 1) {
      await wait(1600);
      throw new ConnectError({
        status: 0,
        code: "timeout",
        message: "the site EMS didn't answer in time",
        hint: "Check that this machine can reach the site (office IP allowlist or the site LAN), then Retry.",
        body: "operation timed out",
        ms: Math.round(1600 * latencyScale) || 1600,
      });
    }
    const ms = jitter(780);
    await wait(ms);
    const p = d.provisioning;
    const owner = Object.values(w.enrollments).find((e) => e.host === p.host && e.port === p.port && e.serial !== serial);
    // Errors as the site controller sends them: FastAPI `detail` text (the flow names them).
    if (owner) {
      const msg = `${p.host}:${p.port} is already enrolled for serial '${owner.serial}' (system '${owner.emsSystemId}'); unenroll it first`;
      err(409, "conflict", msg, SITE_409_HINT, { detail: msg }, ms);
    }
    if (d.deployment.ems_site_id && d.deployment.ems_site_id !== austin.ems_site_id) {
      const msg = `wrong site: the document targets ems_site_id '${d.deployment.ems_site_id}' but this site-controller is '${austin.ems_site_id}'`;
      err(409, "conflict", msg, SITE_409_HINT, { detail: msg }, ms);
    }
    const now = new Date().toISOString();
    const emsSystemId = p.ems_system_id ?? `p3-${slug(serial)}`;
    const prev = w.enrollments[serial];
    const same = prev && prev.host === p.host && prev.port === p.port && prev.emsSystemId === emsSystemId;
    w.enrollments[serial] = { serial, emsSystemId, host: p.host, port: p.port, enrolledAt: prev?.enrolledAt ?? now, updatedAt: same ? prev.updatedAt : now, reads: same ? prev.reads : 0 };
    save();
    const connected = online(u, w.enrollments[serial]);
    return ok(
      {
        schema: RESULT_SCHEMA,
        result: prev ? (same ? "unchanged" : "updated") : "created",
        serial_no: serial,
        ems_site_id: austin.ems_site_id,
        ems_system_id: emsSystemId,
        physical_asset_id: serial,
        module_id: p.module_id,
        connected,
        outside_site_network: false,
        plc_contract_version: p.plc_contract_version,
        site_controller_version: SITE_CONTROLLER_SHA,
        // The PLAN's example warning, on every unit but the clean-run sample.
        warnings: !connected
          ? [`no answer from opc.tcp://${p.host}:${p.port} yet; the system stays enrolled and connects when the PLC is up`]
          : serial === "P3-SIM-0101"
            ? []
            : ["not assigned to a relay block"],
        enrolled_at: w.enrollments[serial].enrolledAt,
        updated_at: w.enrollments[serial].updatedAt,
      },
      ms,
      prev ? 200 : 201,
    );
  }
  const ms = jitter(100);
  await wait(ms);
  return err(404, "not_found", `No route ${method} ${route} in the demo`, "The demo site EMS serves the enrollment routes only.", { detail: "Not Found" }, ms);
}

/** A slow PLC (behavior "offline") answers the site from its second status read on. */
const online = (u: DemoUnit | undefined, e: Enrollment) => u?.behavior !== "offline" || (e.reads ?? 0) >= 2;

export const demoTransport: Transport = {
  mode: "demo",
  call(service: Service, method: Method, path: string, body?: unknown) {
    return service === "omegastar" ? omegastar(method, path, body) : siteEms(method, path, body);
  },
};

/** A QR label as SVG, drawn here (demo mode, and when Omegastar can't make one). */
export async function localQrSvg(text: string, lines: string[] = []): Promise<string> {
  const { default: qrcode } = await import("qrcode-generator");
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const quiet = 4;
  const size = n + quiet * 2;
  const textH = lines.length ? 3 + lines.length * 4 : 0;
  let path = "";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) if (q.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const texts = lines
    .map((l, i) => `<text x="${size / 2}" y="${size + 1.5 + i * 4}" font-family="ui-monospace, Menlo, monospace" font-size="${i === 0 ? 2.6 : 2.2}" font-weight="${i === 0 ? 700 : 400}" text-anchor="middle" fill="#000">${esc(l)}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size + textH}" shape-rendering="crispEdges"><rect width="${size}" height="${size + textH}" fill="#fff"/><path d="${path}" fill="#000"/>${texts}</svg>`;
}
