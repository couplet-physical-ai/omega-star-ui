import { describe, expect, it } from "vitest";
import { ConnectError } from "../../omega/connect";
import { loadWiring, toRows, type Call, type RawConnection } from "./data";
import { inPlane } from "./graph";
import fixture from "./__tests__/fixtures/omegastar-local.json";
import { fakeCall } from "./__tests__/fakeOmegastar";

const site = fixture.sites[0];

describe("Network cable operations integration", () => {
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
