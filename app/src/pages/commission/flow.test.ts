import { beforeEach, describe, expect, it } from "vitest";
import { ConnectError, type Reply } from "../../omega/connect";
import { demo, demoTransport, localQrSvg } from "./demo";
import { advance, explainSiteError, failedStep, newRun, nextStep, outcome, summary, type Deps, type Run, type Transport } from "./flow";
import { readProvisioningRow, listItems, checkSchema, readLinkSummary } from "./contract";
import { liveGaps, effectiveMode } from "./runtime";
import { DEFAULT_SETTINGS } from "../../omega/settings";

const fix = { lat: 30.26731, lon: -97.74296, accuracy_m: 5, captured_at: "2026-10-15T14:02:11Z", source: "manual" as const };

const deps = (transport: Transport = demoTransport, over: Partial<Deps> = {}): Deps => ({
  transport,
  locate: async () => ({ fix, note: "test" }),
  operator: "farce@exowatt.com",
  device: { kind: "desktop", id: "desktop-test", app: "omega-star/0.1.0" },
  ...over,
});

const qrOf = (serial: string) => demo.samples().find((s) => s.serial === serial)?.qr ?? `exowatt://p3-v0-5-1-20261015-${serial}`;

async function runAll(qr: string, d = deps()) {
  const emitted: Run[] = [];
  const run = await advance(newRun(qr, "demo"), d, (r) => emitted.push(r));
  return { run, emitted };
}

beforeEach(() => {
  localStorage.clear();
  demo.setLatency(0);
  demo.reset();
});

describe("commissioning flow (demo)", () => {
  it("runs the PLAN's example end to end", async () => {
    const { run, emitted } = await runAll("exowatt://p3-v0-5-1-20261015-P3-SIM-0101");
    expect(outcome(run)).toBe("done");
    expect(nextStep(run)).toBeNull();
    expect(run.finishedAt).toBeTruthy();
    expect(run.serial).toBe("P3-SIM-0101");
    expect(run.resolved?.deployment).toMatchObject({ site_code: "SIM-AUSTIN-NUCLEUS", ems_site_id: "site-3ad8f5d8", slot_code: "P3-01", scenario: "p3-qr-sim" });
    expect(run.resolved?.scan).toBeNull();
    expect(run.scanned?.commissioning.omegastar_commissioning_id).toBeTruthy();
    expect(run.scanned?.scan?.gps).toMatchObject({ lat: 30.26731 });
    expect(run.result).toMatchObject({ result: "created", ems_system_id: "p3-p3-sim-0101", connected: true });
    expect(run.linked?.status).toBe("enrolled");
    expect(run.linked?.checklist.map((c) => `${c.code}:${c.status}`)).toEqual(["QR-SCAN:pass", "GPS-FIX:pass", "EMS-ENROLL:pass", "EMS-ONLINE:pass"]);
    expect(run.exchanges.map((x) => `${x.method} ${x.path.split("?")[0]}`)).toEqual([
      "GET /api/v1/p3/resolve",
      expect.stringMatching(/^POST \/api\/v1\/provisionings\/.+\/scan$/),
      "GET /api/v1/enrollments/capabilities",
      "POST /api/v1/enrollments",
      expect.stringMatching(/^POST \/api\/v1\/provisionings\/.+\/enrolled$/),
      // Omegastar answers /enrolled with the document; the checklist and status are read back.
      expect.stringMatching(/^GET \/api\/v1\/commissionings\/.+$/),
      expect.stringMatching(/^GET \/api\/v1\/provisionings\/[^/]+$/),
    ]);
    // The enroll body is the scanned document, as is.
    const enroll = run.exchanges.find((x) => x.path === "/api/v1/enrollments")!;
    expect(enroll.request).toMatchObject({ schema: "exowatt.p3-provisioning/v1", unit: { serial_no: "P3-SIM-0101" } });
    expect(emitted.length).toBeGreaterThan(10);
    const s = summary(run);
    expect(s).toMatchObject({ outcome: "done", emsSystemId: "p3-p3-sim-0101", failedStep: null, slot: "P3-01" });
    // Replaying the whole thing is idempotent: the site answers "unchanged".
    const again = await runAll("exowatt://p3-v0-5-1-20261015-P3-SIM-0101");
    expect(again.run.result?.result).toBe("unchanged");
    expect(again.run.linked?.commissioningId).toBe(run.linked?.commissioningId);
  });

  it("stops on a bad QR before any call", async () => {
    const { run } = await runAll("exowatt://p3-v0-5-1-2026-P3-1");
    expect(failedStep(run)).toBe("parse");
    expect(run.steps.parse.error).toMatchObject({ code: "bad_qr" });
    expect(run.exchanges).toHaveLength(0);
  });

  it("shows Omegastar's 404 with its hint", async () => {
    const { run } = await runAll("exowatt://p3-v0-5-1-20261015-P3-NOPE-9999");
    expect(failedStep(run)).toBe("resolve");
    expect(run.steps.resolve.error).toMatchObject({ status: 404, code: "not_found" });
    expect(run.steps.resolve.error?.hint).toMatch(/Plan the unit in Omegastar/);
    expect(run.steps.locate.status).toBe("idle");
  });

  it("retries a timed-out enroll from that step", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0104"));
    expect(failedStep(run)).toBe("enroll");
    expect(run.steps.enroll.error).toMatchObject({ status: 0, code: "timeout" });
    expect(run.steps.scan.status).toBe("ok");
    const scans = run.exchanges.filter((x) => x.path.endsWith("/scan")).length;
    const retried = await advance(run, deps(), () => {});
    expect(outcome(retried)).not.toBe("failed");
    expect(retried.steps.enroll.tries).toBe(2);
    expect(retried.exchanges.filter((x) => x.path.endsWith("/scan")).length).toBe(scans); // earlier steps aren't redone
  });

  it("keeps a conflict failing with the site's hint", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0105"));
    expect(run.steps.enroll.error).toMatchObject({ status: 409, code: "endpoint_taken" });
    expect(run.steps.enroll.error?.message).toMatch(/already enrolled for serial 'P3-QRSIM-0103'/);
    expect(run.steps.enroll.error?.hint).toMatch(/can't share an OPC UA endpoint/);
    const again = await advance(run, deps(), () => {});
    expect(failedStep(again)).toBe("enroll");
  });

  it("names the site controller's detail errors and says what to do", () => {
    const e = (status: number, code: string, message: string) => explainSiteError(new ConnectError({ status, code, message, hint: "generic" }));
    expect(e(409, "conflict", "wrong site: the document targets ems_site_id 'a' but this site-controller is 'b'")).toMatchObject({ code: "wrong_site", status: 409 });
    expect(e(422, "unprocessable", "plc_contract_version 'v9' is not supported by this site-controller (supported: ['v5'])").code).toBe("unsupported_contract");
    expect(e(409, "conflict", "system id 'p3-x' is already enrolled for serial 'P3-1'").code).toBe("system_id_taken");
    expect(e(409, "conflict", "serial 'P3-1' is enrolled as system 'a'; unenroll it before re-enrolling it as 'b'").code).toBe("enrolled_as_other");
    expect(e(503, "server_error", "Runtime system management unavailable (site database disabled or EMS starting)").code).toBe("ems_unavailable");
    // Codes the server or the transport already named stay as they are.
    expect(e(0, "timeout", "the site EMS didn't answer in time")).toMatchObject({ code: "timeout", hint: "generic" });
    expect(e(409, "conflict", "something new")).toMatchObject({ code: "conflict", hint: "generic" });
  });

  it("guards against the wrong site before enrolling", async () => {
    const { run } = await runAll(qrOf("P3-0042"));
    expect(run.steps.enroll.error).toMatchObject({ code: "wrong_site" });
    expect(run.exchanges.some((x) => x.path === "/api/v1/enrollments")).toBe(false);
  });

  it("warns when the PLC isn't online yet", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0108"));
    expect(run.steps.enroll.status).toBe("warn");
    expect(run.linked?.checklist.find((c) => c.code === "EMS-ONLINE")?.status).toBe("pending");
    expect(run.steps.link.warnings).toContain("EMS-ONLINE is pending");
  });

  it("steps one at a time", async () => {
    let run = newRun(qrOf("P3-QRSIM-0102"), "demo");
    run = await advance(run, deps(), () => {}, { single: true });
    expect(nextStep(run)).toBe("resolve");
    run = await advance(run, deps(), () => {}, { single: true });
    expect(nextStep(run)).toBe("locate");
    expect(run.resolved?.provisioning.ems_system_id).toBeNull(); // the site derives it
    run = await advance(run, deps(), () => {});
    expect(run.result?.ems_system_id).toBe("p3-p3-qrsim-0102");
  });

  it("carries on without a position, with a warning", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0102"), deps(demoTransport, { locate: async () => ({ fix: null, note: "No position" }) }));
    expect(run.steps.locate.status).toBe("warn");
    expect(run.scanned?.scan?.gps).toBeNull();
    expect(run.linked?.checklist.find((c) => c.code === "GPS-FIX")?.status).toBe("pending");
  });

  it("refuses an unknown major schema", async () => {
    const odd: Transport = {
      mode: "live",
      async call(service, method, path, body) {
        const r = await demoTransport.call(service, method, path, body);
        if (path.startsWith("/api/v1/p3/resolve")) return { ...r, body: { ...(r.body as object), schema: "exowatt.p3-provisioning/v2" } } as Reply;
        return r;
      },
    };
    const { run } = await runAll(qrOf("P3-QRSIM-0102"), deps(odd));
    expect(run.steps.resolve.error).toMatchObject({ code: "schema_major" });
    expect(() => checkSchema({ schema: "exowatt.p3-provisioning/v1.3" }, "exowatt.p3-provisioning/v1")).not.toThrow();
  });

  it("maps a live transport error with no answer", async () => {
    const down: Transport = {
      mode: "live",
      async call() {
        throw { status: 0, code: "unreachable", message: "Couldn't reach Omegastar", hint: "Check the URL", ms: 8 };
      },
    };
    const { run } = await runAll(qrOf("P3-QRSIM-0102"), deps(down));
    expect(run.steps.resolve.error).toEqual({ status: 0, code: "unreachable", message: "Couldn't reach Omegastar", hint: "Check the URL" });
    expect(run.exchanges[0]).toMatchObject({ ok: false, status: 0 });
    expect(new ConnectError({}).hint).toBe("");
  });
});

describe("Sites data (demo)", () => {
  it("lists provisionings as the live server shapes them", async () => {
    const sites = listItems((await demoTransport.call("omegastar", "GET", "/api/v1/sites")).body);
    expect(sites).toHaveLength(2);
    const raw = listItems((await demoTransport.call("omegastar", "GET", `/api/v1/provisionings?site_id=${(sites[0] as { id: string }).id}&scenario=p3-qr-sim`)).body);
    const rows = raw.map(readProvisioningRow);
    expect(rows.length).toBe(8);
    const enrolled = rows.find((r) => r?.status === "enrolled")!;
    expect(enrolled).toMatchObject({ emsSystemId: "p3-p3-qrsim-0103", scenario: "p3-qr-sim", port: 4840, contract: "v5" });
    expect(enrolled.lastScan).toMatchObject({ lat: 30.26731, accuracy: 4.8 });
    expect(rows.find((r) => r?.status === "failed")?.lastError).toMatch(/contract v4/);
  });

  it("draws a label", async () => {
    const svg = await localQrSvg("exowatt://p3-v0-5-1-20261015-P3-SIM-0101", ["P3-SIM-0101", "v0.5.1 · 2026-10-15"]);
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain("P3-SIM-0101");
  });

  it("reads a link summary in either nesting", () => {
    expect(readLinkSummary({ status: "enrolled", commissioning: { id: "c1", status: "complete", checklist: [{ code: "QR-SCAN", status: "pass" }] } })).toMatchObject({
      status: "enrolled",
      commissioningId: "c1",
      commissioningStatus: "complete",
      checklist: [{ code: "QR-SCAN", title: "QR-SCAN", status: "pass" }],
    });
    expect(readLinkSummary({ provisioning: { status: "enrolled", ems_system_id: "p3-x" } })).toMatchObject({ status: "enrolled", emsSystemId: "p3-x", checklist: [] });
  });
});

describe("mode", () => {
  it("is demo until everything live is set up (and never live in a browser)", () => {
    expect(effectiveMode(DEFAULT_SETTINGS)).toBe("demo");
    expect(liveGaps(DEFAULT_SETTINGS)).toEqual(expect.arrayContaining(["the desktop app", "Omegastar key", "site-EMS URL"]));
    const forced = { ...DEFAULT_SETTINGS, commission: { ...DEFAULT_SETTINGS.commission, mode: "live" as const } };
    expect(effectiveMode(forced)).toBe("live");
    const apiKey = { ...DEFAULT_SETTINGS, siteEms: { ...DEFAULT_SETTINGS.siteEms, auth: "apiKey" as const } };
    expect(liveGaps(apiKey)).toContain("site API key");
  });
});
