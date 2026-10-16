import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectError, type Reply } from "../../omega/connect";
import { demo, demoTransport, localQrSvg } from "./demo";
import { advance, commissioned, explainSiteError, failedStep, newRun, nextStep, openItems, outcome, relayedResult, resetFrom, stepsFor, summary, type Deps, type Run, type Transport } from "./flow";
import { readProvisioningRow, listItems, checkSchema, readLinkSummary } from "./contract";
import { liveGaps, effectiveMode, locate, GEO_MS_WITH_DEFAULT } from "./runtime";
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

  it("warns when the PLC isn't online yet (no waiting) and doesn't call it commissioned", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0108"));
    expect(run.steps.enroll.status).toBe("warn");
    expect(run.linked?.checklist.find((c) => c.code === "EMS-ONLINE")?.status).toBe("pending");
    expect(run.steps.link.warnings).toContain("EMS-ONLINE is pending");
    expect(outcome(run)).toBe("warn");
    expect(commissioned(run)).toBe(false);
    expect(openItems(run).map((c) => c.code)).toEqual(["EMS-ONLINE"]);
    expect(run.steps.done.note).toMatch(/enrolled; the commissioning stays open until EMS-ONLINE passes/);
    expect(summary(run)).toMatchObject({ commissioned: false, openItems: ["EMS-ONLINE"] });
  });

  const waiting = (waitMs: number, pollMs = 1000) => deps(demoTransport, { online: { waitMs, pollMs }, sleep: async () => {} });

  it("waits for a slow PLC, enrolls again once it's online and completes the commissioning", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0108"), waiting(10_000));
    // "warn" only for the site's relay-block note, as on every unit but the clean sample.
    expect(outcome(run)).toBe("warn");
    expect(commissioned(run)).toBe(true);
    expect(run.steps.enroll.warnings).toEqual(["not assigned to a relay block"]);
    expect(run.steps.done.note).toMatch(/^P3-QRSIM-0108 is commissioned/);
    expect(run.result).toMatchObject({ connected: true, result: "unchanged" });
    // The step reports the first answer (created) and when it came online.
    expect(run.steps.enroll.facts.find((f) => f.label === "Result")?.value).toBe("created");
    expect(run.steps.enroll.facts.find((f) => f.label === "Connected")?.value).toMatch(/^yes, after/);
    expect(run.steps.enroll.note).toMatch(/^created · p3-p3-qrsim-0108 · online after/);
    expect(run.linked?.checklist.map((c) => `${c.code}:${c.status}`)).toEqual(["QR-SCAN:pass", "GPS-FIX:pass", "EMS-ENROLL:pass", "EMS-ONLINE:pass"]);
    // Two polls (offline, online) but only the one that answered is kept; the link carries the connected result.
    const site = run.exchanges.filter((x) => x.service === "site-ems").map((x) => `${x.method} ${x.path}`);
    expect(site).toEqual(["GET /api/v1/enrollments/capabilities", "POST /api/v1/enrollments", "GET /api/v1/enrollments/P3-QRSIM-0108", "POST /api/v1/enrollments"]);
    const link = run.exchanges.find((x) => x.path.endsWith("/enrolled"))!;
    expect(link.request).toMatchObject({ connected: true });
    expect(run.log.some((l) => /online after .* \(2 checks\)/.test(l.text))).toBe(true);
  });

  it("gives up after the wait, says what to do, and completes when run again from Enroll", async () => {
    const { run } = await runAll(qrOf("P3-QRSIM-0108"), waiting(1000));
    expect(outcome(run)).toBe("warn");
    expect(commissioned(run)).toBe(false);
    expect(run.steps.enroll.warnings.some((w) => /isn't online after 1 s.*run again from Enroll/.test(w))).toBe(true);
    expect(run.exchanges.filter((x) => x.path === "/api/v1/enrollments/P3-QRSIM-0108")).toHaveLength(1);
    const again = await advance(resetFrom(run, "enroll"), waiting(10_000), () => {});
    expect(outcome(again)).toBe("warn");
    expect(openItems(again)).toEqual([]);
    expect(commissioned(again)).toBe(true);
    expect(again.steps.scan.tries).toBe(1);
    expect(again.steps.enroll.tries).toBe(2);
  });

  it("stops waiting when the site says the enrollment is gone", async () => {
    const t: Transport = {
      mode: "demo",
      call: async (service, method, path, body) => {
        if (method === "GET" && path.startsWith("/api/v1/enrollments/P3"))
          throw new ConnectError({ status: 404, code: "not_found", message: "Unknown enrollment: P3-QRSIM-0108", hint: "Enroll it first." });
        return demoTransport.call(service, method, path, body);
      },
    };
    const { run } = await runAll(qrOf("P3-QRSIM-0108"), deps(t, { online: { waitMs: 10_000, pollMs: 1000 }, sleep: async () => {} }));
    expect(failedStep(run)).toBe("enroll");
    expect(run.steps.enroll.error).toMatchObject({ status: 404, message: "Unknown enrollment: P3-QRSIM-0108" });
    expect(run.exchanges.some((x) => x.path.endsWith("/enrolled"))).toBe(false);
  });

  it("polls through a blip while waiting", async () => {
    let blips = 1;
    const t: Transport = {
      mode: "demo",
      call: async (service, method, path, body) => {
        if (method === "GET" && path.startsWith("/api/v1/enrollments/P3") && blips-- > 0)
          throw new ConnectError({ status: 0, code: "timeout", message: "the site EMS didn't answer in time" });
        return demoTransport.call(service, method, path, body);
      },
    };
    const { run } = await runAll(qrOf("P3-QRSIM-0108"), deps(t, { online: { waitMs: 10_000, pollMs: 1000 }, sleep: async () => {} }));
    expect(commissioned(run)).toBe(true);
    expect(run.result?.connected).toBe(true);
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

describe("Sites data (live paging)", () => {
  it("follows next_cursor so units past the first page (a site full of retired soak rows) still show", async () => {
    const calls: string[] = [];
    const row = (n: number, status: string) => ({ id: `p${n}`, serial_id: `s${n}`, serial_no: `P3-QRSIM-${String(n).padStart(4, "0")}`, site_id: "site", host: `h${n}`, port: 4840, status });
    const t: Transport = {
      mode: "live",
      call: async (_s, _m, path) => {
        calls.push(path);
        const reply = (body: unknown): Reply => ({ status: 200, body, contentType: "application/json", ms: 1 });
        if (path.startsWith("/api/v1/functional-locations")) return reply({ items: [], next_cursor: null });
        const cursor = new URLSearchParams(path.split("?")[1]).get("cursor");
        if (!cursor) return reply({ items: [row(1, "retired"), row(2, "retired")], next_cursor: "c2" });
        if (cursor === "c2") return reply({ items: [row(3, "retired")], next_cursor: "c3" });
        return reply({ items: [row(12, "enrolled")], next_cursor: null });
      },
    };
    const { loadProvisionings } = await import("./sitesData");
    const rows = await loadProvisionings(t, "site", { status: "enrolled" });
    expect(rows.map((r) => `${r.serial}:${r.status}`)).toEqual(["P3-QRSIM-0001:retired", "P3-QRSIM-0002:retired", "P3-QRSIM-0003:retired", "P3-QRSIM-0012:enrolled"]);
    const pages = calls.filter((c) => c.startsWith("/api/v1/provisionings"));
    expect(pages).toHaveLength(3);
    expect(pages.every((p) => /site_id=site/.test(p) && /status=enrolled/.test(p) && /limit=200/.test(p))).toBe(true);
    expect(pages[1]).toMatch(/cursor=c2/);
    expect(pages[2]).toMatch(/cursor=c3/);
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
    // The serial id joins a row to the mirror (Sites' derived Operating).
    expect(rows.every((r) => /^[0-9a-f-]{36}$/.test(r!.serialId ?? ""))).toBe(true);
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
    expect(liveGaps(DEFAULT_SETTINGS)).toEqual(expect.arrayContaining(["the desktop app", "Omegastar sign-in or key", "site-EMS URL"]));
    const forced = { ...DEFAULT_SETTINGS, commission: { ...DEFAULT_SETTINGS.commission, mode: "live" as const } };
    expect(effectiveMode(forced)).toBe("live");
    const apiKey = { ...DEFAULT_SETTINGS, siteEms: { ...DEFAULT_SETTINGS.siteEms, auth: "apiKey" as const } };
    expect(liveGaps(apiKey)).toContain("site API key");
  });
});

describe("locate", () => {
  it("waits only briefly for location services that never answer when Settings has a default position", async () => {
    const geo = { getCurrentPosition: vi.fn() }; // never calls back, as in the macOS desktop webview
    Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
    vi.useFakeTimers();
    try {
      const s = structuredClone(DEFAULT_SETTINGS);
      s.commission.gps = { lat: 30.2672, lon: -97.7431 };
      let done: Awaited<ReturnType<typeof locate>> | null = null;
      void locate(newRun("exowatt://p3-v0-5-1-20261015-P3-QRSIM-0012", "live"), s).then((r) => (done = r));
      await vi.advanceTimersByTimeAsync(GEO_MS_WITH_DEFAULT + 600);
      expect(done).toMatchObject({ fix: { lat: 30.2672, lon: -97.7431, source: "manual" }, note: "the default position in Settings" });
      expect(geo.getCurrentPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ timeout: GEO_MS_WITH_DEFAULT }));
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, "geolocation");
    }
  });
});

describe("commissioning flow through the site relay (a browser)", () => {
  // The page reaches Omegastar only; the relay (here: the test's sleep) enrolls at the site and posts /enrolled.
  const browser: Transport = {
    mode: "demo",
    call: (service, method, path, body) =>
      service === "site-ems" ? Promise.reject(new ConnectError({ code: "needs_desktop", message: "no site EMS from a browser" })) : demoTransport.call(service, method, path, body),
  };
  const relayOnce = (qr: string) => {
    let done = false;
    return async () => {
      if (done) return;
      done = true;
      const doc = (await demoTransport.call("omegastar", "GET", `/api/v1/p3/resolve?qr=${encodeURIComponent(qr)}`)).body as { provisioning: { omegastar_provisioning_id: string } };
      const result = (await demoTransport.call("site-ems", "POST", "/api/v1/enrollments", doc)).body;
      await demoTransport.call("omegastar", "POST", `/api/v1/provisionings/${doc.provisioning.omegastar_provisioning_id}/enrolled`, result);
    };
  };

  it("records the scan, waits for the relay, then reads the link back without calling the site", async () => {
    const qr = "exowatt://p3-v0-5-1-20261015-P3-SIM-0101";
    const d = deps(browser, { relay: { waitMs: 60_000, pollMs: 1 }, sleep: relayOnce(qr) });
    const run = await advance(newRun(qr, "demo", new Date(), true), d, () => {});
    expect(run.relay).toBe(true);
    expect(outcome(run)).toBe("done");
    expect(commissioned(run)).toBe(true);
    expect(run.result).toMatchObject({ ems_system_id: "p3-p3-sim-0101", connected: true });
    expect(run.linked?.checklist.map((c) => `${c.code}:${c.status}`)).toEqual(["QR-SCAN:pass", "GPS-FIX:pass", "EMS-ENROLL:pass", "EMS-ONLINE:pass"]);
    const calls = run.exchanges.map((x) => `${x.service} ${x.method} ${x.path.split("?")[0]}`);
    expect(calls.filter((c) => c.startsWith("site-ems"))).toEqual([]);
    expect(calls.filter((c) => c.endsWith("/enrolled"))).toEqual([]);
    expect(calls).toContainEqual(expect.stringMatching(/^omegastar POST \/api\/v1\/provisionings\/.+\/scan$/));
  });

  it("fails the enroll step with a retry hint when the relay never comes", async () => {
    const d = deps(browser, { relay: { waitMs: 0, pollMs: 1 }, sleep: async () => {} });
    const run = await advance(newRun(qrOf("P3-SIM-0101"), "demo", new Date(), true), d, () => {});
    expect(failedStep(run)).toBe("enroll");
    expect(run.steps.enroll.error).toMatchObject({ code: "relay_pending" });
    expect(run.steps.scan.status).toBe("ok");
  });

  it("reads only an enrolled provisioning's result, and labels the relayed steps", () => {
    const res = { schema: "exowatt.p3-enrollment-result/v1", result: "created", serial_no: "S", ems_site_id: "x", ems_system_id: "y", connected: true };
    expect(relayedResult({ status: "scanned", last_result: res })).toBeNull();
    expect(relayedResult({ status: "enrolled", last_result: null })).toBeNull();
    expect(relayedResult({ status: "enrolled", last_result: { schema: "nope" } })).toBeNull();
    expect(relayedResult({ status: "enrolled", last_result: res })).toMatchObject({ ems_system_id: "y", connected: true });
    expect(stepsFor(true).find((s) => s.id === "enroll")?.where).toBe("Site relay");
    expect(stepsFor(false).find((s) => s.id === "enroll")?.where).toBe("Site EMS");
  });
});
