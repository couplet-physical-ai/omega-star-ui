import { beforeEach, describe, expect, it } from "vitest";
import { demo, demoTransport } from "./demo";
import { advance, newRun, type Deps, type Run, type StepError } from "./flow";
import { activity, builtOn, checklistWords, milestones, noLocation, outcomeWords, problemFor, problemOf, runLede, runPill, runStages, slotName, unitName } from "./words";

const fix = { lat: 30.26731, lon: -97.74296, accuracy_m: 5, captured_at: "2026-10-15T14:02:11Z", source: "manual" as const };
const deps = (over: Partial<Deps> = {}): Deps => ({
  transport: demoTransport,
  locate: async () => ({ fix, note: "test" }),
  operator: "farce@exowatt.com",
  device: { kind: "desktop", id: "desktop-test", app: "omega-star/0.1.0" },
  ...over,
});
const run = (qr: string, d = deps(), single = false) => advance(newRun(qr, "demo"), d, () => {}, { single });
const err = (status: number, code: string, message = "x", hint = ""): StepError => ({ status, code, message, hint });

beforeEach(() => {
  localStorage.clear();
  demo.setLatency(0);
  demo.reset();
});

describe("names", () => {
  it("calls a unit by what it is", () => {
    expect(unitName("X04R1-QR-P3-0001")).toBe("P3 #0001");
    expect(unitName(undefined)).toBe("This unit");
    expect(slotName("P3-QR-01")).toBe("Slot 1");
    expect(builtOn("2026-10-16")).toBe("Oct 16, 2026");
  });
});

describe("a run in four milestones", () => {
  it("reads a finished run as four done milestones, with a plain activity list", async () => {
    const r = await run("exowatt://p3-v0-5-1-20261015-P3-SIM-0101");
    expect(milestones(r).map((m) => `${m.title}:${m.status}`)).toEqual(["Read label:ok", "Find its slot:ok", "Register the scan:ok", "Bring online:ok"]);
    expect(runPill(r, false)).toMatchObject({ label: "Commissioned", tone: "ok" });
    expect(runPill(r, false, true).label).toBe("Online");
    const lines = activity(r).map((a) => a.text);
    expect(lines[0]).toBe("Label read: P3 #0101, built Oct 15, 2026");
    expect(lines.join("\n")).not.toMatch(/GET|POST|\/api\/|\d+ ms/);
    expect(lines).toContain("Checklist updated: 4 of 4 checks passed");
  });

  it("says what a paused run waits for", async () => {
    const r = await run("exowatt://p3-v0-5-1-20261015-P3-SIM-0101", deps(), true);
    expect(runPill(r, false).label).toBe("Paused — next: find its slot");
    expect(milestones(r)[1].status).toBe("idle");
  });

  it("puts a missing location in one warning line with its consequence", async () => {
    const r = await run("exowatt://p3-v0-5-1-20261015-P3-QRSIM-0102", deps({ locate: async () => ({ fix: null, note: "No position" }) }));
    expect(milestones(r)[1]).toMatchObject({ status: "warn", detail: expect.stringMatching(/no location$/) });
    const warn = activity(r).filter((a) => a.tone === "warn" && a.step === "locate");
    expect(warn).toHaveLength(1);
    expect(warn[0].text).toBe("No location recorded");
    expect(noLocation(false)).toMatch(/^No location\. Commissioning can't finish without one: allow Location, or set one in Settings/);
    // Each browser gets its own steps (R3 P1-8).
    const ipad = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";
    expect(noLocation(true, ipad)).toMatch(/aA › Website Settings › Location/);
    expect(noLocation(true, chrome)).toMatch(/site-info icon left of the address › Location/);
    expect(noLocation(true, chrome)).not.toMatch(/aA/);
  });

  it("turns an unplanned unit into a person's sentence and a scan, not a retry", async () => {
    const r: Run = await run("exowatt://p3-v0-5-1-20261016-X04R1-QR-P3-9999");
    const p = problemFor(r)!;
    expect(p).toMatchObject({ title: "P3 #9999 isn't planned at any site", action: "scan-again", retryable: false });
    expect(p.fix).not.toMatch(/POST|\/api\//);
    expect(runPill(r, false)).toMatchObject({ label: "Stopped: not planned in Omega Star", tone: "bad" });
    expect(runLede(r, false)).toBe("P3 #9999 isn't planned at any site");
    expect(milestones(r)[1].detail).toBe("Not planned in Omega Star");
  });
});

describe("errors", () => {
  it("never shows API recipes or retired demo mode on the card", () => {
    const hinted = problemOf("resolve", err(404, "not_found", "No serial", "register the unit with POST /api/v1/serials {serial_no}"));
    expect(`${hinted.title} ${hinted.fix}`).not.toMatch(/POST|api/);
    expect(hinted.detail).not.toMatch(/POST|\/api\//);
    expect(hinted.detail).toMatch(/^404 · not_found\nNo serial$/);
    expect(problemOf("scan", err(409, "qr_mismatch", "x", "Check the label")).detail).toMatch(/Check the label$/);
    const browser = problemOf("resolve", err(0, "needs_desktop", "Live calls need the desktop app", "In a browser, use demo mode (Settings › Connections › Mode)"));
    expect(browser).toMatchObject({ title: "This browser can't reach Omega Star", action: "open-web" });
    expect(browser.detail).not.toMatch(/demo mode/);
  });

  it("offers a retry only where one can work", () => {
    expect(problemOf("enroll", err(0, "relay_pending")).action).toBe("keep-waiting");
    expect(problemOf("resolve", err(0, "timeout")).retryable).toBe(true);
    expect(problemOf("scan", err(503, "server_error")).retryable).toBe(true);
    expect(problemOf("resolve", err(409, "qr_mismatch")).retryable).toBe(false);
    expect(problemOf("enroll", err(0, "wrong_site")).action).toBe("open-sites");
    expect(problemOf("resolve", err(401, "unauthorized"), { web: true }).action).toBe("sign-in");
    expect(problemOf("resolve", err(0, "not_data")).title).toBe("Omega Star answered with a web page instead of data");
    expect(problemOf("scan", err(0, "interrupted")).action).toBe("continue");
  });

  it("names history outcomes and checklist items in words", () => {
    expect(outcomeWords({ outcome: "failed", failedStep: "resolve", error: err(404, "not_found") }).label).toBe("Not planned in Omega Star");
    expect(outcomeWords({ outcome: "warn", failedStep: null, openItems: ["EMS-ONLINE"] }).label).toBe("Waiting to come online");
    expect(checklistWords([{ code: "EMS-ONLINE", status: "pending" }])[0]).toMatchObject({ name: "Online in EMS", label: "Not checked" });
  });
});

describe("the stepper: Scan → Find slot → Add to site → Online", () => {
  const qr = (serial: string) => `exowatt://p3-v0-5-1-20261015-${serial}`;
  const states = (stages: ReturnType<typeof runStages>) => stages.map((s) => `${s.key}:${s.state}`);

  it("is ready to scan with no run", () => {
    const s = runStages(null);
    expect(states(s)).toEqual(["scan:current", "locate:upcoming", "enroll:upcoming", "online:upcoming"]);
    expect(s[0].note).toBe("Ready");
    expect(s.map((x) => x.label)).toEqual(["Scan", "Find slot", "Add to site", "Online"]);
  });

  it("reads a clean run as four done stages, Online once the unit operates", async () => {
    const r = await run(qr("P3-SIM-0101"));
    expect(states(runStages(r))).toEqual(["scan:done", "locate:done", "enroll:done", "online:done"]);
    expect(runStages(r).map((s) => s.note)).toEqual(["P3 #0101", slotName(r.resolved?.deployment.slot_code), "Added", "Commissioned"]);
    expect(runStages(r, { operating: true })[3].note).toBe("Online");
  });

  it("marks the stage that failed and leaves the rest upcoming", async () => {
    const r = await run(qr("P3-QRSIM-0104"));
    expect(states(runStages(r))).toEqual(["scan:done", "locate:done", "enroll:problem", "online:upcoming"]);
    const nf = await run(qr("P3-NOPE-9999"));
    expect(states(runStages(nf))).toEqual(["scan:done", "locate:problem", "enroll:upcoming", "online:upcoming"]);
  });

  it("keeps Online current while the site can't read the unit yet", async () => {
    const r = await run(qr("P3-QRSIM-0108"));
    const s = runStages(r);
    expect(s[3]).toMatchObject({ state: "current", note: "Not online yet" });
  });

  it("stops at the step a paused run is on", async () => {
    const r = await run(qr("P3-SIM-0101"), deps(), true);
    expect(states(runStages(r))[0]).toBe("scan:done");
    expect(runStages(r).filter((s) => s.state === "current")).toHaveLength(1);
  });
});
