import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import { NativeSurvey } from "./NativeSurvey";
import { loadSurveyFile } from "./surveyArtifact";
import { SITE, surveyBlob, surveyDocs, uuid } from "./testScenes";
import { scenesTools } from "./tools";
import { eventRow, vehicleRow } from "./vehicleRecords.test";

vi.mock("./surveyArtifact", () => ({ loadSurveyFile: vi.fn() }));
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
  it("shows recorded In use and Released states with video and lazily loads matching LiDAR", async () => {
    render(<NativeSurvey site={site} visible />);
    const video = await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("In use");
    expect(screen.getByText(/not live fleet status/)).toBeTruthy();
    expect(loadSurveyFile).not.toHaveBeenCalled();
    fireEvent.timeUpdate(video, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Released");
    fireEvent.click(screen.getByRole("button", { name: "Load LiDAR preview" }));
    await screen.findByRole("img", { name: /LiDAR XY plan view/ });
    expect(screen.getByRole("link", { name: "Download verified CSV" }).getAttribute("href")).toBe("blob:lidar");
    expect(fake.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("shows Omegastar's own vehicle status beside the recorded timeline", async () => {
    const base = fake.onQuery;
    fake.onQuery = (path, query) => {
      if (path === "/vehicles") return { items: [vehicleRow(1, "in_use")], next_cursor: null };
      if (path === "/vehicle-events") return { items: [eventRow(1, 1, "in_use", "2026-10-15T22:37:02Z")], next_cursor: null };
      return base(path, query);
    };
    render(<NativeSurvey site={site} visible />);
    expect((await screen.findByLabelText("Omegastar status of X04R1-VEH-1")).textContent).toBe("In use");
    expect(screen.getByText(/not a physical fleet or telemetry feed/)).toBeTruthy();
    await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    expect(fake.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("says when the server has no vehicle records instead of showing an empty fleet", async () => {
    render(<NativeSurvey site={site} visible />);
    expect(await screen.findByText(/has no vehicle records yet/)).toBeTruthy();
  });

  it("resets recorded vehicle time when retrying a failed video", async () => {
    render(<NativeSurvey site={site} visible />);
    const video = await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    fireEvent.timeUpdate(video, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Released");
    fireEvent.error(video);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const restarted = await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("In use");
    fireEvent.loadedMetadata(restarted, { target: { currentTime: 112.5 } });
    expect(screen.getByLabelText("Recorded vehicle state").textContent).toBe("Released");
  });

  it("never borrows another vehicle's cloud and revokes loaded files when switching", async () => {
    render(<NativeSurvey site={site} visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Load LiDAR preview" }));
    await screen.findByRole("link", { name: "Download verified CSV" });
    fireEvent.change(screen.getByRole("combobox", { name: "Survey camera" }), { target: { value: surveyDocs[1].id } });
    await screen.findByLabelText("Survey recording: go2-sim camera");
    expect(screen.getByText(/No matching LiDAR uploaded/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Download verified CSV" })).toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:lidar");
  });

  it("supports LiDAR-only captures and explicit download errors", async () => {
    videos = [];
    vi.mocked(loadSurveyFile).mockRejectedValue(new Error("Survey file hash differs from its document."));
    render(<NativeSurvey site={site} visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Load LiDAR preview" }));
    await screen.findByRole("alert");
    expect(screen.getByText(/No matching video/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry LiDAR" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Download verified CSV" })).toBeNull();
  });

  it("reads nothing while hidden or signed out and removes media when hidden", async () => {
    const view = render(<NativeSurvey site={site} visible={false} />);
    expect(fake.calls).toHaveLength(0);
    view.rerender(<NativeSurvey site={site} visible />);
    await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    view.rerender(<NativeSurvey site={site} visible={false} />);
    expect(screen.queryByLabelText("Survey recording: dexi-5-sim camera")).toBeNull();
    cleanup(); fake.calls.length = 0; fake.setStatus(SIGNED_OUT);
    render(<NativeSurvey site={site} visible />);
    expect(fake.calls).toHaveLength(0);
  });

  it("refreshes data and exposes errors instead of a fabricated empty state", async () => {
    render(<NativeSurvey site={site} visible />);
    await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    fake.onQuery = () => { throw new Error("Network unavailable"); };
    fireEvent.click(screen.getByRole("button", { name: "Refresh survey data" }));
    await waitFor(() => expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual([
      "Vehicle records unavailable: Network unavailable", "Survey documents unavailable: Network unavailable"]));
    expect(screen.queryByLabelText("Survey recording: dexi-5-sim camera")).toBeNull();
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
