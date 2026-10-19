import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend, type Commissioning, type FunctionalLocation } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import type { PageProps } from "../types";
import { ada, installed, item, link, site, STAMP } from "../ops/testRows";
const outside = vi.hoisted(() => vi.fn());
vi.mock("../../shell/external", () => ({ openOutside: outside }));
import TimelinePage, { planRequest } from "./TimelinePage";

let fake: FakeData;
const comm: Commissioning = {
  ...STAMP, id: "c1", serial_id: "ser-1", site_id: "s1", functional_location_id: null, ems_link_id: null, checklist: [], status: "complete",
  completed_at: "2026-10-05T00:00:00Z", created_at: "2026-10-01T00:00:00Z",
};

function props(params: Record<string, string> = {}): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "deploy.timeline", params }, title: "Deployment timeline", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deploy", name: "Deploy", icon: "rocket", color: "blue", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

function boot(extra: Record<string, unknown[]> = {}) {
  mirror.dispose();
  clearQueries();
  fake = fakeData({
    status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }),
    mirror: {
      seq: 1,
      entities: {
        sites: [site("s1", "SITE-A"), site("s2", "SITE-B")],
        commissionings: [comm],
        tuesday_links: [link("l1", "site", "s1", item(9, { title: "Grid tie-in", end_date: "2020-02-01", owner_email: ada.email }))],
        people: [ada],
        ...extra,
      },
    },
  });
  fake.onQuery = (path) => {
    if (path === "/tuesday/status") return { enabled: true, identity: "delegated" };
    throw new OsError("no route", 404);
  };
  setDataBackend(fake);
}

beforeEach(() => {
  outside.mockReset();
  boot();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("TimelinePage · stages (the default)", () => {
  it("leads with the unit strip, then one group per site; a late site opens itself", async () => {
    render(<TimelinePage {...props()} />);
    expect(await screen.findByRole("heading", { level: 1, name: /Timeline/ })).toBeTruthy();
    // header: one late badge, no lede or summary sentence
    expect(screen.getByText("late").closest(".f-badge")?.textContent).toBe("1late");
    expect(screen.queryByText(/sites · /)).toBeNull();
    expect(screen.queryByText(/No Tuesday tasks/)).toBeNull();
    const strip = screen.getByRole("group", { name: /Unit stages/ });
    expect(within(strip).getByRole("button", { name: /^Commissioned, 1 unit/ })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: /^Installed, 0 units/ })).toBeTruthy();
    const sites = screen.getByRole("region", { name: "Sites" });
    const heads = within(sites).getAllByRole("button", { expanded: true }).concat(within(sites).getAllByRole("button", { expanded: false }));
    expect(heads.map((b) => b.textContent)).toEqual([expect.stringContaining("SITE-A"), expect.stringContaining("SITE-B")]);
    // SITE-A has a late plan: open, its plan a one-line row with an Overdue badge
    const a = within(sites).getByRole("button", { name: /SITE-A/, expanded: true });
    expect(a.textContent).toMatch(/1overdue/);
    expect(a.textContent).toMatch(/Was due Feb 1, 2020/);
    expect(within(sites).getByText("Grid tie-in")).toBeTruthy();
    expect(within(sites).getByText("Overdue")).toBeTruthy();
    expect(within(sites).getByText("Due Feb 1, 2020")).toBeTruthy();
    // one row per unit (its serial unknown here, so "A unit"), the day it got furthest
    expect(within(sites).getByText("A unit")).toBeTruthy();
    // its own small lifetime
    expect(within(sites).getByRole("list", { name: "Life of SITE-A" })).toBeTruthy();
    // SITE-B: nothing there, closed
    expect(within(sites).getByRole("button", { name: /SITE-B/, expanded: false }).textContent).toMatch(/Nothing yet/);
    expect(screen.queryByText(/Sample data|\(sample\)/)).toBeNull();
  });

  it("a stage filters the sites and their events, and keeps the old kind links working", async () => {
    const p = props();
    render(<TimelinePage {...p} />);
    const strip = await screen.findByRole("group", { name: /Unit stages/ });
    fireEvent.click(within(strip).getByRole("button", { name: /^Commissioned/ }));
    expect(p.setParams).toHaveBeenCalledWith({ stage: "commission", kind: "" });
    cleanup();
    render(<TimelinePage {...props({ stage: "deploy" })} />);
    expect(await screen.findByText("No site has units at this stage")).toBeTruthy();
    cleanup();
    render(<TimelinePage {...props({ kind: "commissioning", site: "s1" })} />);
    const sites = await screen.findByRole("region", { name: "Sites" });
    expect([...sites.querySelectorAll(".f-group-head")].map((b) => b.textContent)).toEqual([expect.stringContaining("SITE-A")]);
    expect(within(sites).getByText("A unit")).toBeTruthy();
    expect(within(sites).queryByText("Grid tie-in")).toBeNull();
  });

  it("marks a site whose record lags its units, and future dates, as badges", async () => {
    const fl: FunctionalLocation = { ...STAMP, id: "fl", site_id: "s3", code: "B00-R0-C4", name: "C4", kind: "p3_slot", parent_id: null };
    boot({
      sites: [{ ...site("s3", "SITE-C"), status: "planned" }],
      functional_locations: [fl],
      installed_assets: [{ ...installed("ser-9", "s3"), valid_from: "2099-12-07T00:00:00Z" }],
      commissionings: [],
      tuesday_links: [],
    });
    render(<TimelinePage {...props()} />);
    const sites = await screen.findByRole("region", { name: "Sites" });
    const head = within(sites).getByRole("button", { name: /SITE-C/, expanded: true });
    // Sites' stage words: its units say Building, the record's Planned goes in the tip
    expect(head.textContent).toMatch(/SITE-CBuilding/);
    expect(head.textContent).not.toMatch(/Marked Planned|Live/);
    expect(head.textContent).toMatch(/1future date/);
    const strip = screen.getByRole("group", { name: /Unit stages/ });
    expect(within(strip).getByRole("button", { name: /^Installed, 1 unit, 1 future date/ })).toBeTruthy();
    // the row names the unit in words, never the code, and flags the date
    expect(within(sites).getByText("Block 0, row 0, spot 4")).toBeTruthy();
    expect(within(sites).getAllByText("Future date").some((x) => x.closest(".f-badge"))).toBe(true);
    expect(screen.queryByText("B00-R0-C4")).toBeNull();
  });

  it("opens records in Omega Star and Tuesday items outside it", async () => {
    const p = props();
    render(<TimelinePage {...p} />);
    const sites = await screen.findByRole("region", { name: "Sites" });
    // a unit whose serial number isn't known opens its newest record
    fireEvent.click(within(sites).getByRole("button", { name: /^A unit/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "commissioning", id: "c1" } });
    fireEvent.click(within(sites).getByRole("button", { name: /Grid tie-in/ }));
    expect(outside).toHaveBeenCalledWith("https://tuesday.test/s/x/nodes/9");
    fireEvent.click(within(sites).getAllByRole("button", { name: "Open site" })[0]);
    expect(p.open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } });
  });
});

describe("TimelinePage · calendar", () => {
  it("draws a row per site with recorded and planned marks", async () => {
    render(<TimelinePage {...props({ view: "calendar" })} />);
    const grid = await screen.findByRole("region", { name: /Timeline/ });
    const done = within(grid).getByRole("button", { name: /^A unit commissioned · Oct 1 – Oct 5/ });
    expect(done.className).toContain("fact");
    const plan = within(grid).getByRole("button", { name: /^Grid tie-in · Feb 1, 2020 · Late · Owner: Ada Lovelace/ });
    expect(plan.className).toMatch(/plan.*overdue|overdue.*plan/);
    expect(within(grid).getByText("Nothing yet")).toBeTruthy(); // SITE-B
    expect(screen.getAllByTestId("tl-row")).toHaveLength(2);
  });

  it("opens the record or the Tuesday item", async () => {
    const p = props({ view: "calendar" });
    render(<TimelinePage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /^A unit commissioned ·/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "commissioning", id: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: /^Grid tie-in ·/ }));
    expect(outside).toHaveBeenCalledWith("https://tuesday.test/s/x/nodes/9");
  });

  it("zooms with the buttons and keys; an unknown zoom falls back to the automatic one", async () => {
    const p = props({ view: "calendar", zoom: "decade" });
    render(<TimelinePage {...p} />);
    const zoom = await screen.findByRole("group", { name: "Zoom" });
    expect(within(zoom).getByRole("button", { name: "Month" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(zoom).getByRole("button", { name: "Quarter" }));
    expect(p.setParams).toHaveBeenCalledWith({ zoom: "quarter" });
    const grid = await screen.findByRole("region", { name: /Timeline/ });
    fireEvent.keyDown(grid, { key: "-" });
    expect(p.setParams).toHaveBeenLastCalledWith({ zoom: "quarter" });
    fireEvent.keyDown(grid, { key: "+" });
    expect(p.setParams).toHaveBeenLastCalledWith({ zoom: "week" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(grid.scrollLeft).toBeGreaterThanOrEqual(0);
  });

  it("keeps the scrolled-to day in the link (at) and opens there", async () => {
    const p = props({ view: "calendar", zoom: "quarter" });
    const first = render(<TimelinePage {...p} />);
    const grid = await screen.findByRole("region", { name: /Timeline/ });
    const home = grid.scrollLeft;
    grid.scrollLeft = home - 300; // earlier: the strip reaches back to the 2020 plan
    fireEvent.scroll(grid);
    await new Promise((r) => setTimeout(r, 650));
    const call = vi.mocked(p.setParams).mock.calls.at(-1)?.[0] as { at?: string } | undefined;
    expect(call?.at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    first.unmount();
    render(<TimelinePage {...props({ view: "calendar", zoom: "quarter", at: call!.at! })} />);
    const again = await screen.findByRole("region", { name: /Timeline/ });
    expect(Math.abs(again.scrollLeft - (home - 300))).toBeLessThan(12); // within a day's width
  });

  it("switches view through the tab params", async () => {
    const p = props();
    render(<TimelinePage {...p} />);
    fireEvent.click(within(await screen.findByRole("group", { name: "View" })).getByRole("button", { name: "Calendar" }));
    expect(p.setParams).toHaveBeenCalledWith({ view: "calendar" });
  });
});

describe("TimelinePage · plans", () => {
  it("reschedules a planned milestone through Tuesday, from the row", async () => {
    fake.onWrite = () => ({});
    render(<TimelinePage {...props()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reschedule" }));
    const form = screen.getByRole("form", { name: /Reschedule Grid tie-in/ });
    fireEvent.change(within(form).getByLabelText(/New due date/), { target: { value: "2026-11-02" } });
    await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Save date" })));
    const w = fake.calls.find((c) => c.method === "PATCH");
    expect(w).toMatchObject({ path: "/tuesday/items/node/9", body: { end_date: "2026-11-02" } });
  });

  it("an old kind=planned link shows only the plans", async () => {
    const p = props({ kind: "planned" });
    render(<TimelinePage {...p} />);
    const sites = await screen.findByRole("region", { name: "Sites" });
    expect(within(sites).getByText("Grid tie-in")).toBeTruthy();
    expect(within(sites).queryByText("A unit commissioned")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Only plans/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ kind: "" });
  });
});

describe("TimelinePage · plan a milestone", () => {
  it("builds the same POST the MCP tool makes", () => {
    expect(planRequest("s1", "  Energisation ", "2026-12-01", "ada@exowatt.com", "id-1")).toEqual({
      method: "POST",
      path: "/sites/s1/tuesday-item",
      body: { id: "id-1", title: "Energisation", end_date: "2026-12-01", status: "not_started", owner_email: "ada@exowatt.com" },
    });
    expect(planRequest("s1", "X", "2026-12-01", " ", "id-2").body).not.toHaveProperty("owner_email");
  });

  it("creates a Tuesday task for the site, as the signed-in person", async () => {
    fake.onWrite = () => ({});
    render(<TimelinePage {...props()} />);
    fireEvent.click(await screen.findByRole("button", { name: /SITE-B/, expanded: false }));
    fireEvent.click(screen.getByRole("button", { name: "Plan a milestone for SITE-B" }));
    const form = screen.getByRole("form", { name: "Plan a milestone" });
    expect((within(form).getByLabelText("Site") as HTMLSelectElement).value).toBe("s2");
    expect((within(form).getByLabelText("Owner") as HTMLInputElement).value).toBe(ada.email);
    const submit = within(form).getByRole("button", { name: "Plan milestone" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Milestone"), { target: { value: "Energisation" } });
    fireEvent.change(within(form).getByLabelText("Due"), { target: { value: "2026-12-01" } });
    await act(async () => void fireEvent.click(submit));
    const w = fake.calls.find((c) => c.method === "POST");
    expect(w).toMatchObject({ path: "/sites/s2/tuesday-item", body: { title: "Energisation", end_date: "2026-12-01", status: "not_started", owner_email: ada.email } });
    expect((w?.opts as { idempotencyKey?: string } | undefined)?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText(/Planned "Energisation" for SITE-B/)).toBeTruthy();
  });
});

describe("TimelinePage · signed out", () => {
  it("only the sign-in, no way past it and no made-up data", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<TimelinePage {...props()} />);
    expect(await screen.findByText(/Sign in to Omega ?star/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue without data/ })).toBeNull();
    expect(screen.queryByText(/Sample data|\(sample\)/)).toBeNull();
    expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(false);
  });
});
