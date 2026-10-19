import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { robotName } from "./words";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import { NativeSurvey } from "./NativeSurvey";
import { BrowserScanError, loadSurveyFile, SurveyFileError } from "./surveyArtifact";
import { SITE, surveyBlob, surveyDocs, uuid } from "./testScenes";
import { scenesTools } from "./tools";
import { eventRow, vehicleRow } from "./vehicleRecords.test";

vi.mock("./surveyArtifact", async (real) => ({ ...(await real<typeof import("./surveyArtifact")>()), loadSurveyFile: vi.fn() }));
const mismatchText = "The file doesn't match what the survey recorded, so it isn't shown.";
const lidarBody = JSON.parse(surveyDocs[0].body);
lidarBody.artifact = { ...lidarBody.artifact, content_type: "text/csv", sensor_kind: "lidar", path: "bundle/artifacts/robot-0/lidar.csv", size_bytes: 40 };
const lidarDoc = { ...surveyDocs[0], id: uuid(950), blob_id: uuid(850), kind: "survey-lidar", body: JSON.stringify(lidarBody) };
const site = { type: "site" as const, id: SITE, code: "Survey test site" };
const csv = "t_s,x_m,y_m,z_m,ground\n0,1,2,3,1\n1,2,4,5,0\n";
let fake: FakeData;
let lidars: unknown[];
let videos: unknown[];
const revoke = vi.fn();
beforeEach(() => {
  mirror.dispose(); clearQueries();
  videos = surveyDocs.map(({ kind: _kind, schema: _schema, ...doc }) => doc);
  const { kind: _kind, schema: _schema, ...legacyLidar } = lidarDoc;
  lidars = [legacyLidar];
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } });
  fake.onQuery = (path, query) => {
    if (path === "/documents" && query?.entity_id === SITE) return { items: [...videos, ...lidars], next_cursor: null };
    if (path === `/blobs/${lidarDoc.blob_id}`) return { ...surveyBlob(0), id: lidarDoc.blob_id, content_type: "text/csv", size_bytes: 40 };
    const i = surveyDocs.findIndex((doc) => path === `/blobs/${doc.blob_id}`);
    return i >= 0 ? surveyBlob(i) : null;
  };
  setDataBackend(fake);
  vi.mocked(loadSurveyFile).mockResolvedValue({ text: csv, url: "blob:lidar" });
  vi.stubGlobal("URL", class extends URL { static revokeObjectURL = revoke; });
});
afterEach(() => { cleanup(); mirror.dispose(); clearQueries(); setDataBackend(null); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("site vehicles and survey evidence", () => {
  it("waits for play, then follows the run in one vocabulary, and loads the 3D scan only on request", async () => {
    render(<NativeSurvey site={site} visible />);
    expect(await screen.findByRole("heading", { name: "Survey of the Survey test site" })).toBeTruthy();
    const video = await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    expect(screen.getByText("Recording")).toBeTruthy();
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toMatch(/^Not playing/);
    // The run's story and "playback only" sit behind one tip, not as sentences under the player.
    expect(screen.queryByText(/Recorded run:/)).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this run" }), { pointerType: "mouse" });
    expect((await screen.findByRole("tooltip")).textContent).toBe("Recorded run: In use 0:00–1:52, then available. Playback only: this doesn't move any vehicle.");
    fireEvent.pointerLeave(screen.getByRole("button", { name: "About this run" }), { pointerType: "mouse" });
    expect(screen.getByText(/^Captured Oct 1[56], /)).toBeTruthy();
    expect(screen.getAllByText(/SURVEY-SIM3/).every((el) => el.closest("details:not([open])"))).toBe(true);
    expect(loadSurveyFile).not.toHaveBeenCalled();
    fireEvent.play(video);
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("In use · 0:00");
    fireEvent.timeUpdate(video, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Available · 1:52");
    fireEvent.click(screen.getByRole("button", { name: "Show 3D scan" }));
    await screen.findByRole("img", { name: /3D scan seen from above/ });
    expect(screen.getByRole("link", { name: "Download scan (CSV)" }).getAttribute("href")).toBe("blob:lidar");
    expect(fake.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("keeps the recording and open scan in the host's view params", async () => {
    const set = vi.fn();
    const view = render(<NativeSurvey site={site} visible view={{ set }} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Recording" }), { target: { value: surveyDocs[1].id } });
    expect(set).toHaveBeenCalledWith({ rec: surveyDocs[1].id, lidar: "" });
    view.rerender(<NativeSurvey site={site} visible view={{ rec: surveyDocs[0].id, lidar: true, set }} />);
    await screen.findByRole("img", { name: /3D scan seen from above/ });
    expect(loadSurveyFile).toHaveBeenCalledTimes(1);
  });

  it("shows Omegastar's own vehicle status beside the recorded timeline", async () => {
    const base = fake.onQuery;
    fake.onQuery = (path, query) => {
      if (path === "/vehicles") return { items: [vehicleRow(1, "in_use")], next_cursor: null };
      if (path === "/vehicle-events") return { items: [eventRow(1, 1, "in_use", "2026-10-15T22:37:02Z")], next_cursor: null };
      return base(path, query);
    };
    render(<NativeSurvey site={site} visible />);
    expect((await screen.findByLabelText("Omega Star status of X04R1-VEH-1")).textContent).toBe("In use");
    const row = screen.getByRole("listitem", { name: "Robot 1 drone" });
    expect(row.textContent).toMatch(/Last: In use · Survey run/);
    expect(row.textContent?.match(/simulated/gi) ?? []).toEqual([]);
    await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    expect(fake.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("says when the server has no vehicle records instead of showing an empty fleet", async () => {
    render(<NativeSurvey site={site} visible />);
    expect(await screen.findByText("This Omega Star doesn't keep vehicle records yet.")).toBeTruthy();
  });

  it("resets recorded vehicle time when retrying a failed video", async () => {
    render(<NativeSurvey site={site} visible />);
    const video = await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    fireEvent.timeUpdate(video, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Available · 1:52");
    fireEvent.error(video);
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn't play this clip/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const restarted = await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toMatch(/^Not playing/);
    fireEvent.loadedMetadata(restarted, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Available · 1:52");
  });

  it("never borrows another vehicle's cloud and revokes loaded files when switching", async () => {
    render(<NativeSurvey site={site} visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Show 3D scan" }));
    await screen.findByRole("link", { name: "Download scan (CSV)" });
    fireEvent.change(screen.getByRole("combobox", { name: "Recording" }), { target: { value: surveyDocs[1].id } });
    await screen.findByLabelText(`Survey recording: ${robotName("go2")} camera`);
    expect(screen.getByText("No 3D scan was uploaded for this run.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Download scan (CSV)" })).toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:lidar");
  });

  it("supports scan-only captures and says download failures in words", async () => {
    videos = [];
    vi.mocked(loadSurveyFile).mockRejectedValueOnce(new TypeError("Load failed"));
    render(<NativeSurvey site={site} visible />);
    expect(await screen.findByText("This run has a 3D scan but no video.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Show 3D scan" }));
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector(".h-error-title")?.textContent).toBe("Couldn't download the scan file");
    expect(alert.querySelector(".h-error-body")?.textContent).toBe("Check the connection and try again. The Omega Star desktop app can open it too.");
    expect(alert.querySelector("details:not([open])")?.textContent).toMatch(/Load failed/);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("link", { name: "Download scan (CSV)" });
  });

  it("says the browser can't load a redirected scan, points at the desktop app, and offers no Retry (R4a-02)", async () => {
    vi.mocked(loadSurveyFile).mockRejectedValueOnce(new BrowserScanError());
    render(<NativeSurvey site={site} visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Show 3D scan" }));
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector(".h-error-title")?.textContent).toBe("The 3D scan can't load in the browser yet.");
    expect(alert.querySelector(".h-error-body")?.textContent).toBe("Open this survey in the Omega Star desktop app to see the scan.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("refuses a file that doesn't match its record without offering a blind retry", async () => {
    vi.mocked(loadSurveyFile).mockRejectedValue(new SurveyFileError(mismatchText, "Survey file hash differs from its document."));
    render(<NativeSurvey site={site} visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Show 3D scan" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/doesn't match what the survey recorded/);
    expect(screen.queryByRole("link", { name: "Download scan (CSV)" })).toBeNull();
  });

  it("reads nothing while hidden or signed out and removes media when hidden", async () => {
    const view = render(<NativeSurvey site={site} visible={false} />);
    expect(fake.calls).toHaveLength(0);
    view.rerender(<NativeSurvey site={site} visible />);
    await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    view.rerender(<NativeSurvey site={site} visible={false} />);
    expect(screen.queryByLabelText("Survey recording: DEXI-5 drone camera")).toBeNull();
    cleanup(); fake.calls.length = 0; fake.setStatus(SIGNED_OUT);
    render(<NativeSurvey site={site} visible />);
    expect(fake.calls).toHaveLength(0);
  });

  it("refreshes data and exposes errors instead of a fabricated empty state", async () => {
    render(<NativeSurvey site={site} visible />);
    await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    fake.onQuery = () => { throw new Error("Network unavailable"); };
    fireEvent.click(screen.getByRole("button", { name: "Refresh survey data" }));
    await waitFor(() => expect(screen.getAllByRole("alert").map((a) => a.querySelector(".h-error-title")?.textContent)).toEqual([
      "Couldn't load the survey recordings", "Couldn't load the vehicles"]));
    expect(screen.getAllByText(/Network unavailable/).every((el) => el.closest("details:not([open])"))).toBe(true);
    expect(screen.queryByLabelText("Survey recording: DEXI-5 drone camera")).toBeNull();
  });

  it("gives agents the same recorded usage without raw events or downloading files", async () => {
    const tool = scenesTools.find((tool) => tool.name === "survey_evidence")!;
    const out = await tool.run({ site: SITE, seconds: 112.5 }, undefined as never) as { live: boolean; artifacts: Record<string, unknown>[] };
    expect(out.live).toBe(false);
    expect(out.artifacts).toHaveLength(3);
    expect(out.artifacts[0].recordedState).toBe("released");
    expect(out.artifacts[0]).not.toHaveProperty("modeledResourceUsage");
    expect(loadSurveyFile).not.toHaveBeenCalled();
    await expect(tool.run({ site: SITE, seconds: Infinity }, undefined as never)).rejects.toThrow(/finite/);
  });
});
