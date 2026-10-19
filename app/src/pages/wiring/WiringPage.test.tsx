import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { PageProps } from "../types";
import { evidenceFixture } from "./__tests__/evidenceFixture";
import { mideast, MIDEAST_ID, QUIET_ID } from "./__tests__/designedFixture";

type Fn = (...a: unknown[]) => unknown;
const calls = vi.hoisted(() => ({ sites: null as null | Fn, data: null as null | Fn }));
vi.mock("./data", async (importOriginal) => {
  const real = await importOriginal<typeof import("./data")>();
  return {
    ...real,
    loadSites: (...a: Parameters<typeof real.loadSites>) => (calls.sites ? (calls.sites(...a) as ReturnType<typeof real.loadSites>) : real.loadSites(...a)),
    loadWiring: (...a: Parameters<typeof real.loadWiring>) => (calls.data ? (calls.data(...a) as ReturnType<typeof real.loadWiring>) : real.loadWiring(...a)),
  };
});
import WiringPage from "./WiringPage";

let fake: FakeData;
const site = { id: "s1", code: "X04R1-WIR-BENCH-01", name: "Wiring bench", status: "planned", ems_site_id: null, address: "", lat: null, lon: null };
const data = () => ({ site, connections: [], fls: [], bom: null, bomError: null, truncated: [], evidence: structuredClone(evidenceFixture) });
const props = (params: Record<string, string> = { site: "s1" }, visible = true) =>
  ({
    tab: { id: "t1", page: { kind: "deploy.connections", params }, title: "Wiring" },
    space: { id: "procurement", name: "Procurement & inventory" },
    visible,
    open: vi.fn(),
    setParams: vi.fn(),
    setTitle: vi.fn(),
  }) as unknown as PageProps;
const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } });
  fake.onQuery = (path) => {
    if (path === "/connections" || path === "/documents") return { items: [], next_cursor: null };
    throw new OsError("no route", 404);
  };
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  calls.sites = null;
  calls.data = null;
  mirror.dispose();
  clearQueries();
  setDataBackend(null);
});

describe("Wiring page live-read lifecycle", () => {
  it("shows the wiring design before runs exist and pauses refresh while hidden", async () => {
    vi.useFakeTimers();
    calls.sites = vi.fn().mockResolvedValue([site]);
    calls.data = vi.fn().mockResolvedValue(data());
    const view = render(<WiringPage {...props()} />);
    await flush();
    // no runs yet: the design is all there is, so its section opens itself, marked Sim with the hash check as a badge
    const design = screen.getByRole("heading", { name: /^Wiring design/ });
    expect(design.textContent).toMatch(/Unverified/);
    expect(within(design).getByRole("button").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText(/19\.9 kW/).length).toBeGreaterThan(0);
    expect(calls.data).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
    view.rerender(<WiringPage {...props(undefined, false)} />);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
  });

  it("never stacks timer reads and keeps the last read on screen when a refresh fails", async () => {
    vi.useFakeTimers();
    calls.sites = vi.fn().mockResolvedValue([site]);
    let reject!: (error: Error) => void;
    calls.data = vi
      .fn()
      .mockResolvedValueOnce(data())
      .mockImplementationOnce(() => new Promise((_, fail) => (reject = fail)));
    render(<WiringPage {...props()} />);
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
    await act(async () => reject(new Error("Read failed")));
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn't update this site's wiring/);
    expect(screen.getByRole("heading", { name: /^Wiring design/ })).toBeTruthy();
  });

  it("discards a response from a previously selected site", async () => {
    const other = { ...site, id: "s2", name: "Other site" };
    calls.sites = vi.fn().mockResolvedValue([site, other]);
    let resolve!: (value: ReturnType<typeof data>) => void;
    calls.data = vi
      .fn()
      .mockImplementationOnce(() => new Promise((done) => (resolve = done)))
      .mockResolvedValueOnce({ ...data(), site: other, evidence: { evidence: null, error: null, rejected: 0, truncated: false } });
    const view = render(<WiringPage {...props()} />);
    await flush();
    view.rerender(<WiringPage {...props({ site: "s2" })} />);
    await flush();
    await act(async () => resolve(data()));
    expect(screen.queryByText(/19\.9 kW/)).toBeNull();
    expect(screen.getByText("No cabling planned for Other site yet")).toBeTruthy();
  });
});

describe("Wiring page with designed runs only (production today)", () => {
  beforeEach(() => {
    fake.onQuery = (path, q) => mideast(path, q);
  });

  it("opens the site with the most wiring, not the first by name, with one header and the cable's life as a strip", async () => {
    const p = props({});
    render(<WiringPage {...p} />);
    await flush();
    await flush();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toMatch(/^Wiring & cables/);
    // no eyebrow, lede, next step or technical details; the site's state is one badge
    expect(screen.queryByText("Deployment")).toBeNull();
    expect(screen.queryByText(/cable runs designed/)).toBeNull();
    expect(screen.queryByText("Technical details")).toBeNull();
    expect(screen.queryByText("X04R1-SITE-SIM-MIDEAST-01")).toBeNull();
    // the stage in Sites' words: Building, not the record's "Under construction"
    expect(screen.getByText("Building")).toBeTruthy();
    expect(screen.queryByText("Under construction")).toBeNull();
    expect(p.setTitle).toHaveBeenLastCalledWith("Wiring · Middle East deployment site");
    const strip = screen.getByRole("group", { name: /Cable life/ });
    expect(within(strip).getByRole("button", { name: /^Planned, 4 runs/ })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: /^Tested, 0 runs/ })).toBeTruthy();
    // The switcher names sites without "(sim)" tails and says what each holds.
    const sw = screen.getByRole("combobox", { name: "Site" }) as HTMLSelectElement;
    expect([...sw.options].map((o) => o.textContent)).toEqual(["Austin Lighthouse – Nucleus · No wiring yet", "Middle East deployment site · 4 cables"]);
    expect(sw.value).toBe(MIDEAST_ID);
    fireEvent.click(within(strip).getByRole("button", { name: /^Pulled/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ stage: "pulled", status: "", conn: "" });
  });

  it("groups runs by unit, one line each, hives counted from 1, codes only on hover", async () => {
    const p = props({ site: MIDEAST_ID, groups: "slot-c5" });
    render(<WiringPage {...p} />);
    await flush();
    await flush();
    const runs = screen.getByRole("region", { name: "Runs" });
    const open = within(runs).getAllByRole("button", { expanded: true });
    expect(open).toHaveLength(1);
    expect(open[0].textContent).toMatch(/m$/);
    // run code "…:Hive-0:power" is the position HIVE-1; Planned is the quiet default, so no badge
    const row = within(runs).getByText("LV power to Hive 1").closest(".f-row") as HTMLElement;
    expect(row.textContent).not.toMatch(/Planned|Not pulled/);
    expect(row.getAttribute("title")).toMatch(/Cable not chosen yet · No test result yet/);
    expect(within(runs).getByText("Control to Hive 1")).toBeTruthy();
    expect(within(runs).queryByText(/run:unit/)).toBeNull();
    // designed runs have no record to open
    expect(row.tagName).toBe("DIV");
    // a stage filter keeps only its runs
    cleanup();
    render(<WiringPage {...props({ site: MIDEAST_ID, stage: "tested" })} />);
    await flush();
    await flush();
    expect(screen.getByText(/No run/)).toBeTruthy();
  });

  it("keeps Materials and the wiring design collapsed after the runs; Materials is one small table", async () => {
    render(<WiringPage {...props({ site: MIDEAST_ID })} />);
    await flush();
    await flush();
    const head = screen.getByRole("heading", { name: /^Materials/ });
    // Several lines over the design: one badge, each row keeps its ratio (R3 P2 12).
    expect(head.textContent).toMatch(/over design/);
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(within(head).getByRole("button"));
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").length).toBeLessThanOrEqual(6);
    const row = within(table).getByText("Hive control/comms cable").closest("tr")!;
    expect(within(row).getByText("55.6 km")).toBeTruthy();
    expect(within(row).getByText(/^About \d+× the design$/)).toBeTruthy();
    expect(row.querySelector("td")?.getAttribute("title")).toMatch(/SIM-CBL-HIVE-CONTROL/);
    expect(within(table).getByText("Block trunk cable")).toBeTruthy();
    expect(screen.queryByText(/wiring omegastar-evidence/)).toBeNull();
    // No design published: a badge says so; opened, one line that doesn't contradict the runs (R3 P1-9).
    const design = screen.getByRole("heading", { name: /^Wiring design/ });
    expect(design.textContent).toMatch(/Not published/);
    fireEvent.click(within(design).getByRole("button"));
    expect(screen.getByText(/published for this site/).textContent).toBe("No electrical wiring design is published for this site yet: the cables above come from the site layout.");
  });

  it("says plainly when a site has nothing yet and points at the one that does", async () => {
    const p = props({ site: QUIET_ID });
    render(<WiringPage {...p} />);
    await flush();
    await flush();
    expect(screen.getByText("No cabling planned for Austin Lighthouse – Nucleus yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See Middle East deployment site" }));
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ site: MIDEAST_ID }));
  });
});
