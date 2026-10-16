import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { installCrypto } from "./__tests__/evidenceId";
beforeAll(installCrypto);
afterAll(() => vi.unstubAllGlobals());
import { ConnectError } from "../../omega/connect";
import { loadWiring, toRows, type Call, type RawConnection } from "./data";
import { inPlane } from "./graph";
import fixture from "./__tests__/fixtures/omegastar-local.json";
import { fakeCall } from "./__tests__/fakeOmegastar";
import { loadEvidence, evidenceAlignment } from "./evidence";
import producerEnvelope from "./__tests__/fixtures/wiring-evidence-v1.json";

const site = fixture.sites[0];

describe("Network cable operations integration", () => {
  it("reads the Python producer's actual v1 envelope without translation", async () => {
    const bound = { id: "01a13cdb-cc00-7636-aecd-96012a4d6dd1", code: "X04R1-WIR-BENCH-01" };
    const call: Call = async () => ({ status: 200, contentType: "application/json", ms: 0, body: { items: [{ ...producerEnvelope, entity_id: bound.id, created_at: "2026-10-16T12:00:00Z" }], next_cursor: null } });
    const result = await loadEvidence(bound, call);
    expect(result.rejected).toBe(0);
    expect(result.error).toBeNull();
    expect(result.evidence?.network.connections).toBe(29);
    expect(result.evidence?.bom.cables).toHaveLength(8);
    expect(result.evidence?.power.available && result.evidence.power.poi_w.value).toBe(19921.08);
    const row = { ...fixture.connections[0], scenario: result.evidence!.scenario, route: { wiring_hash: result.evidence!.wiring_hash } };
    expect(evidenceAlignment(result.evidence!, [row, { ...row, status: "removed", route: { wiring_hash: `sha256:${"b".repeat(64)}` } }]).status).toBe("aligned");
  });
  it("keeps copper Ethernet in the network plane without rewriting its catalog class", () => {
    const rows = toRows({ connections: [
      { ...fixture.connections[0], cable_class: "control", route: { plane: "network" }, lot_id: "lot-1", test_blob_id: "blob-1" },
      { ...fixture.connections[0], id: "other", cable_class: "control", route: {} },
    ], fls: [], bom: null });
    expect(rows[0].cls).toBe("control");
    expect(rows[0].lotId).toBe("lot-1");
    expect(rows[0].testBlobId).toBe("blob-1");
    expect(inPlane(rows[0], "network")).toBe(true);
    expect(inPlane(rows[0], "control")).toBe(false);
    expect(inPlane(rows[1], "control")).toBe(true);
  });
  it("loads a complete 7,573-run deployment, not the old 5,000-row prefix", async () => {
    const total = 7573;
    let requests = 0;
    const call: Call = async (method, path, body) => {
      const u = new URL(path, "http://test");
      if (u.pathname === "/api/v1/connections") {
        requests++;
        const start = Number(u.searchParams.get("cursor") || 0);
        const end = Math.min(total, start + 200);
        const items = Array.from({ length: end - start }, (_, i) => ({ ...fixture.connections[0], id: `run-${start + i}` } as RawConnection));
        return { status: 200, contentType: "application/json", ms: 0, body: { items, next_cursor: end < total ? String(end) : null } };
      }
      return fakeCall(method, path, body);
    };
    const loaded = await loadWiring(site, call);
    expect(loaded.connections).toHaveLength(total);
    expect(loaded.truncated).toEqual([]);
    expect(requests).toBe(38);
  });
  it.each(["connections", "functional-locations"])("drains sibling reads after %s fails before allowing another poll", async (failedRoute) => {
    type Reply = Awaited<ReturnType<Call>>;
    let finishDocuments!: (reply: Reply) => void;
    let finishBom!: (reply: Reply) => void;
    const documents = new Promise<Reply>((resolve) => { finishDocuments = resolve; });
    const bom = new Promise<Reply>((resolve) => { finishBom = resolve; });
    const failure = new Error(`${failedRoute} unavailable`);
    const call: Call = async (method, path, body) => {
      if (path.startsWith(`/api/v1/${failedRoute}?`)) throw failure;
      if (path.startsWith("/api/v1/documents?")) return documents;
      if (path.endsWith("/bom")) return bom;
      return fakeCall(method, path, body);
    };
    let settled = false;
    const result = loadWiring(site, call).then(
      (value) => { settled = true; return { value, error: null }; },
      (error: unknown) => { settled = true; return { value: null, error }; },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    const empty: Reply = { status: 200, contentType: "application/json", ms: 0, body: { items: [], next_cursor: null } };
    finishDocuments(empty);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    finishBom(empty);
    expect(await result).toEqual({ value: null, error: failure });
  });

  it("keeps recorded cable lifecycle usable when evidence documents are unavailable", async () => {
    const call: Call = async (method, path, body) => {
      if (path.startsWith("/api/v1/documents")) throw new ConnectError({ status: 503, code: "unavailable", message: "Evidence offline" });
      return fakeCall(method, path, body);
    };
    const loaded = await loadWiring(site, call);
    expect(loaded.connections.length).toBeGreaterThan(0);
    expect(loaded.evidence.evidence).toBeNull();
    expect(loaded.evidence.error).toBeTruthy();
  });
});
