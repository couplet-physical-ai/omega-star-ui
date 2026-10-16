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
    if (path === "/documents" && q?.entity_type === "site") return { items: surveyDocs, next_cursor: null };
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
    expect(p.setParams).toHaveBeenCalledWith({ story: "exodyne-scenes", scene: "arrival" });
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
    const survey = fake.calls.find((c) => c.path === "/documents" && c.query?.entity_type === "site");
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

  it("survives a shell setTitle that returns a value (the effect must not return it)", async () => {
    const p = { ...props(), setTitle: vi.fn(() => false) as unknown as PageProps["setTitle"] };
    render(<SceneReviewPage {...p} />);
    await screen.findAllByText(/manufacturing/i);
    cleanup();
    expect(p.setTitle).toHaveBeenCalled();
  });

  it("gives agents the same scenes through the page tool", async () => {
    const out = (await scenesTools[0].run({}, undefined as never)) as { scenes: { id: string; clips: unknown[] }[] };
    expect(out.scenes.map((s) => [s.id, s.clips.length])).toEqual([["manufacturing", 1], ["arrival", 2], ["survey", 0]]);
  });
});

function storyDoc(n: number, id: string, order: number, story: string, media = 1) {
  const doc = sceneDoc(n, id, order, { media });
  const body = JSON.parse(doc.body);
  body.story = { id: story, title: `Story ${story}` };
  return { ...doc, body: JSON.stringify(body) };
}

describe("separate scene stories", () => {
  beforeEach(() => {
    scenes = [storyDoc(4, "beta-last", 2, "beta"), storyDoc(3, "alpha-last", 2, "alpha"),
      storyDoc(2, "beta-first", 1, "beta"), storyDoc(1, "alpha-first", 1, "alpha")];
  });

  it("shows one story's ordered scenes and stops at its first and last scenes", async () => {
    const p = props();
    const view = render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect((screen.getByRole("combobox", { name: "Story" }) as HTMLSelectElement).value).toBe("alpha");
    expect(Array.from(screen.getByRole("navigation", { name: "Scenes" }).querySelectorAll("button"), (b) => b.textContent))
      .toEqual(["01Title alpha-first", "02Title alpha-last"]);
    expect(screen.getByText("Scene 1 / 2")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Previous scene/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Next scene/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "alpha", scene: "alpha-last" });
    p.tab.page.params = { story: "alpha", scene: "alpha-last" };
    view.rerender(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-last" });
    expect(screen.getByText("Scene 2 / 2")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Next scene/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Next scene/ }));
    expect(p.setParams).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Previous scene/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "alpha", scene: "alpha-first" });
  });

  it("opens a scene deep link in its own story and gives an explicit story priority", async () => {
    const p = props({ scene: "beta-last" });
    const view = render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title beta-last" });
    expect((screen.getByRole("combobox", { name: "Story" }) as HTMLSelectElement).value).toBe("beta");
    expect(screen.queryByRole("button", { name: /Title alpha/ })).toBeNull();
    p.tab.page.params = { story: "alpha", scene: "beta-last" };
    view.rerender(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect((screen.getByRole("combobox", { name: "Story" }) as HTMLSelectElement).value).toBe("alpha");
  });

  it("switches to the first scene of another story and unmounts the previous media", async () => {
    const p = props({ story: "alpha", scene: "alpha-last" });
    const view = render(<SceneReviewPage {...p} />);
    const oldVideo = await screen.findByLabelText("Recorded simulation: alpha-last clip 1");
    fireEvent.change(screen.getByRole("combobox", { name: "Story" }), { target: { value: "beta" } });
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "beta", scene: "beta-first" });
    p.tab.page.params = { story: "beta", scene: "beta-first" };
    view.rerender(<SceneReviewPage {...p} />);
    const nextVideo = await screen.findByLabelText("Recorded simulation: beta-first clip 1");
    expect(oldVideo.isConnected).toBe(false);
    expect(nextVideo).not.toBe(oldVideo);
    expect(nextVideo.getAttribute("src")).toBe(`/os-api/blobs/${uuid(200)}/content`);
    expect(screen.queryByRole("button", { name: /Title alpha/ })).toBeNull();
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("does not substitute another story for an unavailable selection and lets the person choose", async () => {
    const p = props({ story: "missing-story", scene: "alpha-first" });
    render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Story unavailable" });
    expect(screen.queryByRole("navigation", { name: "Scenes" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Next scene/ })).toBeNull();
    expect(screen.queryByLabelText("Recorded simulation: alpha-first clip 1")).toBeNull();
    const selector = screen.getByRole("combobox", { name: "Story" });
    expect((selector as HTMLSelectElement).value).toBe("missing-story");
    fireEvent.change(selector, { target: { value: "beta" } });
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "beta", scene: "beta-first" });
  });

  it("handles an empty story parameter and unavailable scene using the first valid scene", async () => {
    render(<SceneReviewPage {...props({ story: "", scene: "missing-scene" })} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect(screen.getByText("Scene 1 / 2")).toBeTruthy();
    cleanup();
    scenes = [];
    clearQueries();
    render(<SceneReviewPage {...props({ story: "alpha" })} />);
    await screen.findByRole("heading", { name: "No scenes uploaded yet" });
    expect(screen.queryByRole("combobox", { name: "Story" })).toBeNull();
  });
});
