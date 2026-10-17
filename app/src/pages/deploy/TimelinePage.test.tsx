import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend, type Commissioning, type FunctionalLocation } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import type { PageProps } from "../types";
import { ada, installed, item, link, site, STAMP } from "../ops/testRows";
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

beforeEach(() => boot());
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("TimelinePage · stages (the default)", () => {
  it("says where each site is, counted by unit, with what is late", async () => {
    render(<TimelinePage {...props()} />);
    expect(await screen.findByText("2 sites · 0 units installed · 1 commissioned · 0 enrolled · 0 online now · 1 late")).toBeTruthy();
    const table = screen.getByRole("table", { name: /Where each site is/ });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("SITE-A")).toBeTruthy();
    expect(within(rows[0]).getByRole("button", { name: /^Commissioned: 1 unit, latest Oct 5/ })).toBeTruthy();
    expect(within(rows[0]).getByText("Grid tie-in")).toBeTruthy();
    expect(within(rows[0]).getByText(/Late · Feb 1, 2020/)).toBeTruthy();
    expect(within(rows[1]).getByText("Nothing yet")).toBeTruthy();
    expect(screen.queryByText(/Sample data|\(sample\)/)).toBeNull();
  });

  it("a stage cell filters Events to that site and milestone", async () => {
    const p = props();
    render(<TimelinePage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Commissioned: 1 unit/ }));
    expect(p.setParams).toHaveBeenCalledWith({ site: "s1", kind: "commissioning" });
  });

  it("warns when a site is still marked Planned while units are installed there, and about future dates", async () => {
    const fl: FunctionalLocation = { ...STAMP, id: "fl", site_id: "s3", code: "B00-R0-C4", name: "C4", kind: "p3_slot", parent_id: null };
    boot({
      sites: [{ ...site("s3", "SITE-C"), status: "planned" }],
      functional_locations: [fl],
      installed_assets: [{ ...installed("ser-9", "s3"), valid_from: "2099-12-07T00:00:00Z" }],
      commissionings: [],
      tuesday_links: [],
    });
    render(<TimelinePage {...props()} />);
    expect(await screen.findByText("Site still marked Planned")).toBeTruthy();
    expect(screen.getByText(/Dated Dec 7, 2099 \(future\)/)).toBeTruthy();
    // the event names the unit in words, never the code
    expect(screen.getByText("Block 0, row 0, spot 4 installed")).toBeTruthy();
    expect(screen.queryByText("B00-R0-C4")).toBeNull();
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
    expect(p.open).toHaveBeenLastCalledWith({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/9" } });
  });

  it("zooms with the buttons and keys; an unknown zoom falls back to the automatic one", async () => {
    const p = props({ view: "calendar", zoom: "decade" });
    render(<TimelinePage {...p} />);
    const zoom = screen.getByRole("group", { name: "Zoom" });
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

describe("TimelinePage · events", () => {
  it("lists events newest first as sentences, with Showing N of M", async () => {
    render(<TimelinePage {...props()} />);
    const events = await screen.findByRole("region", { name: /Events/ });
    const rows = within(within(events).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("A unit commissioned"), expect.stringContaining("Grid tie-in")]);
    expect(within(events).getByText("Showing 2 of 2")).toBeTruthy();
  });

  it("filters by site and kind from the params, and clears", async () => {
    const p = props({ kind: "planned" });
    render(<TimelinePage {...p} />);
    const events = await screen.findByRole("region", { name: /Events/ });
    const rows = within(within(events).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Grid tie-in");
    expect(rows[0].textContent).toContain("Late");
    fireEvent.click(within(events).getByRole("button", { name: "Clear filters" }));
    expect(p.setParams).toHaveBeenLastCalledWith({ site: "", kind: "" });
  });

  it("reschedules a planned milestone through Tuesday", async () => {
    fake.onWrite = () => ({});
    render(<TimelinePage {...props({ kind: "planned" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reschedule" }));
    const form = screen.getByRole("form", { name: /Reschedule Grid tie-in/ });
    fireEvent.change(within(form).getByLabelText(/New due date/), { target: { value: "2026-11-02" } });
    await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Save date" })));
    const w = fake.calls.find((c) => c.method === "PATCH");
    expect(w).toMatchObject({ path: "/tuesday/items/node/9", body: { end_date: "2026-11-02" } });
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
    fireEvent.click(await screen.findByRole("button", { name: "Plan a milestone for SITE-B" }));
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
