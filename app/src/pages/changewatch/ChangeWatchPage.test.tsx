import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mirror, setDataBackend, SIGNED_OUT } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { MOCK_ACTORS, MockServer, type Draft } from "../../omega/changewatch/__tests__/mockServer";
import type { PageProps } from "../types";
import type { ToolContext } from "../toolTypes";
import ChangeWatchPage from "./ChangeWatchPage";
import { createSession, disposeAllSessions, registerSession } from "./session";
import { changewatchTools } from "./tools";

const h = vi.hoisted(() => ({ server: null as null | { connect: (x: never) => unknown } }));
vi.mock("../../omega/changewatch/transport", async (orig) => {
  const m = await orig<typeof import("../../omega/changewatch/transport")>();
  return { ...m, transportKind: () => "web", liveConnect: () => (handlers: never) => h.server!.connect(handlers) };
});

const SERIAL = "01a0e827-8820-798d-a6cc-dea10aac7eb2";
let srv: MockServer;
let fake: FakeData;

const d = (over: Partial<Draft> = {}): Draft => ({
  op: "edit", action: "serial.status_changed", entity_type: "serial", entity_id: SERIAL, label: "P3-000241", summary: "Status changed to built",
  changes: [{ field: "status", from: "in_build", to: "built" }], actor: MOCK_ACTORS.felipe, scenario: null, link: { type: "serial", id: SERIAL }, ...over,
});

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-cw", page: { kind: "changewatch", params }, title: "ChangeWatch", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Operations", icon: "wrench", color: "blue", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".cw-row[data-seq]")];
const rowFor = (seq: number) => document.querySelector<HTMLElement>(`.cw-row[data-seq="${seq}"]`);
/** The REST query string back to the mock server's filters. */
function asFilters(q: Record<string, unknown>) {
  const arr = (k: string) => (typeof q[k] === "string" && q[k] ? String(q[k]).split(",") : undefined);
  const n = (k: string) => (q[k] == null ? undefined : Number(q[k]));
  return { entity_type: arr("entity_type"), op: arr("op") as never, actor_kind: arr("actor_kind") as never, q: q.q as string | undefined, before: n("before"), after: n("after"), limit: n("limit") };
}
const list = () => document.querySelector<HTMLElement>(".cw-scroller")!;
const focusOf = (seq: number) => ({ kind: "os.entity", params: { type: "serial", id: expect.any(String), focus: `audit:${seq}` } });

beforeEach(() => {
  mirror.dispose();
  localStorage.clear();
  srv = new MockServer({ historyMinutes: 0, latencyMs: 0 });
  h.server = srv as never;
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  fake.onQuery = (_path, q) => srv.list(asFilters(q ?? {}));
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  disposeAllSessions();
  mirror.dispose();
  setDataBackend(null);
});

describe("changewatch", () => {
  it("each change is a sentence; a burst shows its count and expands", async () => {
    const now = Date.now();
    srv.write([d({ summary: "Step 1/3 · Frame squared — pass" }), d({ summary: "Step 2/3 · Mount PCU — pass" }), d({ summary: "Step 3/3 · Torque check — pass" })], now - 4000);
    srv.write([d({ op: "add", action: "lot.created", entity_type: "lot", entity_id: "l1", label: "LOT-2026-1003", summary: "Lot received", changes: [], link: { type: "lot", id: "l1" }, actor: MOCK_ACTORS.sam })], now - 1000);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await screen.findByText("LOT-2026-1003 was received");
    const lot = rowFor(4)!;
    expect(within(lot).getByText("Sam Okafor")).toBeTruthy();
    expect(lot.getAttribute("aria-label")).toMatch(/^LOT-2026-1003 was received, Sam Okafor, /);
    expect(document.body.textContent).not.toMatch(/\bEVENT\b|\bEDIT\b/);
    const burst = rowFor(3)!;
    expect(within(burst).getByText("P3 #000241 was built")).toBeTruthy();
    expect(within(burst).getByText("3 changes")).toBeTruthy();
    expect(burst.querySelector(".cw-code")).toBeNull(); // no half code in the row: the details have it whole (R1 #43)
    fireEvent.click(within(burst).getByRole("button", { name: "Show all 3" }));
    await waitFor(() => expect(document.querySelectorAll(".cw-row.child").length).toBe(2));
    expect(document.querySelector(".cw-conn")!.textContent).toContain("Live");
    expect(document.querySelector("h1")!.textContent).toBe("Activity");
    expect(p.setTitle).toHaveBeenCalledWith("Activity");
  });

  it("a live change lands on top with the arrival flash", async () => {
    srv.write([d()], Date.now() - 60_000);
    render(<ChangeWatchPage {...props()} />);
    await waitFor(() => expect(rowFor(1)).toBeTruthy());
    expect(rowFor(1)!.classList.contains("flash")).toBe(false); // history doesn't flash
    act(() => void srv.write([d({ entity_id: "x2", label: "P3-000242", link: { type: "serial", id: "x2" } })]));
    await waitFor(() => expect(rowFor(2)).toBeTruthy());
    expect(rowFor(2)!.classList.contains("flash")).toBe(true);
    expect(rows()[0].dataset.seq).toBe("2");
  });

  it("a click shows the details; Enter, double-click or Open opens the record on that change", async () => {
    srv.write([d({ action: "scan.recorded", op: "event", entity_type: "scan", entity_id: "sc1", label: "P3-000241", summary: "RFID scan at LINE-2", link: null, changes: [] })], Date.now() - 9000);
    srv.write([d()]);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rowFor(2)).toBeTruthy());
    fireEvent.click(rowFor(2)!);
    const drawer = await screen.findByRole("complementary", { name: "Change details" });
    expect(within(drawer).getByRole("heading", { name: "P3 #000241 was built" })).toBeTruthy();
    expect(within(drawer).getByText("Technical details")).toBeTruthy();
    expect(p.open).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(list()); // j/k keep working after a click
    fireEvent.keyDown(list(), { key: "Enter" });
    await waitFor(() => expect(p.open).toHaveBeenCalledWith(focusOf(2)));
    fireEvent.doubleClick(rowFor(2)!);
    await waitFor(() => expect(p.open).toHaveBeenCalledTimes(2));
    fireEvent.click(within(drawer).getByRole("button", { name: /Open this (serial|unit)/i }));
    await waitFor(() => expect(p.open).toHaveBeenCalledTimes(3));
    fireEvent.click(rowFor(1)!);
    await waitFor(() => expect(within(screen.getByRole("complementary", { name: "Change details" })).getByText(/"action": "scan.recorded"/)).toBeTruthy());
    fireEvent.keyDown(list(), { key: "Enter" }); // no record to open: stays on the details
    expect(p.open).toHaveBeenCalledTimes(3);
  });

  it("j/k move the selection after a mouse click, and Enter opens it", async () => {
    srv.write([d({ entity_id: "a", link: { type: "serial", id: "a" } })], Date.now() - 9000);
    srv.write([d({ entity_id: "b", link: { type: "serial", id: "b" } })], Date.now() - 5000);
    srv.write([d({ entity_id: "c", link: { type: "lot", id: "c" }, entity_type: "lot" })], Date.now() - 1000);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBe(3));
    fireEvent.click(rowFor(3)!);
    fireEvent.keyDown(document.activeElement!, { key: "j" });
    fireEvent.keyDown(document.activeElement!, { key: "j" });
    fireEvent.keyDown(document.activeElement!, { key: "k" });
    expect(rowFor(2)!.getAttribute("aria-selected")).toBe("true");
    expect(list().getAttribute("aria-activedescendant")).toBe(rowFor(2)!.id);
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: "b", focus: "audit:2" } }));
  });

  it("filters: the strip (areas, People), the Filter menu and search, instantly; people count right", async () => {
    srv.write([d({ actor: MOCK_ACTORS.qrSim, scenario: "omega-demo/QRSIM-0003", entity_id: "q", label: "P3-QRSIM-0003", link: { type: "serial", id: "q" } })], Date.now() - 9000);
    srv.write([d({ actor: MOCK_ACTORS.claude, entity_id: "k", label: "P3-000300", link: { type: "serial", id: "k" } })], Date.now() - 7000);
    srv.write([d({ op: "add", action: "ncr.created", entity_type: "ncr", entity_id: "n", label: "NCR-000014-S", summary: "Cracked receiver lens", link: { type: "ncr", id: "n" } })], Date.now() - 5000);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBe(3));
    // An agent acting for a person (claude-code for farce@) is that person's change (R1 #25).
    const people = screen.getByRole("button", { name: /^People, 2 changes/ });
    fireEvent.click(people);
    expect(people.getAttribute("aria-pressed")).toBe("true");
    expect(rows().map((r) => r.dataset.seq)).toEqual(["3", "2"]);
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith(expect.objectContaining({ stage: "people" })));
    fireEvent.click(people);
    // All three are manufacturing records (serials, an NCR).
    fireEvent.click(screen.getByRole("button", { name: /^Manufacturing, 3 changes/ }));
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /^Procurement/ }));
    expect(rows()).toHaveLength(0);
    expect(screen.getByText(/No matching changes|Looking further back/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Procurement/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Filter/ }));
    fireEvent.click(screen.getByRole("button", { name: /Only agents & simulations/ }));
    expect(rows().map((r) => r.dataset.seq)).toEqual(["1"]);
    fireEvent.click(screen.getByRole("button", { name: /Only agents & simulations/ }));
    fireEvent.click(screen.getByRole("button", { name: /Hide simulated/ }));
    expect(rows().map((r) => r.dataset.seq)).toEqual(["3", "2"]);
    expect(localStorage.getItem("omega.changewatch.hideSims")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: /Hide simulated/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search changes" }), { target: { value: "lens" } });
    expect(rows().map((r) => r.dataset.seq)).toEqual(["3"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(rows().length).toBe(3);
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith(expect.objectContaining({ q: "", who: "", stage: "" })));
  });

  it("a reused tab follows a link's new filters (a Dashboard's Activity), not only the ones it opened with", async () => {
    srv.write([d({ entity_id: "k", label: "P3-000300", link: { type: "serial", id: "k" } })], Date.now() - 7000);
    srv.write([d({ op: "add", action: "lot.created", entity_type: "lot", entity_id: "l1", label: "LOT-2026-1003", summary: "Lot received", changes: [], link: { type: "lot", id: "l1" } })], Date.now() - 5000);
    const p = props({ q: "P3-000300" });
    const { rerender } = render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().map((r) => r.dataset.seq)).toEqual(["1"]));
    const { activityParams } = await import("./area");
    rerender(<ChangeWatchPage {...p} tab={{ ...p.tab, page: { kind: "changewatch", params: { q: "P3-000300", ...activityParams("procurement") } } }} />);
    await waitFor(() => expect(rows().map((r) => r.dataset.seq)).toEqual(["2"]));
    expect(screen.getByRole("button", { name: /^Procurement, 1 change/ }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("textbox", { name: "Search changes" }) as HTMLInputElement).value).toBe("");
    // space= (tools) works the same.
    rerender(<ChangeWatchPage {...p} tab={{ ...p.tab, page: { kind: "changewatch", params: { stage: "", space: "manufacturing" } } }} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Manufacturing, 1 change/ }).getAttribute("aria-pressed")).toBe("true"));
    // The page's own choices aren't undone by its own params arriving late.
    fireEvent.click(screen.getByRole("button", { name: /^Manufacturing/ }));
    rerender(<ChangeWatchPage {...p} tab={{ ...p.tab, page: { kind: "changewatch", params: { stage: "", space: "manufacturing" } } }} />);
    expect(screen.getByRole("button", { name: /^Manufacturing/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("a machine repeating itself is one run row that expands; older days fold", async () => {
    const now = Date.now();
    for (let i = 0; i < 6; i++)
      srv.write([d({ actor: MOCK_ACTORS.qrSim, action: "stock_move.recorded", op: "event", entity_type: "stock_move", entity_id: `m${i}`, label: `LOT-${i}`, summary: "Moved", changes: [], link: { type: "lot", id: `m${i}` } })], now - 60_000 * (6 - i));
    srv.write([d()], now - 1000);
    render(<ChangeWatchPage {...props()} />);
    await waitFor(() => expect(document.querySelector(".cw-row.run")).toBeTruthy());
    const run = document.querySelector<HTMLElement>(".cw-row.run")!;
    expect(run.textContent).toContain("+5 more");
    expect(rows().map((r) => r.dataset.seq)).toEqual(["7"]);
    fireEvent.click(run);
    await waitFor(() => expect(rows()).toHaveLength(7));
    fireEvent.keyDown(list(), { key: "ArrowLeft" });
    await waitFor(() => expect(rows()).toHaveLength(1));
    const day = document.querySelector<HTMLElement>(".cw-row.day")!;
    expect(day.getAttribute("aria-label")).toMatch(/^(Today|Yesterday), 7 changes$/);
    fireEvent.click(day);
    await waitFor(() => expect(document.querySelectorAll(".cw-row.run, .cw-row[data-seq]")).toHaveLength(0));
  });

  it("Load older pages back through history with the same filters", async () => {
    const t0 = Date.now() - 3_600_000;
    for (let i = 0; i < 400; i++) srv.write([d({ entity_id: `s${i}`, label: `P3-${String(i).padStart(6, "0")}`, link: { type: "serial", id: `s${i}` } })], t0 + i * 1000);
    render(<ChangeWatchPage {...props()} />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    const scroller = list();
    scroller.scrollTop = 1e7;
    fireEvent.scroll(scroller);
    const more = await screen.findByRole("button", { name: "Load older" });
    fireEvent.click(more);
    await waitFor(() => expect(document.querySelector(".cw-row.more")!.textContent).toMatch(/beginning of the history/));
    expect(document.querySelector(".cw-foot")).toBeNull();
  });

  it("pause holds new changes with a count; resume shows them; the tab remembers", async () => {
    srv.write([d()], Date.now() - 9000);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }));
    act(() => void srv.write([d({ entity_id: "y", label: "P3-000250", link: { type: "serial", id: "y" } }), d({ entity_id: "z", label: "P3-000251", link: { type: "serial", id: "z" } })]));
    await waitFor(() => expect(document.querySelector(".cw-conn")!.textContent).toContain("Paused · 2 new"));
    expect(rows().length).toBe(1);
    expect(screen.getByRole("button", { name: /Resume/ }).className).toContain("primary");
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith(expect.objectContaining({ paused: "1" })));
    fireEvent.click(screen.getByRole("button", { name: "2 new changes" }));
    await waitFor(() => expect(rows().length).toBe(3));
  });

  it("virtualized: 10,000 changes render only the rows in view, and scrolling swaps them", async () => {
    const t0 = Date.now() - 10_000 * 3000;
    for (let i = 0; i < 10_000; i++) srv.write([d({ entity_id: `s${i}`, label: `P3-${String(i).padStart(6, "0")}`, link: { type: "serial", id: `s${i}` } })], t0 + i * 3000);
    const p = props();
    const started = performance.now();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    expect(performance.now() - started).toBeLessThan(5000);
    const s = createSession("t-other", srv.connect as never, "web", 10_000);
    await waitFor(() => expect(s.feed.size).toBe(10_000));
    s.dispose();
    expect(rows().length).toBeLessThan(60);
    const first = rows()[0].dataset.seq;
    list().scrollTop = 60 * 150;
    fireEvent.scroll(list());
    await waitFor(() => expect(rows()[0].dataset.seq).not.toBe(first));
    expect(rows().length).toBeLessThan(60);
  });

  it("signed out of Omegastar: only the sign-in card, no demo and no rows", async () => {
    fake.setStatus({ ...SIGNED_OUT, serverUrl: "https://omegastar.test" });
    srv.write([d()]);
    render(<ChangeWatchPage {...props()} />);
    await screen.findByRole("button", { name: /Sign in/ });
    // The sign-in card's own offline demo-workspace entry (demo/DemoEntry) is the only "demo" on the page: no demo feed.
    expect(screen.queryAllByText(/demo/i).filter((el) => !el.closest(".demo-entry"))).toEqual([]);
    expect(screen.queryByRole("button", { name: /Pause/ })).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it("an empty feed says it is quiet, not loading; the connection pill says Live", async () => {
    render(<ChangeWatchPage {...props()} />);
    await screen.findByText(/^All quiet/);
    await waitFor(() => expect(document.querySelector(".cw-conn")?.textContent).toMatch(/Live/));
    expect(rows()).toHaveLength(0);
    act(() => void srv.write([d()]));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByText(/^All quiet/)).toBeNull();
  });
});

describe("changewatch_list", () => {
  const tool = changewatchTools[0];
  const ctx = (tab: string | null): ToolContext => ({ findTab: vi.fn(async () => (tab ? ({ id: tab } as never) : null)) }) as unknown as ToolContext;

  it("reads what an open tab holds, filtered like the page", async () => {
    srv.write([d(), d({ actor: MOCK_ACTORS.qrSim, scenario: "omega-demo/QRSIM-0003" }), d({ op: "add", entity_type: "lot", entity_id: "l", label: "LOT-1" })]);
    const s = createSession("t-tool", srv.connect as never, "web");
    const off = registerSession(s);
    await waitFor(() => expect(s.feed.size).toBe(3));
    const all = (await tool.run({}, ctx("t-tool"))) as { items: { seq: number }[]; source: string; tab: string };
    expect(all.items.map((e) => e.seq)).toEqual([3, 2, 1]);
    expect(all.source).toBe("the open ChangeWatch tab");
    const sims = (await tool.run({ who: "sims", limit: 5 }, ctx("t-tool"))) as { items: { seq: number; scenario?: string; open?: unknown }[] };
    expect(sims.items).toEqual([expect.objectContaining({ seq: 2, scenario: "omega-demo/QRSIM-0003", open: { kind: "os.entity", type: "serial", id: SERIAL } })]);
    const lots = (await tool.run({ op: ["add"], entity_type: "lot" }, ctx("t-tool"))) as { items: { seq: number }[] };
    expect(lots.items.map((e) => e.seq)).toEqual([3]);
    off();
    s.dispose();
  });

  it("with no tab open asks Omegastar; signed out it says so", async () => {
    srv.write([d(), d()]);
    fake.onQuery = (path, q) => {
      expect(path).toBe("/changewatch");
      expect(q).toMatchObject({ limit: 2, op: "edit" });
      return srv.list({ limit: 2 });
    };
    const out = (await tool.run({ limit: 2, op: ["edit"] }, ctx(null))) as { items: { seq: number }[]; head: number };
    expect(out.items.map((e) => e.seq)).toEqual([2, 1]);
    expect(out.head).toBe(2);
    fake.setStatus({ ...SIGNED_OUT, serverUrl: "https://omegastar.test" });
    await expect(tool.run({}, ctx(null))).rejects.toThrow(/Not signed in/);
  });
});
