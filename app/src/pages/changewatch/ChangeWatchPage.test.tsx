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
    space: { id: "operations", name: "Continued Ops", icon: "wrench", color: "blue", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".cw-row")];
const rowFor = (seq: number) => document.querySelector<HTMLElement>(`.cw-row[data-seq="${seq}"]`);

beforeEach(() => {
  mirror.dispose();
  localStorage.clear();
  srv = new MockServer({ historyMinutes: 0, latencyMs: 0 });
  h.server = srv as never;
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  disposeAllSessions();
  mirror.dispose();
  setDataBackend(null);
});

describe("changewatch", () => {
  it("shows the backfill, collapses a burst with its count, and expands it", async () => {
    const now = Date.now();
    srv.write([d({ summary: "Step 1/3 · Frame squared — pass" }), d({ summary: "Step 2/3 · Mount PCU — pass" }), d({ summary: "Step 3/3 · Torque check — pass" })], now - 4000);
    srv.write([d({ op: "add", action: "lot.created", entity_type: "lot", entity_id: "l1", label: "LOT-2026-1003", summary: "Lot received", changes: [], link: { type: "lot", id: "l1" }, actor: MOCK_ACTORS.sam })], now - 1000);
    render(<ChangeWatchPage {...props()} />);
    await screen.findByText("LOT-2026-1003");
    expect(screen.getByText("Step 3/3 · Torque check — pass")).toBeTruthy();
    expect(screen.queryByText("Step 1/3 · Frame squared — pass")).toBeNull();
    const burst = rowFor(3)!;
    expect(within(burst).getByText("×3")).toBeTruthy();
    expect(within(burst).getByText("Edit")).toBeTruthy();
    expect(within(burst).getByText("in build")).toBeTruthy(); // the compact diff: status in build → built
    expect(within(burst).getByText("built")).toBeTruthy();
    fireEvent.click(within(burst).getByRole("button", { name: "Show all 3" }));
    expect(await screen.findByText("Step 1/3 · Frame squared — pass")).toBeTruthy();
    expect(document.querySelectorAll(".cw-row.child").length).toBe(2);
    expect(document.querySelector(".cw-conn")!.textContent).toContain("Live");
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

  it("a click opens the record in an entity tab; unknown records open the details drawer", async () => {
    srv.write([d({ action: "scan.recorded", op: "event", entity_type: "scan", entity_id: "sc1", label: "P3-000241", summary: "RFID scan at LINE-2", link: null, changes: [] })], Date.now() - 9000);
    srv.write([d()]);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rowFor(2)).toBeTruthy());
    fireEvent.click(rowFor(2)!);
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: SERIAL } }));
    fireEvent.click(rowFor(1)!);
    const drawer = await screen.findByRole("complementary", { name: "Change details" });
    expect(within(drawer).getByText(/"action": "scan.recorded"/)).toBeTruthy();
    expect(p.open).toHaveBeenCalledTimes(1);
  });

  it("j/k move the selection and Enter opens it", async () => {
    srv.write([d({ entity_id: "a", link: { type: "serial", id: "a" } })], Date.now() - 9000);
    srv.write([d({ entity_id: "b", link: { type: "serial", id: "b" } })], Date.now() - 5000);
    srv.write([d({ entity_id: "c", link: { type: "lot", id: "c" }, entity_type: "lot" })], Date.now() - 1000);
    const p = props();
    const { container } = render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBe(3));
    const page = container.querySelector(".page.cw")!;
    fireEvent.keyDown(page, { key: "j" });
    fireEvent.keyDown(page, { key: "j" });
    fireEvent.keyDown(page, { key: "j" });
    fireEvent.keyDown(page, { key: "k" });
    expect(rowFor(2)!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(page, { key: "Enter" });
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: "b" } }));
  });

  it("filters: people vs sims, ops and search, instantly", async () => {
    srv.write([d({ actor: MOCK_ACTORS.qrSim, scenario: "omega-demo/QRSIM-0003", entity_id: "q", label: "P3-QRSIM-0003", link: { type: "serial", id: "q" } })], Date.now() - 9000);
    srv.write([d({ op: "add", action: "ncr.created", entity_type: "ncr", entity_id: "n", label: "NCR-000014-S", summary: "Cracked receiver lens", link: { type: "ncr", id: "n" } })], Date.now() - 5000);
    const p = props();
    render(<ChangeWatchPage {...p} />);
    await waitFor(() => expect(rows().length).toBe(2));
    fireEvent.click(screen.getByRole("radio", { name: /^Sims/ }));
    expect(rows().map((r) => r.dataset.seq)).toEqual(["1"]);
    fireEvent.click(screen.getByRole("radio", { name: /^People/ }));
    expect(rows().map((r) => r.dataset.seq)).toEqual(["2"]);
    fireEvent.click(screen.getByRole("radio", { name: /^All/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search changes" }), { target: { value: "lens" } });
    expect(rows().map((r) => r.dataset.seq)).toEqual(["2"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Search changes" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
    expect(rows().map((r) => r.dataset.seq)).toEqual(["2"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(rows().length).toBe(2);
    await waitFor(() => expect(p.setParams).toHaveBeenCalled());
  });

  it("pause holds new changes with a count; resume shows them", async () => {
    srv.write([d()], Date.now() - 9000);
    render(<ChangeWatchPage {...props()} />);
    await waitFor(() => expect(rows().length).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }));
    act(() => void srv.write([d({ entity_id: "y", link: { type: "serial", id: "y" } }), d({ entity_id: "z", link: { type: "serial", id: "z" } })]));
    await screen.findByText("2 new");
    expect(rows().length).toBe(1);
    expect(document.querySelector(".cw-banner")!.textContent).toContain("2 new changes waiting");
    fireEvent.click(document.querySelector(".cw-pause")!);
    await waitFor(() => expect(rows().length).toBe(3));
  });

  it("virtualized: 10,000 changes render only the rows in view, and scrolling swaps them", async () => {
    const t0 = Date.now() - 10_000 * 3000;
    for (let i = 0; i < 10_000; i++) srv.write([d({ entity_id: `s${i}`, label: `P3-${String(i).padStart(6, "0")}`, link: { type: "serial", id: `s${i}` } })], t0 + i * 3000);
    const p = props();
    const started = performance.now();
    const { container } = render(<ChangeWatchPage {...p} />);
    // The subscribe asks for the default backfill; fill the rest as a later page would.
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    expect(performance.now() - started).toBeLessThan(5000);
    const s = createSession("t-other", srv.connect as never, "web", 10_000);
    await waitFor(() => expect(s.feed.size).toBe(10_000));
    s.dispose();
    expect(rows().length).toBeLessThan(60);
    const scroller = container.querySelector<HTMLElement>(".cw-scroller")!;
    const first = rows()[0].dataset.seq;
    scroller.scrollTop = 58 * 150;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(rows()[0].dataset.seq).not.toBe(first));
    expect(rows().length).toBeLessThan(60);
  });

  it("signed out of Omegastar: only the sign-in card, no demo and no rows", async () => {
    fake.setStatus({ ...SIGNED_OUT, serverUrl: "https://omegastar.test" });
    srv.write([d()]);
    render(<ChangeWatchPage {...props()} />);
    await screen.findByRole("button", { name: /Sign in/ });
    expect(screen.queryByText(/demo/i)).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it("an empty feed waits cleanly: no placeholder rows, the connection pill says Live", async () => {
    render(<ChangeWatchPage {...props()} />);
    await screen.findByText("Waiting for changes…");
    await waitFor(() => expect(document.querySelector(".cw-waiting .cw-conn")?.textContent).toMatch(/Live/));
    expect(document.querySelectorAll(".cw-conn")).toHaveLength(1);
    expect(rows()).toHaveLength(0);
    act(() => void srv.write([d()]));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByText("Waiting for changes…")).toBeNull();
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
