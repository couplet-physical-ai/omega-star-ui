import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, type OsMirror, type QueryParams } from "../data";
import { fakeData, signedInStatus, type FakeData } from "../data/fake";
import EntityPage from "../../pages/entity/EntityPage";
import type { PageProps } from "../../pages/types";
import { spanText } from "../../pages/entity/cycles";
import { when } from "../../pages/entity/parts";
import { displayZone, setDisplayZone } from "./clock";
import { parseReplayParams } from "./params";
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

/** Cards by their stable hook (dom.ts tags the frame's status pill; the page's own cards carry theirs). */
const card = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[data-present-card="${name}"]`);
const pill = (c: HTMLElement) => card(c, "pill")?.textContent;

describe("serial page as of an instant", () => {
  it("renders the hero as it stood when shipped, then seeks to commissioning complete (read-only, real rows only)", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, asOf: "2026-10-15T07:30:00Z", autoplay: "0" })} />);
    await waitFor(() => expect(container.querySelector("[data-replay-ready]")).toBeTruthy());
    await waitFor(() => expect(pill(container)).toBe("Shipped"));
    // The banner (not present mode) names the instant in the kit's format and offers the way back.
    screen.getByText(/Replaying as of Oct 15, 07:30/);
    screen.getByRole("button", { name: "Back to now" });

    // Not installed or commissioned yet; today's details, Tuesday and activity are hidden.
    expect(screen.queryByRole("region", { name: /^Installed/ })).toBeNull();
    expect(card(container, "commissioning")?.querySelector("section")).toBeNull();
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(container.querySelector(".ent-ems-on")).toBeNull();

    const rail = screen.getByRole("region", { name: "Lifecycle" });
    within(rail).getByRole("button", { name: /^Ship: (done|now)/ });
    within(rail).getByRole("button", { name: /^Install: (now|not yet)/ });
    expect(rail.querySelector('[data-state="failed"]')).toBeNull();
    // Inside, cut at the instant: the three kit lots, by name, their codes on the chips' hover.
    await waitFor(() => expect(card(container, "builtfrom")!.querySelector('button.ent-chip[title*="QRS1-E280-6894-00C9"]')).toBeTruthy());
    const tl = screen.getByRole("region", { name: "History" });
    await within(tl).findByText("Shipped to Austin Nucleus site (sim)");
    expect(within(tl).queryByText("Installed on site")).toBeNull();
    expect(container.querySelector('[data-present-card="rail"]')).toBeTruthy();
    expect(container.querySelector('[data-present-card="timeline"]')).toBeTruthy();
    expect(container.querySelector('[data-present-card="pill"]')).toBeTruthy();
    // The frame stamps the hooks itself; today's lede isn't rendered as of a past instant.
    expect(container.querySelector('.ent-head[data-present="header"][data-present-card="header"]')).toBeTruthy();
    expect(container.querySelector('.ent-head .pill[data-present="status"]')?.textContent).toBe("Shipped");
    expect(container.querySelector(".ent-head .h-lede")).toBeNull();

    // The whole history came in once, on the cursor; nothing was written.
    expect(fake.calls.filter((c) => c.path.endsWith("/history") && !c.query?.kinds).length).toBeGreaterThanOrEqual(4);
    expect(fake.calls.every((c) => c.method === "GET" || c.method === "SYNC")).toBe(true);

    // A recorder seeks: installed, then commissioning complete and operating.
    const api = window.__omegaReplay!;
    expect(api.state()).toMatchObject({ ready: true, at: "2026-10-15T07:30:00.000Z", playing: false });
    act(() => void api.seek("2026-10-15T10:19:24Z"));
    await waitFor(() => expect(pill(container)).toBe("Installed"));
    screen.getByRole("region", { name: /^Installed/ });
    expect(card(container, "commissioning")?.querySelector("section")).toBeNull();

    act(() => void api.next());
    await waitFor(() => expect(pill(container)).toBe("Commissioning"));
    await waitFor(() => expect(card(container, "commissioning")?.textContent).toContain("0 of 4 checks"));

    act(() => void api.seek("2026-10-15T12:40:26Z"));
    await waitFor(() => expect(pill(container)).toBe("Operating"));
    await waitFor(() => expect(card(container, "commissioning")?.textContent).toMatch(/Passed /));
    expect(card(container, "commissioning")?.querySelectorAll(".es-check").length).toBe(4);
    within(rail).getByRole("button", { name: /^Operate: now/ });
    await waitFor(() => expect(api.state().renderedAt).toBe("2026-10-15T12:40:26.000Z"));
  });

  it("present mode alone: today's page, only the focused cards, in the order asked", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, present: "1", focus: "timeline,rail" })} />);
    await waitFor(() => expect(pill(container)).toBe("Operating"));
    await waitFor(() => expect(card(container, "builtfrom")?.querySelector("section")).toBeTruthy());
    await waitFor(() => expect(container.querySelector('[data-present-card="timeline"]')?.hasAttribute("data-present-on")).toBe(true));
    const rail = container.querySelector<HTMLElement>('[data-present-card="rail"]')!;
    expect(rail.hasAttribute("data-present-on")).toBe(true);
    expect(rail.style.order).toBe("1");
    expect(container.querySelector('[data-present-card="builtfrom"]')?.hasAttribute("data-present-on")).toBe(false);
    expect(screen.queryByText(/· replay/)).toBeNull();
  });

  it("'today' is the as-of instant's day, not the wall clock's", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, asOf: "2026-10-15T07:30:00Z", autoplay: "0", tz: "UTC" })} />);
    await waitFor(() => expect(pill(container)).toBe("Shipped"));
    // The rail: a stage done on the as-of day reads its clock time, an earlier one its date.
    const subs = () => [...container.querySelectorAll(".sr-g .sr-g-sub")].map((e) => e.textContent ?? "");
    await waitFor(() => expect(subs()).toContain("Oct 14"));
    expect(subs().some((t) => /^\d\d:\d\d$/.test(t))).toBe(true);
    // The timeline (History): dated day headings and clock times, the newest row at the instant.
    const tl = screen.getByRole("region", { name: "History" });
    expect([...tl.querySelectorAll(".es-tl-day")].map((e) => e.textContent)).toEqual(["Thu, Oct 15", "Wed, Oct 14"]);
    expect(tl.querySelector(".ent-tl-when")?.textContent).toBe("07:30");
    expect(within(tl).queryByText(/ago$/)).toBeNull();
  });

  it("&tz= formats every date on the page in that zone (default: the browser's)", async () => {
    expect(parseReplayParams(new URLSearchParams("replay=1&tz=UTC"))?.tz).toBe("UTC");
    expect(parseReplayParams(new URLSearchParams("replay=1&tz=Nowhere/Else"))?.tz).toBeNull();
    expect(parseReplayParams(new URLSearchParams("replay=1"))?.tz).toBeNull();

    boot();
    const { container, unmount } = render(<EntityPage {...props({ type: "serial", id: HERO, asOf: "2026-10-15T07:30:00Z", autoplay: "0", tz: "Asia/Tokyo" })} />);
    await waitFor(() => expect(pill(container)).toBe("Shipped"));
    expect(displayZone()).toBe("Asia/Tokyo");
    const abs = () => [...container.querySelectorAll(".ent-tl-when")].map((e) => e.textContent ?? "");
    await waitFor(() => expect(abs()).toContain("16:30"));
    screen.getByText(/Replaying as of Oct 15, 16:30 Asia\/Tokyo/);
    unmount();
    expect(displayZone()).toBeUndefined();

    setDisplayZone("UTC");
    expect(when("2026-10-15T07:30:00Z", true)).toMatch(/07:30/);
    expect(spanText("2026-10-15T14:00:00Z", "2026-10-15T16:00:00Z")).not.toContain(" – ");
    setDisplayZone("Asia/Tokyo");
    expect(spanText("2026-10-15T14:00:00Z", "2026-10-15T16:00:00Z")).toContain(" – ");
    setDisplayZone(null);
  });

  it("settled() waits for the new instant to be committed and painted; the change pulses and is listed", async () => {
    boot();
    const { container } = render(<EntityPage {...props({ type: "serial", id: HERO, asOf: "2026-10-15T07:30:00Z", autoplay: "0" })} />);
    await waitFor(() => expect(pill(container)).toBe("Shipped"));
    const api = window.__omegaReplay!;
    await waitFor(() => expect(api.state().renderedAt).toBe("2026-10-15T07:30:00.000Z"));

    // Outside act, as a recorder drives it: React renders on its own schedule.
    const s0 = api.seek("2026-10-15T10:19:24Z");
    expect(s0).toMatchObject({ asOf: "2026-10-15T10:19:24.000Z", at: "2026-10-15T10:19:24.000Z", renderedAt: "2026-10-15T07:30:00.000Z" });
    const s1 = await api.settled();
    expect(s1).toMatchObject({ asOf: "2026-10-15T10:19:24.000Z", at: "2026-10-15T10:19:24.000Z", renderedAt: "2026-10-15T10:19:24.000Z" });
    expect(pill(container)).toBe("Installed");
    expect(card(container, "pill")!.classList.contains("omega-pulse")).toBe(true);
    expect(s1.changed).toContain("pill");
    expect(s1.changed).toContain("installed");

    const n = api.next();
    expect(n.at).toBe("2026-10-15T12:39:40.000Z");
    const s2 = await api.settled();
    expect(s2.renderedAt).toBe("2026-10-15T12:39:40.000Z");
    expect(pill(container)).toBe("Commissioning");
    expect(card(container, "commissioning")!.querySelector("section.omega-enter")).toBeTruthy();
    expect(s2.changed).toContain("commissioning");
    expect(s2.changed).not.toContain("installed");
    expect(container.querySelector('[data-present-card="timeline"] li.ent-event.omega-enter')).toBeTruthy();
  });
});
