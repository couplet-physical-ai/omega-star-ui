// The Dashboard drawn (space.home): header, process strip, ≤4 KPIs, Needs attention, Go deeper, other apps.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { omega } from "../../omega";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { Space, Tab } from "../../omega/types";
import type { PageProps } from "../types";
import SpaceHome from "./SpaceHome";

let fake: FakeData;
// Every test reads the clock at this instant, however long a loaded CI runner takes to get to it ("just now").
const NOW = Date.now();
const now = new Date(NOW).toISOString();
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const entities = {
  faults: [
    { id: "f1", title: "Cracked Fresnel lens", severity: "major", status: "open", site_id: "s1", code: "LENS", occurred_at: now },
    { id: "f2", title: "Old one", severity: "critical", status: "closed", site_id: "s1", code: "X", occurred_at: now, closed_at: now },
    { id: "f3", title: "Soiled mirror", severity: "minor", status: "acknowledged", site_id: "s1", code: "SOIL", occurred_at: now },
    { id: "f5", title: "Dusty inverter", severity: "minor", status: "open", site_id: "s1", code: "DUST", occurred_at: hoursAgo(3) },
  ],
  sites: [{ id: "s1", code: "SITE-MARFA", name: "Marfa", status: "operating" }],
  ncrs: [],
};

function setup(mirrorEntities: Record<string, unknown[]> = entities, onQuery: FakeData["onQuery"] = () => null) {
  fake = fakeData({ status: signedInStatus({ seq: 9 }), mirror: { seq: 9, entities: mirrorEntities as never } });
  fake.onQuery = (path, q) => {
    const r = onQuery?.(path, q);
    if (r !== null && r !== undefined) return r;
    if (path === "/serials") return { items: [] };
    if (path === "/audit") return { items: [] };
    return null;
  };
  setDataBackend(fake);
}

function props(space: Partial<Space> & { id: string; name: string }, params: Record<string, string> = {}) {
  const tab: Tab = { id: "t-1", page: { kind: "space.home", params }, title: "Dashboard", parent: null, createdAt: "", lastSeen: "" };
  return {
    tab,
    space: { icon: "folder", color: "green", lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [], ...space } as Space,
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } satisfies PageProps;
}
/** The page a space shows now (its selected tab). */
async function shown(spaceId: string) {
  const s = await omega.session();
  const sp = s.spaces.find((x) => x.id === spaceId)!;
  return sp.activeTab ? s.tabsById[sp.activeTab]?.page : undefined;
}
const ops = () => props({ id: "operations", name: "Operations", color: "green", icon: "activity", lifecycle: "04" });

beforeEach(() => {
  vi.setSystemTime(NOW);
  mirror.dispose();
  localStorage.clear();
  clearQueries();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the Dashboard", () => {
  it("signed out: the header and one line to sign in; no numbers and no reads", async () => {
    setDataBackend((fake = fakeData({ status: { ...SIGNED_OUT } })));
    const p = ops();
    render(<SpaceHome {...p} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Operations");
    await screen.findByText("Sign in to see how Operations is doing");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(document.querySelector(".f-kpis, .f-strip")).toBeNull();
    expect(screen.queryByText("Plan")).toBeNull();
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
    expect(p.setTitle).toHaveBeenCalledWith("Dashboard");
  });

  it("is the space's dashboard: one header with its name, no lede, eyebrow, launcher grid or Hide simulated", async () => {
    setup();
    render(<SpaceHome {...ops()} />);
    await screen.findByText("Cracked Fresnel lens");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Operations"]);
    // What the space is for is the header's tip, not a paragraph.
    expect(screen.queryByText("Keeping units running at site: faults, maintenance and work.")).toBeNull();
    expect(document.querySelector(".home-hero, .home-rail, .home-tile, .eyebrow")).toBeNull();
    expect(screen.queryByRole("button", { name: /Hide simulated|Show simulated/ })).toBeNull();
    expect(screen.queryByText(/Recent activity|Due in the next|Live from Omegastar/)).toBeNull();
  });

  it("how it's going: the fault strip and four KPIs; a stage opens Faults & work filtered to it", async () => {
    setup();
    render(<SpaceHome {...ops()} />);
    const strip = await screen.findByRole("group", { name: "Process" });
    expect(within(strip).getAllByRole("button").map((b) => b.textContent)).toEqual([expect.stringMatching(/^New2/), expect.stringMatching(/^Being handled1/), expect.stringMatching(/^Closed \(30 d\)1/)]);
    expect(document.querySelectorAll(".f-kpi").length).toBe(4);
    expect(screen.getByRole("button", { name: /Healthy sites/ }).textContent).toContain("0 of 1");
    fireEvent.click(within(strip).getByRole("button", { name: /^Being handled/ }));
    await waitFor(async () => expect(await shown("operations")).toMatchObject({ kind: "ops.board", params: { stage: "acknowledged" } }));
  });

  it("what needs you: serious faults and ones new for over an hour open, each row opening its record", async () => {
    setup();
    const p = ops();
    render(<SpaceHome {...p} />);
    const panel = (await screen.findByRole("heading", { name: /Needs attention/ })).closest("section")!;
    const heads = [...panel.querySelectorAll(".f-group-head")].map((h) => h.textContent);
    expect(heads).toEqual([expect.stringMatching(/^Serious faults1/), expect.stringMatching(/^New for over an hour1/)]);
    // One line: the name, one badge, one fact; the code waits on hover.
    const row = screen.getByRole("button", { name: /Cracked Fresnel lens/ });
    expect(row.textContent).toContain("Marfa · just now");
    expect(row.getAttribute("title") ?? row.querySelector("[title]")?.getAttribute("title")).toMatch(/LENS/);
    fireEvent.click(row);
    expect(p.open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    expect(screen.queryByText("Old one")).toBeNull();
  });

  it("calm when nothing needs a look", async () => {
    setup({ ...entities, faults: [] });
    render(<SpaceHome {...ops()} />);
    await screen.findByText("Nothing needs a look");
  });

  it("where to go deeper: the space's pages with one count, then Activity; other apps open outside", async () => {
    setup();
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    render(<SpaceHome {...ops()} />);
    const deeper = (await screen.findByRole("heading", { name: "Go deeper" })).closest("section")!;
    const links = within(deeper).getAllByRole("button");
    expect(links.at(-1)!.textContent).toMatch(/^Activity/);
    expect(links.length).toBeLessThanOrEqual(6);
    const board = within(deeper).getByRole("button", { name: /Faults & work/ });
    expect(board.textContent).toMatch(/serious/);
    fireEvent.click(board);
    await waitFor(async () => expect((await shown("operations"))?.kind).toBe("ops.board"));
    const apps = screen.getByRole("navigation", { name: /Other Exowatt apps/ });
    const first = within(apps).getAllByRole("link")[0] ?? within(apps).getAllByRole("button")[0];
    expect(first).toBeTruthy();
    expect(apps.textContent).not.toMatch(/P3 Commissioning|P3 Transit/);
    void win;
  });

  it("says Sim once in the header when everything counted is simulated; marks rows only in a mix", async () => {
    const simSite = { id: "s2", code: "X04R1-SITE-SIM-MARFAW-01", name: "Marfa West candidate parcel", status: "operating" };
    const pond = { id: "f4", title: "Ponding after grading (simulated site prep)", severity: "major", status: "open", site_id: "s2", code: "POND", occurred_at: now };
    setup({ ...entities, sites: [simSite], faults: [pond] });
    const { unmount } = render(<SpaceHome {...ops()} />);
    await screen.findByText("Ponding after grading");
    expect(document.querySelector(".f-head .f-sim, .f-head [data-sim]") ?? screen.getByText("Sim")).toBeTruthy();
    expect(screen.getByText("Ponding after grading").closest("button")!.querySelector(".f-sim")).toBeNull();
    unmount();
    mirror.dispose();
    clearQueries();
    setup({ ...entities, sites: [...entities.sites, simSite], faults: [...entities.faults, pond] });
    render(<SpaceHome {...ops()} />);
    await screen.findByText("Ponding after grading");
    expect(screen.queryByText("Sim", { selector: ".f-head *" })).toBeNull();
    expect(screen.getByText("Cracked Fresnel lens")).toBeTruthy();
  });

  it("Deployment: units by serial number, online counting what the server marks operating, shipments from Transit", async () => {
    const installs = [
      { id: "i1", serial_id: "u1", site_id: "s1", valid_to: null },
      { id: "i2", serial_id: "u2", site_id: "s1", valid_to: null },
    ];
    setup({ ...entities, faults: [], installed_assets: installs, commissionings: [], ems_links: [] }, (path, q) => {
      if (path === "/serials" && q?.status === "operating") return { items: [{ id: "u2", serial_no: "X04R1-P3-SIM-0002", status: "operating" }] };
      if (path === "/serials" && q?.status === "installed") return { items: [{ id: "u1", serial_no: "X04R1-P3-SIM-0001", status: "installed" }] };
      return null;
    });
    render(<SpaceHome {...props({ id: "deployment", name: "Deployment", color: "blue", icon: "truck", lifecycle: "03" })} />);
    const row = await screen.findByRole("button", { name: /P3 #0001/ });
    expect(row.textContent).toContain("Marfa");
    const strip = screen.getByRole("group", { name: "Process" });
    await waitFor(() => expect(within(strip).getByRole("button", { name: /^Online/ }).textContent).toMatch(/^Online1/));
    expect(within(strip).getAllByRole("button").map((b) => b.textContent?.replace(/\d.*$/, ""))).toEqual(["On the way", "Installed", "Commissioning", "Online"]);
    expect(fake.calls.some((c) => c.path === "/tracking/shipments")).toBe(true);
  });

  it("Simulations: its machines' strip and panel, both kinds open, and no Sim badge", async () => {
    setup({
      ...entities,
      agents: [],
      machines: [
        { id: "m1", name: "dodo-sim-2", kind: "sim_host", space_id: "dodo", description: "", host: null, agent_id: null, status: "online", last_heartbeat_at: now },
        { id: "m3", name: "dodo-sim-3", kind: "sim_host", space_id: "dodo", description: "", host: null, agent_id: null, status: "online", last_heartbeat_at: hoursAgo(5) },
        { id: "m2", name: "go2", kind: "robot", space_id: "dodo", description: "", host: null, agent_id: null, status: "unknown", last_heartbeat_at: null },
      ],
    });
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    const machines = (await screen.findByRole("heading", { name: /^Machines/ })).closest("section")!;
    expect([...machines.querySelectorAll(".f-group-head")].map((h) => h.textContent)).toEqual([expect.stringMatching(/^Sim computers2/), expect.stringMatching(/^Robots1/)]);
    expect(within(machines).getByText("Never connected")).toBeTruthy();
    expect(screen.getByText("Sim computers online").closest(".f-kpi")!.textContent).toContain("1 of 2");
    // Stopped reporting needs a look; never connected is still being set up.
    const needs = screen.getByRole("heading", { name: /Needs attention/ }).closest("section")!;
    expect(needs.textContent).toContain("dodo-sim-3");
    expect(needs.textContent).not.toContain("go2");
    expect(screen.queryByText("Sim", { selector: ".f-head *" })).toBeNull();
    // The strip has no page of its own: a stage scrolls to the machines.
    const scroll = vi.fn();
    machines.scrollIntoView = scroll;
    await act(async () => void fireEvent.click(within(screen.getByRole("group", { name: "Process" })).getByRole("button", { name: /^Not reporting/ })));
    expect(scroll).toHaveBeenCalled();
  });
});
