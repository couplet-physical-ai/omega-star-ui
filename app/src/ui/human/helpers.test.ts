import { describe, expect, it } from "vitest";
import { appWhere, bytes, collapseRepeats, displayName, emsSiteName, distinctCount, errorText, fileKind, historyTitle, humanError, isFuture, isProducerNote, keys, length, lengthUnit, liveColumns, machineLabel, mass, nameScenario, noteText, placeLabel, placeWords, recordTitle, relText, siteName, stockText, summarize, unitName, unitOf, unitsAndRuns, untitled, varyingColumns } from "./helpers";
import { statusWord } from "./vocab";

describe("errorText", () => {
  it("puts errors in people's words and keeps the raw bits for Details", () => {
    const nf = errorText({ status: 404, code: "not_found", message: "lot 01a0 not found", hint: "Resolve the identifier with GET /api/v1/resolve?q= first." }, { what: "this lot" });
    expect(nf).toMatchObject({ kind: "not_found", title: "This lot doesn't exist anymore", action: "search", detail: "404 · not_found · lot 01a0 not found" });
    expect(JSON.stringify(nf)).not.toContain("resolve?q");
    expect(errorText(new TypeError("Failed to fetch"))).toMatchObject({ kind: "network", title: "Couldn't reach Omega Star", action: "retry" });
    expect(errorText({ status: 401, code: "unauthorized", message: "x" })).toMatchObject({ kind: "auth", action: "sign-in" });
    expect(errorText({ status: 403, code: "forbidden", message: "x" }, { writing: true }).fix).toBe("Ask an Omega Star admin for write access.");
    expect(errorText({ status: 409, code: "conflict", message: "x" }).kind).toBe("conflict");
    expect(errorText({ status: 502, code: "error", message: "bad gateway" })).toMatchObject({ kind: "server", detail: "502 · bad gateway" });
    expect(errorText("boom")).toMatchObject({ kind: "unknown", detail: "boom" });
    expect(errorText(null).title).toBe("Something went wrong");
  });
});

describe("counting things, not rows", () => {
  const rows = [{ s: "a" }, { s: "a" }, { s: "b" }, { s: null }];
  it("counts distinct units and says how many runs", () => {
    expect(distinctCount(rows, (r) => r.s)).toBe(2);
    expect(unitsAndRuns(rows, (r) => r.s)).toBe("2 units (4 runs)");
    expect(unitsAndRuns([{ s: "a" }], (r) => r.s)).toBe("1 unit");
    expect(unitsAndRuns([], (r: { s: string }) => r.s, "commissioning")).toBe("No commissionings");
  });
  it("collapses repeats, newest first", () => {
    const g = collapseRepeats([{ k: "x", n: 3 }, { k: "y", n: 2 }, { k: "x", n: 1 }], (r) => r.k);
    expect(g.map((x) => [x.item.n, x.runs, x.earlier.map((e) => e.n)])).toEqual([[3, 2, [1]], [2, 1, []]]);
  });
  it("finds live and varying columns", () => {
    const t = [{ a: 1, b: null, c: "x" }, { a: 2, b: "", c: "x" }];
    expect(liveColumns(t, ["a", "b", "c"] as const)).toEqual(["a", "c"]);
    expect(varyingColumns(t, ["a", "b", "c"] as const)).toEqual(["a"]);
    expect(varyingColumns([{ a: 1 }, { a: 1 }], ["a"] as const)).toEqual([]);
    expect(liveColumns([], ["a"] as const)).toEqual(["a"]);
  });
});

describe("names, files, units", () => {
  it("gives typed placeholders and clean names", () => {
    expect(untitled("lot")).toBe("Unnamed lot");
    expect(untitled("purchase_order")).toBe("Draft request");
    expect(untitled(null)).toBe("Untitled");
    expect(displayName("Austin Nucleus (sim)")).toBe("Austin Nucleus");
    expect(displayName("Mideast 01 (simulated, sha256:abcd1234) [scenario x")).toBe("Mideast 01");
    expect(displayName({ name: "QR site (scenario p3-qr-sim)" })).toBe("QR site");
  });
  it("reads file sizes and kinds", () => {
    expect(bytes(512)).toBe("512 B");
    expect(bytes(1234567)).toBe("1.2 MB");
    expect(bytes(null)).toBe("");
    expect(fileKind("application/pdf")).toBe("PDF");
    expect(fileKind(null, "X04R1-P3-SIM-0096-sim-run.ndjson")).toBe("Log");
    expect(fileKind(null, "sim5-report.json")).toBe("Data (JSON)");
    expect(fileKind(null, "sim4-integrated-run.mp4")).toBe("Video");
  });
  it("puts lengths in one unit and masses in words", () => {
    expect(lengthUnit([2300, 1200, 800])).toBe("m");
    expect(length(800, "m")).toBe("0.8 m");
    expect(length(340)).toBe("34 cm");
    expect(length(-12)).toBe("−12 mm");
    expect(mass(0.85)).toBe("850 g");
    expect(mass(1200)).toBe("1.2 t");
  });
  it("flags negative stock", () => {
    expect(stockText(-3)).toEqual({ text: "−3 · Check count", tone: "warn", check: true });
    expect(stockText(0)).toMatchObject({ text: "No stock", check: false });
    expect(stockText(12.5, { unit: "m" }).text).toBe("12.5 m");
    expect(stockText(2, { noun: "case" }).text).toBe("2 cases");
  });
  it("puts a verb before a date and spots future dates", () => {
    const now = Date.parse("2026-10-16T12:00:00Z");
    expect(relText("edited", "2026-10-16T10:00:00Z", { now })).toBe("edited 2 h ago");
    expect(relText("edited", null)).toBe("");
    expect(isFuture("2026-12-07T05:00:00Z", now)).toBe(true);
    expect(isFuture("2026-10-16T11:00:00Z", now)).toBe(false);
  });
});

describe("historyTitle", () => {
  it("reads the unit log's raw titles", () => {
    expect(historyTitle("Status -> in_deployment")).toBe(`Now ${statusWord("serial", "in_deployment").label.toLowerCase()}`);
    expect(historyTitle("Checklist EMS-ENROLL pass")).toMatch(/^Check passed: /);
    expect(historyTitle("Station/ship pass")).toBe("Shipping station passed");
    expect(historyTitle("Station_cycle_time 73.737 s")).toBe("Station cycle time: 73.7 s");
    expect(historyTitle("Install X04R1-P3-SIM-0018-LENS-3")).toBe("Lens panel 3 fitted");
    expect(historyTitle("Move from X04R1-SIM-TRK-CT-03 to X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04 SIM-STAGE-X04R1-P3-SIM-0018")).toMatch(/^Moved from .+ to Middle East 01 laydown yard, bay Y-04$/);
    expect(historyTitle("Something else X04R1-P3-SIM-0018")).toBe("Something else P3 #0018");
    expect(historyTitle(null)).toBe("");
  });
});

describe("wiring status words", () => {
  it("names spec, source and EMS link states", () => {
    expect(statusWord("cable", "unresolved", "spec_status").label).toBe("Not chosen yet");
    expect(statusWord("cable", "engineering", "spec_status").label).toBe("Engineering spec");
    expect(statusWord("ems_link", "active").label).toBe("On EMS");
    expect(statusWord("ems_link", "false", "active").label).toBe("EMS link removed");
    expect(statusWord("connection", "terminated").label).toBe("Terminated");
    expect(statusWord("cable_connection", "measured", "source_status").label).toBe("Measured");
  });
});

describe("shell helpers", () => {
  it("formats shortcuts per platform, never mixed", () => {
    expect(keys("mod+shift+c", true)).toBe("⇧⌘C");
    expect(keys("mod+shift+c", false)).toBe("Ctrl+Shift+C");
    expect(keys("ctrl+shift+t", true)).toBe("⌃⇧T");
    expect(keys("mod+enter", false)).toBe("Ctrl+Enter");
  });
  it("gives a record title with its code and kind", () => {
    expect(recordTitle("lot", null)).toEqual({ title: "Unnamed lot", code: "", hint: "Lot" });
    const t = recordTitle("serial", { serial_no: "X04R1-P3-SIM-0094" });
    expect(t.code).toBe("X04R1-P3-SIM-0094");
    expect(t.title).toContain("0094");
    expect(humanError({ status: 404, code: "not_found", message: "gone" }, { what: "this canvas" })).toEqual({ title: "This canvas doesn't exist anymore", line: "It may have been removed or merged. Search for its code.", details: "404 · not_found · gone" });
  });
});

describe("notes", () => {
  it("reads producer notes in words and leaves people's notes alone", () => {
    expect(noteText("sim omega-demo/QRSIM-0001: QRS1-E280-6894-0001-00A1 consumed into P3-QRSIM-0001")).toEqual({ text: "Wiring harness for P3 #0001 used in P3 #0001", producer: true, scenario: "omega-demo/QRSIM-0001" });
    expect(noteText("simulated (omega-demo/QRSIM-0001); end-of-line test at ST-EOL-1")).toMatchObject({ text: "End-of-line test at station 1", producer: true, scenario: "omega-demo/QRSIM-0001" });
    expect(noteText("Dock count was short by two cases")).toEqual({ text: "Dock count was short by two cases", producer: false });
    expect(isProducerNote("simulated: technician tech_a built step 3")).toBe(true);
    expect(isProducerNote("Similar to last week")).toBe(false);
    expect(noteText(null).text).toBe("");
  });
});

describe("summarize", () => {
  it("never dumps JSON", () => {
    expect(summarize([1, 2, 3])).toBe("3 entries");
    expect(summarize([1])).toBe("1 entry");
    expect(summarize({ a: 1, b: 2 })).toBe("2 details");
    expect(summarize({})).toBe("");
    expect(summarize("x".repeat(100), 10)).toBe("xxxxxxxxx…");
    expect(summarize(true)).toBe("Yes");
  });
});

describe("placeLabel", () => {
  it("reads a place by its code, else its cleaned label", () => {
    expect(placeLabel("Simulated 20 ft container chassis (power block) X04R1-SIM-TRK-CT-03 (pool truck) (X04R1-SIM-TRK-CT-03)")).toBe("Container truck 03");
    expect(placeLabel("Mideast yard lane 4 (simulated) (X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04)")).toBe("Middle East 01 laydown yard, bay Y-04");
    expect(placeLabel("X04R1-MFG-SIM-ST-SHIP")).toBe("Shipping station");
    expect(placeLabel("Rack A8 (upper)")).toBe("Rack A8 (upper)");
    expect(placeLabel("Receiving dock (sim)")).toBe("Receiving dock");
    expect(placeLabel(null)).toBe("");
    expect(placeWords("X04R1-SITE-SIM-MIDEAST-01/B00-R0-C4")).toBe("Middle East 01 site, block 0, row 0, spot 4");
  });
});

describe("displayName tails", () => {
  it("drops simulated and scenario tails, and names a bare simulated record by its scenario", () => {
    expect(displayName("Mideast 01 (simulated site prep)")).toBe("Mideast 01");
    expect(displayName("Austin Lighthouse - Nucleus (mideast-deployment-sim/X04R1)")).toBe("Austin Lighthouse – Nucleus");
    expect(displayName("Simulated deployment (mideast-deployment-sim/X04R1)")).toBe("Middle East deployment");
    expect(displayName("Rack A8 (upper)")).toBe("Rack A8 (upper)");
    expect(displayName("Austin Nucleus (sim)")).toBe("Austin Nucleus");
    expect(nameScenario("Simulated deployment (mideast-deployment-sim/X04R1)")).toBe("mideast-deployment-sim/X04R1");
    expect(nameScenario("Rack A8 (upper)")).toBeNull();
  });
});

describe("home-glance helpers in the kit", () => {
  it("names sites, EMS ids, units, links and machines", () => {
    expect(siteName({ name: "Marfa West candidate parcel (simulated site prep)" })).toBe("Marfa West candidate parcel");
    expect(siteName({ name: "Simulated deployment (mideast-deployment-sim/X04R1)" })).toBe("Middle East deployment site");
    expect(siteName({ code: "X04R1-SITE-SIM-MIDEAST-01" })).toBe("Middle East 01 site");
    expect(emsSiteName("ems-1", [{ ems_site_id: "ems-1", name: "Austin Nucleus (sim)" }])).toBe("Austin Nucleus EMS");
    expect(emsSiteName("site-exodyne-local")).toBe("the local ExoDyne site EMS");
    expect(emsSiteName("whatever")).toBe("an unnamed site EMS");
    expect(unitName("X04R1-P3-SIM-0094")).toBe("P3 #0094");
    expect(unitName("P3-QRSIM-0001", { distinct: true })).toBe("P3 #0001 · QR rehearsal");
    expect(unitName("LIVE3-P3-SIM-0001", { distinct: true })).toBe("P3 #0001 · Live demo 3");
    expect(unitName("X04R1-P3-SIM-0001", { distinct: true })).toBe("P3 #0001 · Middle East");
    expect(unitName("not-a-serial")).toBe("not-a-serial");
    expect(appWhere("https://bingo.apps.exowatt.com/x")).toBe("Exowatt app");
    expect(appWhere("https://github.com/Exowatt-Labs")).toBe("GitHub");
    expect(appWhere("nope")).toBe("Link");
    expect(machineLabel({ name: "go2-1", description: "Unitree Go2 Pro robot dog (lower shelves), on loan" })).toBe("Go2 robot dog");
  });
});

describe("inv-inbound requests", () => {
  it("reads free-form sim notes, run-prefixed names and the unit a code is for", () => {
    expect(noteText("sim x04r1-p3-mfg: issued to the build at Bench 2")).toEqual({ text: "Issued to the build at Bench 2", producer: true, scenario: "x04r1-p3-mfg" });
    expect(noteText("sim x04r1-p3-mfg: received 2026-10-15T22:37:02Z at dock").text).not.toMatch(/2026-10-15T/);
    expect(displayName("X04R1 Shipping bay D7 (sim)")).toBe("Shipping bay D7");
    expect(displayName("P3 unit (sim)")).toBe("P3 unit");
    expect(unitOf("X04R1-E280-6894-005E-00A1")).toBe("P3 #0094");
    expect(unitOf("P3-QRSIM-0001")).toBe("P3 #0001");
    expect(unitOf("X04R1-P3-SIM-0094/harness")).toBe("P3 #0094");
    expect(unitOf("Bench 3")).toBe("");
  });
});
