import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend, type QueryParams } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import JourneyPage from "./JourneyPage";
import fixture from "./journey.fixture.json";
import rich from "./journey.p3-0007.fixture.json";
import { trackingRow } from "../transit/testRows";
import { forgetServer } from "./journey/data";
import type { JourneyUnitPage } from "./journey/types";

let answers: Record<string, unknown>;
let asked: { path: string; q?: QueryParams }[];
/** Answers by path, or by `path?key=value` for the first query key that matches. */
function boot() {
  const fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  fake.onQuery = (path: string, q?: QueryParams) => {
    asked.push({ path, q });
    const keyed = Object.entries(q ?? {}).map(([k, v]) => `${path}?${k}=${String(v)}`).find((k) => k in answers);
    const a = answers[keyed ?? path];
    if (a instanceof Error) throw a;
    return typeof a === "function" ? (a as (q?: QueryParams) => unknown)(q) : (a ?? { items: [], next_cursor: null });
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-j", page: { kind: "mfg.journey", params }, title: "P3 journey", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "manufacturing", name: "Manufacturing", icon: "factory", color: "red", lifecycle: "02", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const VIEW = { section: "", unit: "", tl: "", tlsub: "", tlall: "" };
const row = (serial_no: string, over: Partial<JourneyUnitPage["items"][number]> = {}) => ({
  serial_id: `id-${serial_no}`, serial_no, part_number: "X04R1-SIM-P3", part_name: "P3 unit (simulated line)", status: "installed", journey_status: "installed",
  simulated: true, scenario: "mideast-deployment-sim/X04R1", site_id: "s1", site_code: "X04R1-SITE-SIM-MIDEAST-01", site_name: "Simulated deployment (Mideast)",
  slot_code: "B00-R0-C0", place: null, last_at: "2026-10-15T12:43:07Z", ...over,
});

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  answers = {};
  asked = [];
  forgetServer();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("mfg.journey — one unit", () => {
  it("leads with a human title, one sentence, key facts and the next step; the picker folds to Change unit", async () => {
    boot();
    answers["/serials/P3-SIM-0001/journey"] = fixture;
    const p = props({ serial: "P3-SIM-0001" });
    render(<JourneyPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("P3 #0001");
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("P3 #0001 · journey"));
    screen.getByText("Simulated");
    expect(screen.getAllByText("P3-SIM-0001").length).toBeGreaterThan(0);
    screen.getByText("On the way, since Sep 1, 2026.");
    screen.getByRole("button", { name: /Change unit/ });
    expect(screen.queryByRole("heading", { name: "P3 units" })).toBeNull();
    const rail = screen.getByRole("list", { name: "Journey stages" });
    const stages = within(rail).getAllByRole("listitem");
    expect(stages.map((s) => s.className.split(" ")[1])).toEqual(["done", "done", "done", "done", "done", "current", "pending", "pending", "pending"]);
    expect(stages[5].getAttribute("aria-current")).toBe("step");
    within(stages[4]).getByText("Outbound flatbed");
    expect(within(stages[7]).queryByText(/\d/)).toBeNull();
  });

  it("says where it is on the road once, with the bill of lading as a chip and the live track", async () => {
    boot();
    const tracking = trackingRow({ shipment: { reference: "BOL-SIM-0001" } });
    answers["/serials/P3-SIM-0001/journey"] = { ...fixture, in_transit: { ...fixture.in_transit, tracking } };
    const p = props({ serial: "P3-SIM-0001" });
    render(<JourneyPage {...p} />);
    await screen.findByText(/On the road since/);
    const road = within(screen.getAllByRole("status").find((s) => /On the road/.test(s.textContent ?? ""))!);
    road.getByText(/On the road since Sep 1 on Outbound flatbed/);
    road.getByRole("button", { name: /BOL-SIM-0001/ });
    const card = within(screen.getByLabelText("Tracking"));
    card.getByText("30 min late");
    // Words, not coordinates or method codes (Transit's helpers).
    expect(screen.getByLabelText("Tracking").textContent).not.toMatch(/30\.29|-100\.88|gps_pace|simulated/);
    card.getByText(/^Arrives /);
    fireEvent.click(card.getByRole("button", { name: "Open in Transit" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.transit", params: { shipment: tracking.shipment.id } });
    fireEvent.click(screen.getByRole("button", { name: "Follow it live" }));
    expect(p.open).toHaveBeenLastCalledWith({ kind: "deploy.transit", params: { shipment: tracking.shipment.id } });
  });

  it("says there is no live GPS yet, and stays quiet on servers without tracking", async () => {
    boot();
    answers["/serials/P3-SIM-0001/journey"] = { ...fixture, in_transit: { ...fixture.in_transit, tracking: null } };
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByText("No live GPS for this shipment yet.");
    cleanup();
    clearQueries();
    answers["/serials/P3-SIM-0001/journey"] = fixture;
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/No live GPS/)).toBeNull();
    expect(screen.queryByLabelText("Tracking")).toBeNull();
  });

  it("a missing serial says so and offers the closest P3s (near misses only)", async () => {
    boot();
    const near = "X04R1-P3-SIM-007";
    answers[`/serials/${near}/journey`] = new OsError("not found", 404, "not_found");
    answers["/resolve"] = { outcome: "ambiguous", candidates: [{ kind: "serial", id: "a", code: "X04R1-P3-SIM-0007", title: "" }, { kind: "serial", id: "b", code: "X04R1-P3-SIM-0007-BB", title: "" }] };
    const p = props({ serial: near });
    render(<JourneyPage {...p} />);
    await screen.findByText(/We couldn’t find a P3 called “X04R1-P3-SIM-007”/);
    fireEvent.click(await screen.findByRole("button", { name: /^P3 #0007/ }));
    expect(p.setParams).toHaveBeenCalledWith({ serial: "X04R1-P3-SIM-0007", ...VIEW });
    expect(screen.queryByText("X04R1-P3-SIM-0007-BB")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Browse all P3 units" }));
    expect(p.setParams).toHaveBeenLastCalledWith({ serial: "", ...VIEW });
  });

  it("an unrelated miss suggests nothing", async () => {
    boot();
    answers["/serials/NOPE-0000/journey"] = new OsError("not found", 404, "not_found");
    answers["/resolve"] = { outcome: "none", candidates: [{ kind: "serial", id: "a", code: "P3-QRSIM-0008", title: "" }] };
    render(<JourneyPage {...props({ serial: "NOPE-0000" })} />);
    await screen.findByText(/We couldn’t find a P3 called “NOPE-0000”/);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Did you mean/)).toBeNull();
  });

  it("a failed read offers Retry and reads again", async () => {
    boot();
    let fail = true;
    answers["/serials/P3-SIM-0001/journey"] = () => {
      if (fail) throw new OsError("upstream", 502, "bad_gateway");
      return fixture;
    };
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    fail = false;
    fireEvent.click(retry);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("P3 #0001");
  });

  it("P3-SIM-0007: one parts tree, units with their steps, people, measurements, the site and a sentence timeline", async () => {
    boot();
    answers["/serials/P3-SIM-0007/journey"] = rich;
    const p = props({ serial: "P3-SIM-0007" });
    render(<JourneyPage {...p} />);
    await screen.findByRole("heading", { level: 1 });
    const rail = screen.getByRole("list", { name: "Journey stages" });
    expect(within(rail).getAllByRole("listitem").map((s) => s.className.split(" ")[1])).toEqual([...Array(8).fill("done"), "current"]);
    // Parts: one tree, plain names, lots as short chips; no BOM table up front.
    const tree = within(screen.getByRole("list", { name: "Parts, as built" }));
    expect(tree.getAllByRole("button", { name: /^Lot / }).length).toBe(6);
    expect(screen.getByText("11 of 11 fitted", { selector: ".jr-sum" })).toBeTruthy();
    expect(tree.queryByText(/E280-6894/)).toBeNull();
    // How it was built: the P3 open, sub-units folded; a lens panel says when it was fitted.
    const build = within(document.getElementById("jr-build")!);
    build.getByText("The P3");
    build.getByText("Black box");
    expect(build.getAllByText(/^Fitted to the P3 on Sep 1/).length).toBeGreaterThan(0);
    // People and measurements in words.
    within(document.getElementById("jr-people")!).getByText("Technician A", { selector: ".jr-person-name" });
    expect(screen.queryByText("station_cycle_time")).toBeNull();
    // The site: name, slot in words, commissioning summary, EMS.
    const site = within(document.getElementById("jr-site")!);
    site.getByText(/checks passed/);
    site.getByText("Linked to the site EMS");
    expect(site.getByText("Slot").nextElementSibling?.textContent).toMatch(/^Block 0, row 0, spot 7/);
    // Timeline: sentences by day, milestones first, raw titles behind Details.
    const tl = within(document.getElementById("jr-timeline")!);
    tl.getByText(/^Times in (?!UTC · simulated)/); // this run was recorded as it ran: its times are real
    const said = [...document.querySelectorAll("#jr-timeline .jr-ev-text")].map((e) => e.textContent ?? "");
    expect(said.length).toBeGreaterThan(5);
    expect(said.filter((t) => /→|_/.test(t))).toEqual([]);
    tl.getByText(/^Show all \d+ events$/);
    fireEvent.click(tl.getByRole("button", { name: /Site/ }));
    expect(p.setParams).toHaveBeenCalledWith({ tl: "site" });
    fireEvent.click(tl.getByRole("checkbox", { name: "Include sub-units" }));
    expect(p.setParams).toHaveBeenCalledWith({ tlsub: "1" });
  });

  it("the timeline view comes from the tab's params (filter, sub-units, every event)", async () => {
    boot();
    answers["/serials/P3-SIM-0007/journey"] = rich;
    render(<JourneyPage {...props({ serial: "P3-SIM-0007", tl: "steps", tlsub: "1" })} />);
    await screen.findByRole("heading", { level: 1 });
    const tl = within(document.getElementById("jr-timeline")!);
    expect(tl.getByRole("button", { name: /Steps/ }).getAttribute("aria-pressed")).toBe("true");
    expect((tl.getByRole("checkbox", { name: "Include sub-units" }) as HTMLInputElement).checked).toBe(true);
    expect(tl.queryByText(/^Show all/)).toBeNull();
    expect(tl.getAllByText(/^Harness sub-assembly — /).length).toBeGreaterThan(0);
  });

  it("empty BOM lines on a built unit are Missing and the next step; while building they are still to come", async () => {
    boot();
    const lens = { depth: 1, serial_id: "l1", serial_no: "P3-SIM-0001-LENS-1", part_number: "L", part_name: "Lens", status: "planned", role: "lens_panel", parent_serial_no: "P3-SIM-0001", installed_at: "2026-09-01T08:07:00Z" };
    const bom = [{ level: 1, parent_serial_no: "P3-SIM-0001", find_number: "20", part_number: "L", part_name: "Lens", uom: "ea", qty_expected: 3, qty_filled: 1, state: "partial",
      fills: [{ kind: "serial", code: "P3-SIM-0001-LENS-1", at: "2026-09-01T08:07:00Z", by: "Bridge gantry" }] },
    { level: 1, parent_serial_no: "P3-SIM-0001", find_number: "10", part_number: "PCU", part_name: "PCU", uom: "ea", qty_expected: 1, qty_filled: 0, state: "missing", fills: [] }];
    const j = { ...fixture, journey_status: "tested", in_transit: null, units: [...fixture.units.filter((u) => u.role !== "lens_panel"), lens], bom, timeline: [] };
    answers["/serials/P3-SIM-0001/journey"] = j;
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByText("0 of 2 fitted", { selector: ".jr-sum" });
    let tree = within(screen.getByRole("list", { name: "Parts, as built" }));
    tree.getByText("Lens panel 1");
    tree.getByText("Missing · 1 of 3");
    tree.getByText("Missing");
    screen.getByText("2 parts missing from the BOM — check before it ships.");
    // While it's being built, an empty line is still to come.
    cleanup();
    clearQueries();
    answers["/serials/P3-SIM-0001/journey"] = { ...j, journey_status: "in_build" };
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByText("Being built — 2 parts still to fit.");
    tree = within(screen.getByRole("list", { name: "Parts, as built" }));
    tree.getByText("Not fitted yet · 1 of 3");
    expect(tree.queryByText(/^Missing/)).toBeNull();
  });
});

describe("mfg.journey — the P3 list", () => {
  it("lists every P3 with where it is and its stage; chips carry true counts; a row opens the journey", async () => {
    boot();
    answers["/journeys"] = {
      items: [row("X04R1-P3-SIM-0001"), row("X04R1-P3-SIM-0098", { journey_status: "in_build", status: "in_build", site_code: null, site_name: null, slot_code: null, site_id: null })],
      next_cursor: "c1", total: 123, counts: [{ status: "installed", count: 22 }, { status: "in_build", count: 1 }, { status: "tested", count: 100 }],
    } satisfies JourneyUnitPage;
    const p = props();
    render(<JourneyPage {...p} />);
    await screen.findByRole("heading", { level: 1, name: "P3 units" });
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("P3 units"));
    await screen.findByText("Middle East 01 site · Block 0, row 0, spot 0");
    screen.getByText("Factory");
    const chips = within(screen.getByRole("group", { name: "Stage" }));
    expect(chips.getByRole("button", { name: /^All/ }).textContent).toContain("123");
    expect(chips.getByRole("button", { name: /^Installed/ }).textContent).toContain("22");
    expect(chips.getByRole("button", { name: /^Planned/ }).textContent).toContain("0");
    screen.getByText("Showing 2 of 123");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(asked.some((a) => a.path === "/journeys" && a.q?.cursor === "c1")).toBe(true));
    fireEvent.click(screen.getAllByRole("button", { name: "P3 #0098" })[0]);
    expect(p.setParams).toHaveBeenCalledWith({ serial: "X04R1-P3-SIM-0098", ...VIEW });
    fireEvent.click(chips.getByRole("button", { name: /^Installed/ }));
    expect(p.setParams).toHaveBeenCalledWith({ stage: "installed" });
  });

  it("an older server without /journeys: P3 parts' serials only (never sub-units), counts as lower bounds when cut", async () => {
    boot();
    answers["/journeys"] = new OsError("no route", 404, "not_found");
    answers["/parts"] = { items: [{ id: "p3", part_number: "X04R1-SIM-P3", name: "P3 unit (simulated line)", attrs: { unit_kind: "p3" } }, { id: "bb", part_number: "X04R1-SIM-BB", name: "Black box", attrs: {} }], next_cursor: null };
    answers["/serials?part_id=p3"] = { items: [{ id: "s1", serial_no: "X04R1-P3-SIM-0002", status: "shipped", attrs: {}, updated_at: "2026-10-15T12:00:00Z" }, { id: "s0", serial_no: "X04R1-P3-SIM-0001", status: "tested", attrs: {}, updated_at: "2026-10-15T12:00:00Z" }], next_cursor: null };
    answers["/serials?part_id=bb"] = { items: [{ id: "x", serial_no: "X04R1-P3-SIM-0001-BB", status: "built", attrs: {}, updated_at: "" }], next_cursor: null };
    render(<JourneyPage {...props()} />);
    await screen.findByText("Showing 2 of 2");
    expect(screen.queryByText("X04R1-P3-SIM-0001-BB")).toBeNull();
    const chips = within(screen.getByRole("group", { name: "Stage" }));
    expect(chips.getByRole("button", { name: /^In transit/ }).textContent).toContain("1");
    screen.getByText("On the road");
  });

  it("an empty list, an empty stage and a failed read each say so", async () => {
    boot();
    answers["/journeys"] = { items: [], next_cursor: null, total: 0, counts: [] };
    render(<JourneyPage {...props()} />);
    await screen.findByText("No P3 units yet.");
    cleanup();
    clearQueries();
    render(<JourneyPage {...props({ stage: "operating" })} />);
    await screen.findByText("No units at this stage.");
    cleanup();
    clearQueries();
    answers["/journeys"] = new OsError("upstream", 502, "bad_gateway");
    render(<JourneyPage {...props()} />);
    await screen.findByRole("button", { name: "Retry" });
  });
});
