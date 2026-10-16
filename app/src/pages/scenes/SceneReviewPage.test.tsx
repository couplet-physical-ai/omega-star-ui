import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import type { PageProps } from "../types";
import { assetUrl, isMain, loadEvidence, scopedUnits, type Evidence } from "./evidence";
import SceneReviewPage from "./SceneReviewPage";

const serialId = "01a05bfb-7000-797e-87ef-7f386e9c1687";
const unit = "X04R1-P3-SIM-0001";
const source: Evidence = {
  schema: "exowatt.canvas-scene-evidence/1",
  beats: ["orb", "survey"].map((id) => ({ id, title: id === "orb" ? "Orb source" : "Survey", lead: "Recorded simulation", rows: ["sim-3", "os-3"], media: ["film-d"], sources: ["orb-project"], orb: "Local Orb lock; cloud pending", main: "Timestamped main evidence", next_acceptance: "Hosted resource publication pending" })),
  rows: [{ id: "sim-3", owner: "Puranjay", status: "done", scope: "recorded_simulation", summary: "Accepted capture" }, { id: "os-3", owner: "Puranjay", status: "in_progress", scope: "simulation", summary: "Native publication pending" }],
  media: { "film-d": { available: true, label: "Delivered film", classification: "recorded simulation", source: "Existing delivered film" } },
  sources: { "orb-project": { available: true, label: "Orb project source" } },
  counts: { done: 5, in_progress: 6 }, acceptance_at: "2026-10-15T23:16:00Z", acceptance_source: { current: true, kind: "live_tracker" },
  canvas_readback: { saved: false, note: "Fresh Mac readback pending" },
  main_chain: { pulled_at: "2026-10-15T23:06:10Z", audit_head: { seq: 10355 }, units: { [unit]: { slot: "B00-R0-C0", serial_status: "installed", stage: "commissioned", ids: { serial_id: serialId, ems_system_id: "SIM-EMU-test" } } } },
  main_readback: { ok: true, observed_at: "2026-10-15T23:07:46Z", root_p3_serials: 25, all_serial_records: 200, current_installs: 6, connections: 0 },
};
let fake: ReturnType<typeof fakeData>;
let fetcher: ReturnType<typeof vi.fn>;
const answer = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
function props(params = {}): PageProps {
  return { tab: { id: "scene-tab", page: { kind: "exodyne.scenes", params }, title: "Scenes", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deployment", name: "Deploy", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    visible: true, open: vi.fn(), setParams: vi.fn(), setTitle: vi.fn() };
}
beforeEach(() => {
  mirror.dispose(); clearQueries();
  fake = fakeData({ status: signedInStatus({ serverUrl: "https://omegastar.exowatt.com", account: { email: "reviewer@exowatt.com", personId: "reviewer", name: "Reviewer" } }), mirror: { seq: 1, entities: {} } });
  fake.onQuery = () => ({ id: serialId, serial_no: unit, status: "installed" });
  setDataBackend(fake);
  fetcher = vi.fn().mockImplementation(() => Promise.resolve(answer(source)));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { cleanup(); mirror.dispose(); clearQueries(); setDataBackend(null); vi.unstubAllGlobals(); });

describe("native scene review", () => {
  it("keeps signed-out people behind the existing gate and makes no evidence request", async () => {
    fake.setStatus(SIGNED_OUT);
    render(<SceneReviewPage {...props()} />);
    await screen.findByText("Sign in to Omegastar");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("shows current tracker scope, persists scene selection and opens the existing native timeline without writes", async () => {
    const p = props(); render(<SceneReviewPage {...p} />);
    await screen.findByText(/Puranjay 5 done \/ 6 in progress/);
    expect(screen.getByText("Done · recorded_simulation")).toBeTruthy();
    expect(screen.getByText("In progress · simulation")).toBeTruthy();
    expect(screen.getByText(/components included/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next scene/ }));
    expect(p.setParams).toHaveBeenCalledWith({ scene: "survey" });
    fireEvent.click(await screen.findByRole("button", { name: "Open native serial timeline" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: serialId, at: "timeline" } });
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(fetcher.mock.calls.every(([, opts]) => opts.method === "GET" && opts.credentials === "omit")).toBe(true);
  });
  it("refreshes acceptance without replacing the player; failed refresh removes the current claim", async () => {
    render(<SceneReviewPage {...props()} />);
    await screen.findByText(/Puranjay 5 done \/ 6 in progress/);
    const player = screen.getByLabelText("Recorded simulation");
    fetcher.mockResolvedValueOnce(answer({ ...source, counts: { done: 4, in_progress: 7 } }));
    fireEvent.click(screen.getByRole("button", { name: /Refresh evidence/ }));
    await screen.findByText(/Puranjay 4 done \/ 7 in progress/);
    expect(screen.getByLabelText("Recorded simulation")).toBe(player);
    fetcher.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: /Refresh evidence/ }));
    await screen.findByText("Current evidence unavailable");
    expect(screen.queryByText(/^Live tracker/)).toBeNull();
    expect(screen.getByLabelText("Recorded simulation")).toBe(player);
  });
  it("does not query an unrelated connection or leak out-of-scope native references", async () => {
    fake.setStatus(signedInStatus({ serverUrl: "http://127.0.0.1:8080" }));
    render(<SceneReviewPage {...props()} />);
    await screen.findByText(/This connection is not actual main/);
    expect(screen.queryByRole("button", { name: "Open native serial timeline" })).toBeNull();
    expect(fake.calls).toEqual([]);
    expect(isMain("https://omegastar.exowatt.com.attacker.example")).toBe(false);
    expect(scopedUnits({ ...source.main_chain.units, "REAL-P3-1": source.main_chain.units![unit] })).toHaveLength(1);
    expect(assetUrl("media", "../.env")).toBeNull();
  });
  it("aborts evidence loading when hidden", async () => {
    fetcher.mockImplementation(() => new Promise(() => {}));
    const p=props();const view=render(<SceneReviewPage {...p} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    const signal=fetcher.mock.calls[0][1].signal as AbortSignal;
    view.rerender(<SceneReviewPage {...p} visible={false} />);
    expect(signal.aborted).toBe(true);
  });
  it("offers native survey independently when the local scene adapter is unavailable", async () => {
    fetcher.mockRejectedValue(new Error("local adapter unavailable"));
    render(<SceneReviewPage {...props({ scene: "survey" })} />);
    await screen.findByText("Native survey evidence · actual OmegaStar");
    await screen.findByText(/Native survey unavailable/);
    expect(screen.getByText(/other scene media remains pending in this build/)).toBeTruthy();
    expect(fake.calls.some((call) => call.path === "/documents")).toBe(true);
    expect(fake.calls.every((call) => call.method === "GET")).toBe(true);
  });
  it("rejects the hosted SPA's HTML fallback and unsupported manifest schemas", async () => {
    await expect(loadEvidence(new AbortController().signal, vi.fn().mockResolvedValue(new Response("<html></html>", { headers: { "Content-Type": "text/html" } })))).rejects.toThrow(/not a JSON manifest/);
    await expect(loadEvidence(new AbortController().signal, vi.fn().mockResolvedValue(answer({ schema: "other" })))).rejects.toThrow(/unsupported manifest/);
    await expect(loadEvidence(new AbortController().signal, vi.fn().mockResolvedValue(answer({ ...source, counts: null })))).rejects.toThrow(/unsupported manifest/);
    await expect(loadEvidence(new AbortController().signal, vi.fn().mockResolvedValue(answer({ ...source, beats: [{ ...source.beats[0], media: null }] })))).rejects.toThrow(/unsupported manifest/);
  });
  it("keeps failed main receipts and mismatched native identities pending", async () => {
    fake.onQuery = () => ({ id: serialId, serial_no: "REAL-P3-1", status: "installed" });
    fetcher.mockResolvedValueOnce(answer({ ...source, main_readback: { ok: false, error: "Missing scoped receipt" } }));
    render(<SceneReviewPage {...props()} />);
    await screen.findByText(/Main receipt unavailable/);
    await screen.findByText(/Native identity differs/);
    expect(screen.queryByText(/components included/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open native serial timeline" })).toBeNull();
  });
  it.each([undefined, {}])("keeps absent or empty scoped units pending without a native status claim", async (units) => {
    fetcher.mockResolvedValueOnce(answer({ ...source, main_chain: { ...source.main_chain, units } }));
    render(<SceneReviewPage {...props()} />);
    await screen.findByText(/Pending: scoped X04R1 unit identity/);
    expect(screen.queryByText(/Native serial status/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open native serial timeline" })).toBeNull();
    expect(fake.calls).toEqual([]);
  });
  it("pauses a hidden clip without replacing its element or seeking", async () => {
    const pause=vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(() => {});
    const p=props();const view=render(<SceneReviewPage {...p} />);
    const player=await screen.findByLabelText("Recorded simulation") as HTMLVideoElement;
    player.currentTime=12;
    view.rerender(<SceneReviewPage {...p} visible={false} />);
    expect(pause).toHaveBeenCalled();
    expect(screen.getByLabelText("Recorded simulation")).toBe(player);
    expect(player.currentTime).toBe(12);
    pause.mockRestore();
  });
});
