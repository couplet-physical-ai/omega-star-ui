import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend, type Commissioning } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import { skipSignIn, unskipSignIn } from "../../shell/signInSkip";
import type { PageProps } from "../types";
import { ada, item, link, site, STAMP } from "../ops/testRows";
import TimelinePage from "./TimelinePage";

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

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  unskipSignIn();
  fake = fakeData({
    status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }),
    mirror: {
      seq: 1,
      entities: {
        sites: [site("s1", "SITE-A"), site("s2", "SITE-B")],
        commissionings: [comm],
        tuesday_links: [link("l1", "site", "s1", item(9, { title: "Grid tie-in", end_date: "2020-02-01" }))],
        people: [ada],
      },
    },
  });
  fake.onQuery = (path) => {
    if (path === "/tuesday/status") return { enabled: true, identity: "delegated" };
    throw new OsError("no route", 404);
  };
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("TimelinePage", () => {
  it("draws a row per site with recorded and planned marks", async () => {
    render(<TimelinePage {...props()} />);
    const grid = await screen.findByRole("region", { name: /Timeline/ });
    const comm = within(grid).getByRole("button", { name: /Commissioning · 1 Oct 2026 – 5 Oct 2026/ });
    expect(comm.className).toContain("fact");
    const plan = within(grid).getByRole("button", { name: /Grid tie-in/ });
    expect(plan.className).toMatch(/plan.*overdue|overdue.*plan/);
    expect(within(grid).getByText("Nothing recorded or planned yet")).toBeTruthy(); // SITE-B
    expect(screen.getAllByTestId("tl-row")).toHaveLength(2);
    expect(screen.queryByText("Sample data")).toBeNull();
  });

  it("opens the entity or the Tuesday item", async () => {
    const p = props();
    render(<TimelinePage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Commissioning ·/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "commissioning", id: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: /Grid tie-in/ }));
    expect(p.open).toHaveBeenLastCalledWith({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/9" } });
  });

  it("zooms with the buttons and keys, and falls back to month for old params", async () => {
    const p = props({ zoom: "week" });
    render(<TimelinePage {...p} />);
    expect(screen.getByRole("button", { name: "Month" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    expect(p.setParams).toHaveBeenCalledWith({ zoom: "quarter" });
    const grid = await screen.findByRole("region", { name: /Timeline/ });
    fireEvent.keyDown(grid, { key: "-" });
    expect(p.setParams).toHaveBeenLastCalledWith({ zoom: "quarter" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(grid.scrollLeft).toBeGreaterThanOrEqual(0);
  });

  it("asks to sign in, and shows labelled sample data after Continue without data", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<TimelinePage {...props()} />);
    expect(await screen.findByText(/Sign in to Omegastar/)).toBeTruthy();
    act(() => skipSignIn());
    expect(await screen.findByText(/Sample data:/)).toBeTruthy();
    expect(screen.getAllByText(/\(sample\)/).length).toBeGreaterThan(0);
    expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(false);
  });
});
