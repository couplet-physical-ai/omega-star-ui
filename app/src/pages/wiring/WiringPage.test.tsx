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
    expect(screen.getByRole("heading", { name: "Wiring design" })).toBeTruthy();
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
    expect(screen.getByText(/Couldn't update/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Wiring design" })).toBeTruthy();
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
    expect(screen.queryByRole("heading", { name: "Wiring design" })).toBeNull();
    expect(screen.getByText("No cabling planned for Other site yet")).toBeTruthy();
  });
});

describe("Wiring page with designed runs only (production today)", () => {
  beforeEach(() => {
    fake.onQuery = (path, q) => mideast(path, q);
  });

  it("opens the site with the most wiring, not the first by name, and says it in words", async () => {
    const p = props({});
    render(<WiringPage {...p} />);
    await flush();
    await flush();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Middle East deployment/);
    expect(screen.getByText("Deployment")).toBeTruthy();
    expect(screen.queryByText(/Procurement/)).toBeNull();
    expect(screen.getByText("4 cable runs designed · none pulled yet · 298 m")).toBeTruthy();
    expect(screen.getByText("Under construction")).toBeTruthy();
    // The site code is only in the closed Technical details.
    expect((screen.getByText("X04R1-SITE-SIM-MIDEAST-01").closest("details") as HTMLDetailsElement).open).toBe(false);
    expect(p.setTitle).toHaveBeenLastCalledWith("Wiring · Middle East deployment site");
    // The switcher names sites without "(sim)" tails and says what each holds.
    const sw = screen.getByRole("combobox", { name: "Site" }) as HTMLSelectElement;
    expect([...sw.options].map((o) => o.textContent)).toEqual(["Austin Lighthouse – Nucleus · No wiring yet", "Middle East deployment site · 4 runs · 0 pulled · 140 km kit"]);
    expect(sw.value).toBe(MIDEAST_ID);
  });

  it("shows designed runs as not pulled, hives counted from 1, the detail inline", async () => {
    const p = props({ site: MIDEAST_ID, groups: "slot-c5" });
    const view = render(<WiringPage {...p} />);
    await flush();
    await flush();
    expect(screen.queryByText(/No cable runs/)).toBeNull();
    const runs = screen.getByRole("region", { name: /^Runs/ });
    // run code "…:Hive-0:power" is the position HIVE-1
    expect(within(runs).getAllByText("Trench tap → Hive 1").length).toBe(2);
    expect(within(runs).getAllByText("Not pulled").length).toBeGreaterThan(0);
    expect(within(runs).queryByText(/run:unit/)).toBeNull();
    fireEvent.click(within(runs).getAllByText("Trench tap → Hive 1")[0]);
    expect(p.setParams).toHaveBeenLastCalledWith({ conn: expect.stringMatching(/^fl:/) });
    const conn = (p.setParams as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0].conn as string;
    view.rerender(<WiringPage {...props({ site: MIDEAST_ID, groups: "slot-c5", conn })} />);
    const detail = screen.getByRole("region", { name: /^Run Trench tap → Hive 1/ });
    expect(within(detail).getByText("Cable not chosen yet")).toBeTruthy();
    expect(within(detail).getByText("No test result yet")).toBeTruthy();
    expect(within(detail).queryByText("Open record")).toBeNull();
  });

  it("shows one Materials table with the kit, the design and the gap, even with no connections", async () => {
    render(<WiringPage {...props({ site: MIDEAST_ID })} />);
    await flush();
    await flush();
    const mats = screen.getByRole("region", { name: /Materials/ });
    const row = within(mats).getByText("Hive control/comms cable").closest("tr")!;
    expect(within(row).getByText("55.6 km")).toBeTruthy();
    // Several lines over the design: one roll-up line, each row keeps its ratio (R3 P2 12).
    expect(within(row).getByText(/^About \d+× the design$/)).toBeTruthy();
    expect(within(mats).getByText(/The kit holds far more cable than the design on .* lines\. Check the kit\./)).toBeTruthy();
    expect(within(row).getByText("SIM-CBL-HIVE-CONTROL")).toBeTruthy();
    expect(within(mats).getByText("Block trunk cable")).toBeTruthy();
    expect(within(mats).getByText(/Cable not chosen yet/)).toBeTruthy();
    expect(screen.queryByText(/wiring omegastar-evidence/)).toBeNull();
    // The runs are designed (from the site layout), so the note and the next step don't contradict the header (R3 P1-9).
    expect(screen.getByText(/published for this site/).textContent).toBe("No electrical wiring design is published for this site yet: the runs above come from the site layout.");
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
