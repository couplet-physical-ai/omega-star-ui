import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageProps } from "../types";
import { evidenceFixture } from "./__tests__/evidenceFixture";

const calls = vi.hoisted(() => ({ sites: vi.fn(), data: vi.fn() }));
vi.mock("../../shell/agent/store", () => ({ useSettings: () => [{ omegastar: { url: "http://127.0.0.1:8080" }, secrets: {} }] }));
vi.mock("../../omega/osRest", async (importOriginal) => ({ ...await importOriginal<typeof import("../../omega/osRest")>(), omegastarReady: () => true }));
vi.mock("./data", async (importOriginal) => ({ ...await importOriginal<typeof import("./data")>(), loadSites: calls.sites, loadWiring: calls.data, newestWiredSite: async () => "s1" }));
import WiringPage from "./WiringPage";

const site = { id: "s1", code: "X04R1-WIR-BENCH-01", name: "Wiring bench" };
const data = () => ({ site, connections: [], fls: [], bom: null, bomError: null, truncated: [], evidence: structuredClone(evidenceFixture) });
const props = (visible = true) => ({ tab: { page: { params: { site: "s1" } } }, space: { name: "Deployment" }, visible, open: vi.fn(), setParams: vi.fn(), setTitle: vi.fn() }) as unknown as PageProps;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe("Wiring page live-read lifecycle", () => {
  it("shows design evidence before runs exist and pauses refresh while hidden", async () => {
    vi.useFakeTimers();
    calls.sites.mockResolvedValue([site]);
    calls.data.mockResolvedValue(data());
    const view = render(<WiringPage {...props()} />);
    await flush();
    expect(screen.getByText("19.92 kW")).toBeTruthy();
    expect(screen.getByText("No cable runs at Wiring bench")).toBeTruthy();
    expect(calls.data).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
    view.rerender(<WiringPage {...props(false)} />);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
  });
  it("never stacks timer reads and labels retained records on refresh failure", async () => {
    vi.useFakeTimers();
    calls.sites.mockResolvedValue([site]);
    let reject!: (error: Error) => void;
    calls.data.mockResolvedValueOnce(data()).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    render(<WiringPage {...props()} />);
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(calls.data).toHaveBeenCalledTimes(2);
    await act(async () => reject(new Error("Read failed")));
    expect(screen.getByText(/displayed records may be stale/)).toBeTruthy();
    expect(screen.getByText("19.92 kW")).toBeTruthy();
  });
  it("discards a response from a previous selected site", async () => {
    calls.sites.mockResolvedValue([site, { ...site, id: "s2", name: "Other site" }]);
    let resolve!: (value: ReturnType<typeof data>) => void;
    calls.data.mockImplementationOnce(() => new Promise((done) => { resolve = done; })).mockResolvedValueOnce({ ...data(), site: { ...site, id: "s2", name: "Other site" }, evidence: { evidence: null, error: null, rejected: 0, truncated: false } });
    const view = render(<WiringPage {...props()} />);
    await flush();
    const next = props();
    next.tab.page.params = { site: "s2" };
    view.rerender(<WiringPage {...next} />);
    await flush();
    await act(async () => resolve(data()));
    expect(screen.queryByText("19.92 kW")).toBeNull();
    expect(screen.getByText("No cable runs at Other site")).toBeTruthy();
  });
});
