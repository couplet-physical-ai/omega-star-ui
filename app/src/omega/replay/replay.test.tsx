import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, type OsMirror, type QueryParams } from "../data";
import { fakeData, signedInStatus, type FakeData } from "../data/fake";
import EntityPage from "../../pages/entity/EntityPage";
import type { PageProps } from "../../pages/types";
import { HERO, heroCommissioning, heroHistory, heroInstall, heroLink, heroLots, heroTrace } from "./heroEvents";

const stamp = { created_at: "2026-10-14T12:00:00Z", updated_at: "2026-10-15T12:40:26Z" };
const ENT = {
  parts: [{ id: "p1", part_number: "P3", name: "P3 power unit", part_class: "assembly", trace_level: "serial", attrs: {}, ...stamp }],
  lots: heroLots,
  sites: [{ id: "site-austin", code: "SIM-AUSTIN-NUCLEUS", name: "Austin", status: "operating", ems_site_id: "sim-austin", ...stamp }],
  functional_locations: [{ id: "fl1", site_id: "site-austin", code: "P3-QR-01", ...stamp }],
  installed_assets: [heroInstall],
  commissionings: [heroCommissioning],
  ems_links: [heroLink],
} as unknown as OsMirror["entities"];

/** Today the hero is installed (its own status) and, derived, operating. */
const serial = { id: HERO, serial_no: "P3-QRSIM-0001", part_id: "p1", part_revision_id: null, lot_id: null, status: "installed", firmware: "", attrs: {}, ...stamp };

let fake: FakeData;
function boot() {
  const rows = heroHistory();
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 3, entities: ENT } });
  fake.onQuery = (path: string, q?: QueryParams) => {
    if (path === `/serials/${HERO}`) return serial;
    if (path === `/serials/${HERO}/trace`) return heroTrace;
    if (path !== `/serials/${HERO}/history`) return { items: [], next_cursor: null };
    // Pages of 5, so replay must follow the cursor to hold the whole history.
    const start = q?.cursor ? Number(q.cursor) : 0;
    const end = start + 5;
    return { items: rows.slice(start, end), next_cursor: end < rows.length ? String(end) : null };
  };
  setDataBackend(fake);
}

function props(params: Record<string, string>): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "os.entity", params }, title: "Record", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Ops", icon: "wrench", color: "blue", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true,
  };
}

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

const pill = (c: HTMLElement) => c.querySelector(".ent-eyebrow .pill")?.textContent;

describe("serial page as of an instant", () => {
  it("renders the hero as it stood when shipped, then seeks to commissioning complete (read-only, real rows only)", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, asOf: "2026-10-15T07:30:00Z", autoplay: "0" })} />);
    await waitFor(() => expect(container.querySelector("[data-replay-ready]")).toBeTruthy());
    await waitFor(() => expect(pill(container)).toBe("Shipped"));
    screen.getByText(/As of 15 Oct 2026, 07:30:00 UTC · replay/);

    // Not installed or commissioned yet; today's details, Tuesday and activity are hidden.
    expect(screen.queryByRole("region", { name: "Installed" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Commissioning" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(container.querySelector(".ent-ems-on")).toBeNull();

    const rail = screen.getByRole("region", { name: "Lifecycle" });
    within(rail).getByRole("button", { name: /^Ship: done/ });
    within(rail).getByRole("button", { name: /^Deploy: not yet, current/ });
    const built = screen.getByRole("region", { name: "Built from" });
    await within(built).findByRole("button", { name: /QRS1-E280-6894-00C9/ });
    const tl = screen.getByRole("region", { name: "Timeline" });
    await within(tl).findByText(/Ship from DOCK-1 to SIM-AUSTIN-NUCLEUS BOL-QRS1-0001/);
    expect(within(tl).queryByText(/Installed at SIM-AUSTIN-NUCLEUS/)).toBeNull();
    expect(container.querySelector('[data-present-card="rail"]')).toBeTruthy();
    expect(container.querySelector('[data-present-card="timeline"]')).toBeTruthy();
    expect(container.querySelector('[data-present-card="pill"]')).toBeTruthy();

    // The whole history came in once, on the cursor; nothing was written.
    expect(fake.calls.filter((c) => c.path.endsWith("/history") && !c.query?.kinds).length).toBeGreaterThanOrEqual(4);
    expect(fake.calls.every((c) => c.method === "GET" || c.method === "SYNC")).toBe(true);

    // A recorder seeks: installed, then commissioning complete and operating.
    const api = window.__omegaReplay!;
    expect(api.state()).toMatchObject({ ready: true, at: "2026-10-15T07:30:00.000Z", playing: false });
    act(() => void api.seek("2026-10-15T10:19:24Z"));
    await waitFor(() => expect(pill(container)).toBe("Installed"));
    screen.getByRole("region", { name: "Installed" });
    expect(screen.queryByRole("region", { name: "Commissioning" })).toBeNull();

    act(() => void api.next());
    await waitFor(() => expect(pill(container)).toBe("Commissioning"));
    within(screen.getByRole("region", { name: "Commissioning" })).getByText("0/4");

    act(() => void api.seek("2026-10-15T12:40:26Z"));
    await waitFor(() => expect(pill(container)).toBe("Operating"));
    within(screen.getByRole("region", { name: "Commissioning" })).getByText("4/4");
    expect(container.querySelector(".ent-ems-on")).toBeTruthy();
    await waitFor(() => expect(api.state().renderedAt).toBe("2026-10-15T12:40:26.000Z"));
  });

  it("present mode alone: today's page, only the focused cards, in the order asked", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, present: "1", focus: "timeline,rail" })} />);
    await waitFor(() => expect(pill(container)).toBe("Operating"));
    await screen.findByRole("region", { name: "Built from" });
    await waitFor(() => expect(container.querySelector('[data-present-card="timeline"]')?.hasAttribute("data-present-on")).toBe(true));
    const rail = container.querySelector<HTMLElement>('[data-present-card="rail"]')!;
    expect(rail.hasAttribute("data-present-on")).toBe(true);
    expect(rail.style.order).toBe("1");
    expect(container.querySelector('[data-present-card="builtfrom"]')?.hasAttribute("data-present-on")).toBe(false);
    expect(screen.queryByText(/· replay/)).toBeNull();
  });
});
