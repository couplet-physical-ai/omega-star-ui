import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { unskipSignIn } from "../../shell/signInSkip";
import { isoDay } from "./dash";
import { SpaceDashboard } from "./SpaceDashboard";

let fake: FakeData;
const now = new Date().toISOString();
const entities = {
  faults: [
    { id: "f1", title: "Cracked Fresnel lens", severity: "major", status: "open", site_id: "s1", code: "LENS", occurred_at: now },
    { id: "f2", title: "Old one", severity: "critical", status: "closed", site_id: "s1", code: "X", occurred_at: now },
  ],
  sites: [{ id: "s1", code: "SITE-MARFA", name: "Marfa", status: "operating" }],
  ncrs: [],
};

function setup(tuesday: { enabled: boolean } | null) {
  fake = fakeData({ status: signedInStatus({ seq: 9 }), mirror: { seq: 9, entities } });
  fake.onQuery = (path) => {
    if (path === "/audit")
      return { items: [{ seq: 5, id: "e5", action: "fault.created", entity_type: "fault", entity_id: "f1", payload: { code: "LENS" }, person_id: null, agent_id: null, occurred_at: now }] };
    if (path === "/tuesday/status") return tuesday ?? Promise.reject(new Error("404"));
    if (path === "/tuesday/my-items")
      return { items: [{ kind: "node", id: 7, title: "Swap lens at Marfa", status: "in_progress", end_date: isoDay(Date.now(), 2), board: "O&M", url: null, links: [{ entity_type: "fault", entity_id: "f1" }] }] };
    return null;
  };
  setDataBackend(fake);
}

beforeEach(() => {
  mirror.dispose();
  localStorage.clear();
  unskipSignIn();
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
    render(<SpaceDashboard space={{ id: "operations", name: "Continued Ops" }} open={vi.fn()} />);
    await screen.findByText(/Sign in to Omegastar to see/);
    expect(document.querySelector(".dash-tile")).toBeNull();
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("draws live counts from the mirror; tiles, rows, bars and activity open their targets; Tuesday stays quiet when off", async () => {
    setup({ enabled: false });
    const open = vi.fn();
    render(<SpaceDashboard space={{ id: "operations", name: "Continued Ops" }} open={open} />);
    const tile = await screen.findByRole("button", { name: /Active faults\s*1/ });
    fireEvent.click(tile);
    expect(open).toHaveBeenLastCalledWith({ kind: "ops.board" });
    fireEvent.click(screen.getByRole("button", { name: /Sites healthy/ }));
    expect(open).toHaveBeenLastCalledWith({ kind: "emu.global" });
    fireEvent.click(screen.getByText("Cracked Fresnel lens"));
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    fireEvent.click(screen.getByRole("button", { name: "major: 1" }));
    expect(open).toHaveBeenLastCalledWith({ kind: "ops.board" });
    expect(screen.queryByText("Old one")).toBeNull();
    const act = await screen.findByText("LENS", { selector: ".dash-act b" });
    fireEvent.click(act);
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(true));
    expect(screen.queryByText("Due soon")).toBeNull();
    expect(fake.calls.some((c) => c.path === "/tuesday/my-items")).toBe(false);
  });

  it("shows Tuesday items due soon when Tuesday is on, opening the linked record", async () => {
    setup({ enabled: true });
    const open = vi.fn();
    render(<SpaceDashboard space={{ id: "s-9", name: "Side quest" }} open={open} />);
    fireEvent.click(await screen.findByText("Swap lens at Marfa"));
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    expect(screen.getByText("Due in 2d")).toBeTruthy();
    expect(fake.calls.find((c) => c.path === "/tuesday/my-items")?.query).toEqual({ due_before: isoDay(Date.now(), 14) });
  });

  it("fills recent activity with the newest of the main type when the recent window has none", async () => {
    setup({ enabled: false });
    const base = fake.onQuery!;
    fake.onQuery = (path, q) =>
      path === "/audit" && q?.entity_type === "commissioning"
        ? { items: [{ seq: 2, id: "e2", action: "commissioning.created", entity_type: "commissioning", entity_id: "c1", payload: null, person_id: null, agent_id: null, occurred_at: now }] }
        : base(path, q);
    render(<SpaceDashboard space={{ id: "deployment", name: "Deploy" }} open={vi.fn()} />);
    expect(await screen.findByText("created", { selector: ".dash-act-text", exact: false })).toBeTruthy();
    expect(screen.queryByText("Nothing recent here.")).toBeNull();
  });

  it("stays quiet when Tuesday is not on this server", async () => {
    setup(null);
    render(<SpaceDashboard space={{ id: "deployment", name: "Deployment" }} open={vi.fn()} />);
    await screen.findByRole("button", { name: /Sites\s*1/ });
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(true));
    expect(screen.queryByText("Due soon")).toBeNull();
  });
});
