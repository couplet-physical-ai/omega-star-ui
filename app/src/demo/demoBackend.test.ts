import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectError, request } from "../omega/connect";
import { createDemoBackend } from "./demoBackend";
import { DEMO_IDS } from "./seed";
import { DEMO_STORAGE_KEY } from "./mode";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("demo DataBackend", () => {
  it("starts signed in as the demo reviewer with an online seeded mirror", async () => {
    const backend = createDemoBackend();
    const status = await backend.status();
    const mirror = await backend.mirror();

    expect(status).toMatchObject({ signedIn: true, via: "demo", online: true, lastSyncAt: null, account: { email: "demo@exowatt.com", name: "Demo Reviewer" } });
    expect(mirror.entities.parts).toHaveLength(6);
    expect(mirror.entities.sites).toHaveLength(2);
    expect(mirror.entities.purchase_orders).toHaveLength(2);
  });

  it("answers list, record, shipment and EMS queries from the seed", async () => {
    const backend = createDemoBackend();
    const serials = await backend.query<{ items: { serial_no: string }[] }>("/serials", { status: "operating" });
    const marfa = await backend.query<{ serial_no: string }>(`/serials/${DEMO_IDS.units.marfa}`);
    const shipments = await backend.query<{ items: { shipment: { reference: string } }[] }>("/tracking/shipments", { status: "in_transit" });
    const ems = await backend.query<{ sites: { site_id: string }[] }>("/ems/sites");

    expect(serials.items.map((x) => x.serial_no)).toEqual(["P3-000001"]);
    expect(marfa.serial_no).toBe("P3-000001");
    expect(shipments.items[0]?.shipment.reference).toBe("BOL-AUS-26-1014");
    expect(ems.sites).toHaveLength(2);
  });

  it("applies writes only to the backend's in-memory mirror", async () => {
    const backend = createDemoBackend();
    const second = createDemoBackend();
    await backend.write("PATCH", `/parts/${DEMO_IDS.parts.unit}`, { description: "Temporary reviewer edit" });

    const changed = await backend.query<{ description: string }>(`/parts/${DEMO_IDS.parts.unit}`);
    const untouched = await second.query<{ description: string }>(`/parts/${DEMO_IDS.parts.unit}`);
    expect(changed.description).toBe("Temporary reviewer edit");
    expect(untouched.description).not.toBe("Temporary reviewer edit");
    expect(backend.calls.some((call) => call.path.includes("parts"))).toBe(true);
  });
});

describe("offline request guard", () => {
  it("answers legacy Omegastar reads locally and rejects site reads with a friendly demo message", async () => {
    localStorage.setItem(DEMO_STORAGE_KEY, "1");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const sites = await request("omegastar", "GET", "/api/v1/sites");
    await expect(request("site-ems", "GET", "/api/v1/status")).rejects.toMatchObject<Partial<ConnectError>>({ message: "Not available in the demo workspace." });

    expect((sites.body as { items: unknown[] }).items).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
