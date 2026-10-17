import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { isoDay } from "./dash";
import { SpaceDashboard } from "./SpaceDashboard";

let fake: FakeData;
const now = new Date().toISOString();
const entities = {
  faults: [
    { id: "f1", title: "Cracked Fresnel lens", severity: "major", status: "open", site_id: "s1", code: "LENS", occurred_at: now },
    { id: "f2", title: "Old one", severity: "critical", status: "closed", site_id: "s1", code: "X", occurred_at: now },
    { id: "f3", title: "Soiled mirror", severity: "minor", status: "acknowledged", site_id: "s1", code: "SOIL", occurred_at: now },
  ],
  sites: [{ id: "s1", code: "SITE-MARFA", name: "Marfa", status: "operating" }],
  ncrs: [],
};
const due = (id: number, title: string, board: string, days: number, links: { entity_type: string; entity_id: string }[] = []) => ({
  kind: "node", id, title, status: "in_progress", end_date: isoDay(Date.now(), days), board, url: null, links,
});

function setup(tuesday: { enabled: boolean } | null, mirrorEntities: Record<string, unknown[]> = entities) {
  fake = fakeData({ status: signedInStatus({ seq: 9 }), mirror: { seq: 9, entities: mirrorEntities as never } });
  fake.onQuery = (path) => {
    if (path === "/audit")
      return { items: [{ seq: 5, id: "e5", action: "fault.created", entity_type: "fault", entity_id: "f1", payload: { code: "LENS", site_id: "s1" }, person_id: null, agent_id: null, occurred_at: now }] };
    if (path === "/tuesday/status") return tuesday ?? Promise.reject(new Error("404"));
    if (path === "/tuesday/my-items")
      return {
        items: [
          due(7, "Swap lens at Marfa", "O&M", 2, [{ entity_type: "fault", entity_id: "f1" }]),
          due(8, "Deploy Kener v4 status page", "[I] Internal Tools", -100),
          due(9, "Yubikeys", "Purchasing", -3),
        ],
      };
    if (path === "/serials") return { items: [] };
    return null;
  };
  setDataBackend(fake);
}

beforeEach(() => {
  mirror.dispose();
  localStorage.clear();
  clearQueries();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("SpaceDashboard", () => {
  it("asks to sign in when signed out, and never shows numbers", async () => {
    setDataBackend((fake = fakeData({ status: { ...SIGNED_OUT } })));
    render(<SpaceDashboard space={{ id: "operations", name: "Operations" }} open={vi.fn()} />);
    await screen.findByText(/Sign in to see this space/);
    expect(document.querySelector(".dash-tile")).toBeNull();
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("puts what needs you first, then the space's own work; tiles, rows, bars and activity open their targets", async () => {
    setup({ enabled: false });
    const open = vi.fn();
    render(<SpaceDashboard space={{ id: "operations", name: "Operations" }} open={open} />);
    fireEvent.click(await screen.findByRole("button", { name: /Open faults\s*2/ }));
    expect(open).toHaveBeenLastCalledWith({ kind: "ops.board" });
    expect(screen.getByRole("button", { name: /Units online/ }).textContent).toContain("0 of 1 operating site healthy");
    // The major fault needs you; the list keeps the rest.
    const needs = screen.getByRole("heading", { name: /Needs you/ }).closest("section")!;
    expect(needs.textContent).toContain("Cracked Fresnel lens");
    expect(needs.textContent).toContain("Marfa · reported just now · not acknowledged");
    fireEvent.click(screen.getByRole("button", { name: "Cracked Fresnel lens" }));
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    expect(screen.getByRole("heading", { name: "Open faults (2)" })).toBeTruthy();
    expect(screen.getByText("Soiled mirror")).toBeTruthy();
    expect(screen.queryByText("Old one")).toBeNull();
    expect(screen.getAllByText("LENS", { selector: ".h-code, .h-code *" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Major: 1" }));
    expect(open).toHaveBeenLastCalledWith({ kind: "ops.board" });
    // Activity: a sentence, not a log line.
    const act = await screen.findByText(/Fault reported at Marfa: Cracked Fresnel lens/);
    fireEvent.click(act);
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    // All real: no banner. Tuesday off: no due section and no item read.
    expect(screen.queryByText("Simulated data")).toBeNull();
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(true));
    expect(document.querySelector(".dash-due")).toBeNull();
    expect(fake.calls.some((c) => c.path === "/tuesday/my-items")).toBe(false);
    // Nothing above the tiles talks about the plumbing.
    expect(screen.queryByText(/Live from Omegastar/)).toBeNull();
    expect(screen.getByText(/^Updated /)).toBeTruthy();
  });

  it("shows only this space's Tuesday items, titled by what they are, below the space's own work", async () => {
    setup({ enabled: true });
    const open = vi.fn();
    render(<SpaceDashboard space={{ id: "operations", name: "Operations" }} open={open} />);
    const card = await screen.findByText("Swap lens at Marfa");
    expect(screen.getByRole("heading", { name: "Due in the next 2 weeks (1)" })).toBeTruthy();
    expect(screen.getByText("Due in 2 days")).toBeTruthy();
    expect(screen.queryByText(/Kener|Yubikeys/)).toBeNull();
    fireEvent.click(card);
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    expect(fake.calls.find((c) => c.path === "/tuesday/my-items")?.query).toEqual({ due_before: isoDay(Date.now(), 14) });
    const order = [...document.querySelectorAll(".dash > *")].map((e) => e.className);
    expect(order.indexOf("dash-due")).toBeGreaterThan(order.indexOf("dash-grid"));
  });

  it("says Overdue (N) in Procurement for its overdue Purchasing items, and asks nothing in a space with no boards", async () => {
    setup({ enabled: true }, { ...entities, faults: [] });
    const { unmount } = render(<SpaceDashboard space={{ id: "procurement", name: "Procurement" }} open={vi.fn()} />);
    await screen.findByText("Yubikeys");
    expect(screen.getByRole("heading", { name: "Overdue (1)" }).className).toContain("dash-due-overdue");
    expect(screen.getByText("3 days overdue")).toBeTruthy();
    unmount();
    clearQueries();
    fake.calls.length = 0;
    render(<SpaceDashboard space={{ id: "s-9", name: "Side quest" }} open={vi.fn()} />);
    await screen.findByRole("button", { name: /Open faults/ });
    expect(fake.calls.some((c) => c.path.startsWith("/tuesday"))).toBe(false);
  });

  it("says when the data is simulated, marks each simulated row, and can hide them", async () => {
    setup({ enabled: false }, {
      ...entities,
      sites: [...entities.sites, { id: "s2", code: "X04R1-SITE-SIM-MARFAW-01", name: "Marfa West candidate parcel", status: "planned" }],
      faults: [...entities.faults, { id: "f4", title: "Ponding after grading (simulated site prep)", severity: "minor", status: "open", site_id: "s2", code: "POND", occurred_at: now }],
    });
    const onHideSim = vi.fn();
    const { rerender } = render(<SpaceDashboard space={{ id: "operations", name: "Operations" }} open={vi.fn()} onHideSim={onHideSim} />);
    const note = await screen.findByRole("note");
    expect(note.textContent).toContain("Simulated data · 1 of 3 open faults come from simulation runs; 2 are real.");
    expect(screen.getByText("Ponding after grading")).toBeTruthy();
    expect(screen.getByText("Ponding after grading").closest(".dash-row")!.querySelector(".h-sim")).toBeTruthy();
    expect(screen.getByText("Soiled mirror").closest(".dash-row")!.querySelector(".h-sim")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hide simulated" }));
    expect(onHideSim).toHaveBeenCalledWith(true);
    rerender(<SpaceDashboard space={{ id: "operations", name: "Operations" }} open={vi.fn()} hideSim onHideSim={onHideSim} />);
    await waitFor(() => expect(screen.queryByText("Ponding after grading")).toBeNull());
    expect(screen.getByRole("note").textContent).toContain("1 simulated open faults hidden");
    expect(screen.getByRole("button", { name: "Show simulated" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("fills recent activity with the newest of the main type when the recent window has none", async () => {
    setup({ enabled: false }, { ...entities, work_orders: [{ id: "w5", wo_number: "WO-X04R1-P3-SIM-0005", serial_id: "u5", status: "complete" }] });
    const base = fake.onQuery!;
    const row = (seq: number, serial: string | null) => ({ seq, id: `e${seq}`, action: "commissioning.created", entity_type: "commissioning", entity_id: `c${seq}`, payload: serial ? { serial_id: serial, site_id: "s1" } : null, person_id: null, agent_id: null, occurred_at: now });
    fake.onQuery = (path, q) => (path === "/audit" && q?.entity_type === "commissioning" ? { items: [row(3, null), row(2, "u5")] } : base(path, q));
    render(<SpaceDashboard space={{ id: "deployment", name: "Deployment" }} open={vi.fn()} />);
    expect(await screen.findByText("Commissioning of P3 #0005 started at Marfa")).toBeTruthy();
    // A row that can't name its unit is left out of the short list (R1 #27).
    expect(screen.queryByText("Commissioning of a unit started")).toBeNull();
    // Units online counts what the server marks operating too.
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/serials")?.query).toMatchObject({ status: "operating" }));
  });

  it("Simulations: its own numbers, its machines right under them", async () => {
    setup({ enabled: false }, {
      ...entities,
      agents: [],
      machines: [
        { id: "m1", name: "dodo-sim-2", kind: "sim_host", space_id: "dodo", description: "", host: null, agent_id: null, status: "online", last_heartbeat_at: now },
        { id: "m2", name: "go2", kind: "robot", space_id: "dodo", description: "", host: null, agent_id: null, status: "unknown", last_heartbeat_at: null },
      ],
    });
    render(<SpaceDashboard space={{ id: "dodo", name: "Simulations" }} open={vi.fn()} belowTiles={<section id="machines">machines here</section>} />);
    const hosts = await screen.findByRole("button", { name: /Sim computers online\s*1\s*of 1/ });
    expect(screen.getByRole("button", { name: /Robots connected\s*0\s*of 1 · none reporting yet/ })).toBeTruthy();
    expect(screen.getByText("Sim changes, last hour").closest(".dash-tile")!.textContent).toMatch(/—|counting…/);
    const order = [...document.querySelectorAll(".dash > *")];
    expect(order.findIndex((e) => e.id === "machines")).toBe(order.findIndex((e) => e.className === "dash-tiles") + 1);
    expect(screen.queryByText(/Parts|WIP work orders/)).toBeNull();
    hosts.click();
  });
});
