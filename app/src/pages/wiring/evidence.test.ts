import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { contentId, installCrypto } from "./__tests__/evidenceId";
beforeAll(installCrypto);
afterAll(() => vi.unstubAllGlobals());
import type { Call } from "../../omega/osRest";
import type { RawConnection } from "./data";
import { evidenceAlignment, loadEvidence, type WiringEvidence, type WiringVariant } from "./evidence";

const SITE = { id: "019a1448-5061-7000-8000-000000000001", code: "X04R1-WIR-BENCH-01" };
const HASH = `sha256:${"a".repeat(64)}`;
const OTHER_HASH = `sha256:${"b".repeat(64)}`;
const uuid = (n: number) => `019a1448-5061-7000-8000-${n.toString(16).padStart(12, "0")}`;
const quantity = (value: number | null = 19921.08) => ({ value, source_status: value === null ? "unresolved" as const : "illustrative" as const, source: "Offline model" });
function evidence(variant: WiringVariant = "bench"): WiringEvidence {
  return {
    contract: "exowatt-wiring-evidence@1", site_code: `X04R1-WIR-${variant.toUpperCase()}-01`,
    scenario: `wiring-${variant}/X04R1`, variant, wiring_hash: HASH,
    classification: "simulated", source_repo: "https://github.com/Exowatt-ExoDyne/wiring",
    power: {
      available: true, note: "Offline power model; not telemetry", poi_w: quantity(),
      modules: { total: 12, energised: 12, exporting: 12, curtailed: 0 },
      losses: [{ stage: "Auxiliary demand", w: quantity(null) }],
    },
    network: { connections: 29, endpoints: 17, rings: 3, note: "Offline topology; not live reachability" },
    bom: {
      note: "Illustrative design roll-up; not procurement", unspecified_connections: 0,
      equipment: [{ type: "p3_module", label: "P3 module", count: 12, source_status: "illustrative" }],
      cables: [{ spec_id: "spec:cu-eth", description: "Copper Ethernet", plane: "network", part_number: null, length_source_status: "illustrative", count: 3, length_m: 83, length_unknown: 0, spec_status: "unresolved" }],
    },
  };
}
function document(body: unknown = evidence(), n = 1, created_at = "2026-10-16T11:00:00Z") {
  const raw = JSON.stringify(n === 1 ? body : { ...body as object, test_revision: n });
  return {
    id: contentId(raw), title: "Wiring evidence · X04R1-WIR-BENCH-01 · bench", entity_type: "site",
    entity_id: SITE.id, blob_id: null, body: raw, created_at,
  };
}
function fake(pages: unknown[] = [{ items: [], next_cursor: null }]) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const call: Call = async (method, path, body) => {
    requests.push({ method, path, body });
    return { status: 200, body: pages[Math.min(requests.length - 1, pages.length - 1)], contentType: "application/json", ms: 0 };
  };
  return { call, requests };
}
async function loadDoc(doc: unknown, site = SITE) {
  return loadEvidence(site, fake([{ items: [doc], next_cursor: null }]).call);
}
function set(body: WiringEvidence, path: string, value: unknown): unknown {
  const out = structuredClone(body) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  let target = out;
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
  target[keys[keys.length - 1]] = value;
  return out;
}
function connection(scenario: string | null, route: RawConnection["route"]): RawConnection {
  return {
    id: uuid(3), site_id: SITE.id, code: "X04R1-RUN-01", from_functional_location_id: uuid(4),
    from_port: "out", to_functional_location_id: uuid(5), to_port: "in", cable_part_id: null,
    cable_class: "fibre", length_m: 10, source_status: "illustrative", status: "planned", scenario, route,
  };
}

describe("authenticated site-scoped wiring evidence", () => {
  it("returns the full typed summary and server publication metadata", async () => {
    const body = evidence();
    const result = await loadDoc(document(body));
    expect(result).toEqual({ evidence: { ...body, documentId: document(body).id, publishedAt: "2026-10-16T11:00:00Z" }, error: null, rejected: 0, truncated: false });
    expect(result.evidence?.power).toMatchObject({ losses: [{ w: { value: null, source_status: "unresolved" } }] });
  });

  it.each<WiringVariant>(["bench", "deck", "build", "cable-schedule"])("accepts the exact X04R1 identity for %s", async (variant) => {
    const body = evidence(variant);
    const result = await loadDoc(document(body), { ...SITE, code: body.site_code });
    expect(result.evidence?.variant).toBe(variant);
    expect(result.rejected).toBe(0);
  });

  it("requests only existing Call GETs with encoded entity filters and cursor, never a source URL", async () => {
    const cursor = "opaque&contract=evil#cursor/?";
    const site = { id: "site&id=other#fragment", code: SITE.code };
    const doc = { ...document(), entity_id: site.id };
    const { call, requests } = fake([{ items: [], next_cursor: cursor }, { items: [doc], next_cursor: null }]);
    expect((await loadEvidence(site, call)).evidence?.documentId).toBe(document().id);
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.method).toBe("GET");
      expect(request.body).toBeUndefined();
      expect(request.path.split("?")[0]).toBe("/api/v1/documents");
      const query = new URLSearchParams(request.path.split("?")[1]);
      expect(query.get("entity_type")).toBe("site");
      expect(query.get("entity_id")).toBe(site.id);
      expect(query.get("limit")).toBe("200");
      expect([...query.keys()].sort()).toEqual(request === requests[0] ? ["entity_id", "entity_type", "limit"] : ["cursor", "entity_id", "entity_type", "limit"]);
    }
    expect(new URLSearchParams(requests[1].path.split("?")[1]).get("cursor")).toBe(cursor);
  });

  it("chooses created_at, not hash-derived document UUID order, across pages", async () => {
    const { call } = fake([
      { items: [document(evidence(), 9, "2026-10-16T10:59:59Z"), document(set(evidence(), "network.rings", -1), 10, "2026-10-16T12:00:00Z")], next_cursor: "next" },
      { items: [document(evidence(), 1, "2026-10-16T11:00:00Z")], next_cursor: null },
    ]);
    expect(await loadEvidence(SITE, call)).toMatchObject({ evidence: { documentId: document().id }, rejected: 1, truncated: false });
  });

  it("breaks equal publication-time ties by id and handles offset timestamps", async () => {
    const { call } = fake([{ items: [document(evidence(), 9, "2026-10-16T13:00:00+02:00"), document(evidence(), 2, "2026-10-16T11:00:00Z")], next_cursor: null }]);
    expect((await loadEvidence(SITE, call)).evidence?.documentId).toBe([document(evidence(), 9).id, document(evidence(), 2).id].sort().at(-1));
  });

  it("preserves sub-millisecond publication ordering before the id tie-break", async () => {
    const { call } = fake([{ items: [document(evidence(), 9, "2026-10-16T11:00:00.000001Z"), document(evidence(), 2, "2026-10-16T11:00:00.000002Z")], next_cursor: null }]);
    expect((await loadEvidence(SITE, call)).evidence?.documentId).toBe(document(evidence(), 2).id);
  });

  it("rejects a patched body even when its schema and wiring hash still match", async () => {
    const original = document();
    const changed = structuredClone(evidence());
    if (changed.power.available) changed.power.poi_w.value = 99999999;
    expect(await loadDoc({ ...original, body: JSON.stringify(changed) })).toMatchObject({ evidence: null, rejected: 1 });
    expect(await loadDoc({ ...original, body: original.body + " " })).toMatchObject({ evidence: null, rejected: 1 });
    expect(await loadDoc(document(set(evidence(), "power.modules.energised", 0)))).toMatchObject({ evidence: null, rejected: 1 });
  });

  it("ignores ordinary documents but counts malformed or unknown-version evidence", async () => {
    const docs = [
      { ...document(), title: "Site operating manual", body: "Not JSON: a normal manual" },
      { ...document({ other_contract: "manual@1" }), title: "Other design" },
      { ...document(), body: "{" }, document({ ...evidence(), contract: "exowatt-wiring-evidence@2" }),
    ];
    const result = await loadEvidence(SITE, fake([{ items: docs, next_cursor: null }]).call);
    expect(result).toEqual({ evidence: null, error: null, rejected: 2, truncated: false });
  });

  it("reports truncation after exactly ten pages without substituting a fixture", async () => {
    const { call, requests } = fake([{ items: [], next_cursor: "still-more" }]);
    expect(await loadEvidence(SITE, call)).toEqual({ evidence: null, error: null, rejected: 0, truncated: true });
    expect(requests).toHaveLength(10);
  });

  it("does not report truncation if the tenth page ends the list", async () => {
    const pages = Array.from({ length: 10 }, (_, index) => ({ items: index === 9 ? [document()] : [], next_cursor: index === 9 ? null : `page-${index + 1}` }));
    expect(await loadEvidence(SITE, fake(pages).call)).toMatchObject({ evidence: { documentId: document().id }, truncated: false });
  });

  it.each([404, 401, 500, 0])("fails gracefully when Call rejects (%s), leaving baseline data independent", async (status) => {
    const call: Call = async () => { throw { status, message: "documents unavailable" }; };
    const result = await loadEvidence(SITE, call);
    expect(result).toMatchObject({ evidence: null, rejected: 0, truncated: false });
    expect(result.error).toMatch(status === 404 ? /no documents route/ : /documents unavailable/);
  });

  it("does not use a partial-page snapshot after a later read fails", async () => {
    const call: Call = async (_method, path) => {
      if (path.includes("cursor=")) throw new Error("second page failed");
      return { status: 200, body: { items: [document()], next_cursor: "next" }, contentType: "application/json", ms: 0 };
    };
    expect(await loadEvidence(SITE, call)).toMatchObject({ evidence: null, error: expect.stringContaining("second page failed") });
  });

  it.each([{}, { items: "not an array" }, { items: [], next_cursor: 7 }, { items: [], next_cursor: "x".repeat(4097) }, { items: Array(201).fill(document()) }])("rejects malformed or unbounded list responses", async (page) => {
    expect(await loadEvidence(SITE, fake([page]).call)).toMatchObject({ evidence: null, error: expect.any(String) });
  });

  it("checks response statuses even when a fake Call resolves a non-success response", async () => {
    const call: Call = async () => ({ status: 404, body: { items: [document()] }, contentType: "application/json", ms: 0 });
    expect(await loadEvidence(SITE, call)).toMatchObject({ evidence: null, error: expect.any(String) });
  });
});

describe("full frozen contract validation and bounds", () => {
  it.each([
    ["entity_type", "part"], ["entity_id", uuid(99)], ["blob_id", uuid(99)], ["id", "not-a-uuid"],
    ["id", "019a1448-5061-4000-8000-000000000001"], ["created_at", "yesterday"],
    ["created_at", "2026-02-30T11:00:00Z"], ["created_at", "2026-10-16T24:00:00Z"],
    ["created_at", "2026-10-16T11:00:00+25:00"],
  ])("rejects malformed publication metadata: %s = %s", async (field, value) => {
    expect(await loadDoc({ ...document(), [field]: value })).toMatchObject({ evidence: null, rejected: 1 });
  });

  it.each([
    ["contract", "other@1"], ["site_code", "X04R1-WIR-DECK-01"], ["variant", "other"],
    ["scenario", "wiring-deck/X04R1"], ["scenario", "wiring-bench/X04R2"], ["classification", "real"],
    ["source_repo", "https://evil.example/wiring"], ["wiring_hash", "sha256:123"], ["wiring_hash", `sha256:${"A".repeat(64)}`],
    ["power", null], ["power.available", "true"], ["power.note", 5], ["power.poi_w", null],
    ["power.poi_w.value", "19921"], ["power.poi_w.value", -1], ["power.poi_w.value", null],
    ["power.poi_w.source_status", "unknown"], ["power.poi_w.source", {}],
    ["power.modules", null], ["power.modules.total", 1.5], ["power.modules.energised", "12"],
    ["power.modules.exporting", -1], ["power.modules.curtailed", Number.MAX_SAFE_INTEGER + 1],
    ["power.losses", {}], ["power.losses.0.stage", null], ["power.losses.0.w.value", 0],
    ["power.losses.0.w.source_status", "illustrative"], ["power.losses.0.w.source", 1],
    ["network", []], ["network.connections", "29"], ["network.endpoints", -1], ["network.rings", 0.5], ["network.note", null],
    ["bom", null], ["bom.note", false], ["bom.equipment", {}], ["bom.equipment.0.type", null],
    ["bom.equipment.0.label", 4], ["bom.equipment.0.count", -1], ["bom.equipment.0.source_status", "unknown"],
    ["bom.cables", null], ["bom.cables.0.spec_id", {}], ["bom.cables.0.description", false],
    ["bom.cables.0.plane", "other"], ["bom.cables.0.count", 0.5], ["bom.cables.0.length_m", "83"],
    ["bom.cables.0.length_m", -1], ["bom.cables.0.length_unknown", -1], ["bom.cables.0.spec_status", "resolved"],
  ])("rejects a malformed nested contract field: %s", async (path, value) => {
    expect(await loadDoc(document(set(evidence(), path as string, value)))).toMatchObject({ evidence: null, error: null, rejected: 1 });
  });

  it.each(["power", "network", "bom", "power.poi_w", "power.modules", "power.losses", "bom.equipment", "bom.cables"])("requires %s", async (path) => {
    expect(await loadDoc(document(set(evidence(), path, undefined)))).toMatchObject({ evidence: null, rejected: 1 });
  });

  it("rejects JSON overflow quantities rather than accepting Infinity", async () => {
    const doc = document();
    doc.body = doc.body.replace('"value":19921.08', '"value":1e400');
    expect(await loadDoc(doc)).toMatchObject({ evidence: null, rejected: 1 });
    doc.body = document().body.replace('"value":19921.08', '"value":NaN');
    expect(await loadDoc(doc)).toMatchObject({ evidence: null, rejected: 1 });
  });

  it("accepts unavailable power without manufacturing zero quantities", async () => {
    const body = { ...evidence(), power: { available: false, note: "No power model for this variant" } };
    expect((await loadDoc(document(body))).evidence?.power).toEqual(body.power);
    expect(await loadDoc(document({ ...body, power: { available: false } }))).toMatchObject({ evidence: null, rejected: 1 });
  });

  it.each(["illustrative", "unresolved", "derived", "engineering", "as_built", "assumed", "measured"])("supports domain status %s, with simulation classification retained", async (status) => {
    let body = set(evidence(), "bom.cables.0.spec_status", status) as WiringEvidence;
    body = set(body, "bom.equipment.0.source_status", status) as WiringEvidence;
    body = set(body, "power.poi_w.source_status", status) as WiringEvidence;
    if (status === "unresolved") body = set(body, "power.poi_w.value", null) as WiringEvidence;
    expect(await loadDoc(document(body))).toMatchObject({ evidence: { classification: "simulated", bom: { cables: [{ spec_status: status }] } }, rejected: 0 });
  });

  it.each(["power.losses", "bom.equipment", "bom.cables"])("bounds every summary array at 1000: %s", async (path) => {
    const source = path === "power.losses" ? { stage: "Unknown loss", w: quantity(null) } : path === "bom.equipment" ? evidence().bom.equipment[0] : evidence().bom.cables[0];
    expect(await loadDoc(document(set(evidence(), path, Array(1000).fill(source))))).toMatchObject({ rejected: 0, evidence: expect.any(Object) });
    expect(await loadDoc(document(set(evidence(), path, Array(1001).fill(source))))).toMatchObject({ evidence: null, rejected: 1 });
  });

  it.each([["power.note", 4096], ["power.poi_w.source", 4096], ["power.losses.0.stage", 512], ["network.note", 4096], ["bom.note", 4096], ["bom.equipment.0.type", 256], ["bom.equipment.0.label", 512], ["bom.cables.0.spec_id", 256], ["bom.cables.0.description", 512]])("bounds nested text %s", async (path, max) => {
    expect(await loadDoc(document(set(evidence(), path as string, "x".repeat(max as number))))).toMatchObject({ rejected: 0 });
    expect(await loadDoc(document(set(evidence(), path as string, "x".repeat((max as number) + 1))))).toMatchObject({ evidence: null, rejected: 1 });
  });

  it("bounds whole JSON body by UTF-8 bytes, including safe additional fields", async () => {
    const body = { ...evidence(), extra: Array(63).fill("x".repeat(4096)), pad: "" };
    const base = JSON.stringify(body);
    const padding = 256 * 1024 - new TextEncoder().encode(base).byteLength;
    expect(padding).toBeGreaterThan(0);
    expect(padding).toBeLessThanOrEqual(4096);
    const exact = { ...document(), body: JSON.stringify({ ...body, pad: "x".repeat(padding) }) };
    exact.id = contentId(exact.body);
    expect(new TextEncoder().encode(exact.body)).toHaveLength(256 * 1024);
    expect(await loadDoc(exact)).toMatchObject({ rejected: 0, evidence: expect.any(Object) });
    const over = { ...exact, body: exact.body.replace('"pad":"x', '"pad":"é') };
    expect(over.body.length).toBe(exact.body.length);
    expect(await loadDoc(over)).toMatchObject({ evidence: null, rejected: 1 });
  });

  it("ignores safe extra keys without returning arbitrary URLs or other extra content", async () => {
    const body = { ...evidence(), future: { note: "future", source_url: "https://evil.example", count: 1 }, power: { ...evidence().power, future: true } };
    expect((await loadDoc(document(body))).evidence).toEqual({ ...evidence(), documentId: document(body).id, publishedAt: "2026-10-16T11:00:00Z" });
  });

  it.each([{ extra: Array(1001).fill(null) }, { extra: -1 }, { extra: "x".repeat(4097) }, { extra: { a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } } }])("rejects unbounded or invalid quantities in unknown fields", async (extra) => {
    expect(await loadDoc(document({ ...evidence(), ...extra }))).toMatchObject({ evidence: null, rejected: 1 });
  });
});

describe("same-scenario hash alignment", () => {
  const body = evidence();
  const same = connection(body.scenario, { wiring_hash: HASH });
  const different = connection(body.scenario, { wiring_hash: OTHER_HASH });

  it("aligns only matching hashes in the same scenario", () => {
    const result = evidenceAlignment(body, [same, connection("wiring-deck/X04R1", { wiring_hash: OTHER_HASH }), connection(null, { wiring_hash: OTHER_HASH })]);
    expect(result.status).toBe("aligned");
    expect(result.message).toMatch(/simulation.*not live telemetry/);
  });

  it("reports any differing same-scenario hash, even when others are absent", () => {
    expect(evidenceAlignment(body, [same, different, connection(body.scenario, null)]).status).toBe("mismatch");
    expect(evidenceAlignment(body, [same, connection(body.scenario, { wiring_hash: "different-invalid-hash" })]).status).toBe("mismatch");
  });

  it.each([[], [connection("wiring-deck/X04R1", { wiring_hash: HASH })], [connection(body.scenario, null)], [same, connection(body.scenario, {})], [same, connection(body.scenario, { wiring_hash: null })], [same, connection(body.scenario, { wiring_hash: 5 })]].map((connections) => ({ connections })))("does not claim alignment for absent/partial hashes", ({ connections }) => {
    expect(evidenceAlignment(body, connections).status).toBe("unverified");
  });
});
