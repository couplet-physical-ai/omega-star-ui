import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import type { PageProps } from "../types";
import SceneReviewPage from "./SceneReviewPage";
import { scenesTools } from "./tools";
import { sceneDoc, SITE, surveyBlob, surveyDocs, uuid } from "./testScenes";

let fake: FakeData;
let scenes: unknown[];
function props(params = {}): PageProps {
  return { tab: { id: "scene-tab", page: { kind: "exodyne.scenes", params }, title: "Scenes", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deployment", name: "Deploy", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    visible: true, open: vi.fn(), setParams: vi.fn(), setTitle: vi.fn() };
}
const blobFor = (path: string) => surveyDocs.findIndex((d) => path === `/blobs/${d.blob_id}`);
beforeEach(() => {
  mirror.dispose(); clearQueries();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  scenes = [sceneDoc(3, "survey", 5, { media: 0, site: true }), sceneDoc(2, "arrival", 4, { media: 2 }), sceneDoc(1, "manufacturing", 2)];
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } });
  fake.onQuery = (path, q) => {
    if (path === "/documents" && q?.kind === "scene-evidence") return { items: scenes, next_cursor: null };
    if (path === "/documents" && q?.kind === "survey-video") return { items: surveyDocs, next_cursor: null };
    if (path === "/documents" && q?.kind === "survey-lidar") return { items: [], next_cursor: null };
    return blobFor(path) >= 0 ? surveyBlob(blobFor(path)) : null;
  };
  setDataBackend(fake);
});
afterEach(() => { cleanup(); mirror.dispose(); clearQueries(); setDataBackend(null); vi.restoreAllMocks(); });

describe("ExoDyne scenes from Omegastar", () => {
  it("keeps signed-out people behind the gate and reads nothing", async () => {
    fake.setStatus(SIGNED_OUT);
    render(<SceneReviewPage {...props()} />);
    await screen.findByText("Sign in to Omegastar");
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("shows an honest empty state when no scene documents are uploaded", async () => {
    scenes = [];
    render(<SceneReviewPage {...props()} />);
    await screen.findByText("No scenes uploaded yet");
    expect(screen.getByText(/upload_scene_evidence\.py/)).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("lists scenes in story order and plays the current scene's clips from Omegastar blobs", async () => {
    const p = props();
    render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title manufacturing" });
    const nav = screen.getByRole("navigation", { name: "Scenes" });
    expect(Array.from(nav.querySelectorAll("button"), (b) => b.textContent)).toEqual(["02Title manufacturing", "04Title arrival", "05Title survey"]);
    const video = await screen.findByLabelText("Recorded simulation: manufacturing clip 1");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${uuid(100)}/content`);
    expect(screen.getAllByText("Recorded simulation").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Next scene/ }));
    expect(p.setParams).toHaveBeenCalledWith({ scene: "arrival" });
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("offers every clip of a scene and says when a scene has none", async () => {
    render(<SceneReviewPage {...props({ scene: "arrival" })} />);
    const pick = await screen.findByRole("combobox", { name: "Clip" });
    fireEvent.change(pick, { target: { value: "1" } });
    const video = await screen.findByLabelText("Recorded simulation: arrival clip 2");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${uuid(201)}/content`);
    cleanup();
    render(<SceneReviewPage {...props({ scene: "survey" })} />);
    await screen.findByText("No recordings uploaded for this scene.");
  });

  it("links the scene's site and plays that site's survey recordings", async () => {
    const p = props({ scene: "survey" });
    render(<SceneReviewPage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /X04R1-SITE-SIM-MIDEAST-01/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: SITE } });
    const camera = await screen.findByRole("combobox", { name: "Survey camera" });
    expect(Array.from((camera as HTMLSelectElement).options, (o) => o.text)).toEqual([
      "dexi-5-sim camera · SURVEY-SIM3-ISAAC-20261015T213105Z", "go2-sim camera · SURVEY-SIM3-ISAAC-20261015T213105Z"]);
    const video = await screen.findByLabelText("Survey recording: dexi-5-sim camera");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${surveyDocs[0].blob_id}/content`);
    const survey = fake.calls.find((c) => c.query?.kind === "survey-video");
    expect(survey?.query).toMatchObject({ entity_type: "site", entity_id: SITE });
  });

  it("says when a linked site has no survey recordings", async () => {
    fake.onQuery = (_path, q) => (q?.kind === "scene-evidence" ? { items: scenes, next_cursor: null } : { items: [], next_cursor: null });
    render(<SceneReviewPage {...props({ scene: "survey" })} />);
    await screen.findByText(/No survey recordings for X04R1-SITE-SIM-MIDEAST-01 in Omegastar yet/);
  });

  it("counts unreadable scene documents instead of showing them", async () => {
    scenes = [...scenes, { id: uuid(77), kind: "scene-evidence", schema: "exowatt.scene-evidence/1", body: "{}" }];
    render(<SceneReviewPage {...props()} />);
    await waitFor(() => expect(screen.getByText(/1 scene document was not readable/)).toBeTruthy());
  });

  it("gives agents the same scenes through the page tool", async () => {
    const out = (await scenesTools[0].run({}, undefined as never)) as { scenes: { id: string; clips: unknown[] }[] };
    expect(out.scenes.map((s) => [s.id, s.clips.length])).toEqual([["manufacturing", 1], ["arrival", 2], ["survey", 0]]);
  });
});
