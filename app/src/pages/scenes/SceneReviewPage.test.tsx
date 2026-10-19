import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { robotName, SCENE_WORDS } from "./words";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    await screen.findByText(/^Sign in to Omega ?[Ss]tar$/);
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("shows an honest empty state when no scene documents are uploaded", async () => {
    scenes = [];
    render(<SceneReviewPage {...props()} />);
    await screen.findByText("No scenes yet");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Scenes");
    expect(screen.queryByText(/upload_scene_evidence|scene-evidence/)).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("lists scenes in story order and plays the current scene's clips from Omegastar blobs", async () => {
    const p = props();
    render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: /^Building the P3 in Austin/ });
    // Rows: the scene's name and its clip count ("0 clips" like its neighbours, not a bare 0), no numbering, no sentence.
    const nav = screen.getByRole("navigation", { name: "Scenes" });
    expect(Array.from(nav.querySelectorAll("button"), (b) => b.textContent)).toEqual([
      "Building the P3 in Austin1clip", "Arrival at the site gate and yard2clips", `${SCENE_WORDS.survey.title}0clips`]);
    // What the scene is about waits in a collapsed section; no "Simulated" label on an all-sim page.
    expect(screen.queryByText(/Technicians and a gantry assemble/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/Simulated|Made-up data/);
    fireEvent.click(screen.getByRole("button", { name: "About this scene" }));
    expect(screen.getByText(/Technicians and a gantry assemble/)).toBeTruthy();
    const video = await screen.findByLabelText("manufacturing clip 1");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${uuid(100)}/content`);
    expect(screen.getByText("· Rendered in Isaac Sim")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clip details" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("heading", { name: /^Building the P3 in Austin/ }).getAttribute("title")).toMatch(/^Updated /);
    fireEvent.click(screen.getByRole("button", { name: "Next scene: Arrival at the site gate and yard" }));
    expect(p.setParams).toHaveBeenCalledWith({ story: "exodyne-scenes", scene: "arrival", clip: "", t: "", rec: "", lidar: "" });
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("keeps a linked clip time until the clip has really played, then writes it on pause (R4b F18)", async () => {
    const p = props({ scene: "arrival", t: "12" });
    render(<SceneReviewPage {...p} />);
    const video = await screen.findByLabelText("arrival clip 1");
    fireEvent.error(video);
    expect(p.setParams).not.toHaveBeenCalledWith(expect.objectContaining({ t: "" }));
    cleanup();
    const q = props({ scene: "arrival", t: "12" });
    render(<SceneReviewPage {...q} />);
    const v2 = await screen.findByLabelText("arrival clip 1");
    Object.defineProperty(v2, "currentTime", { value: 40.6, configurable: true });
    fireEvent.play(v2);
    fireEvent.timeUpdate(v2);
    fireEvent.pause(v2);
    expect(q.setParams).toHaveBeenLastCalledWith({ t: "40" });
  });

  it("offers every clip of a scene as a strip kept in the link, and points clip-less scenes somewhere useful", async () => {
    const p = props({ scene: "arrival" });
    const view = render(<SceneReviewPage {...p} />);
    const strip = await screen.findByRole("group", { name: "Clip 1 of 2" });
    fireEvent.click(within(strip).getByRole("button", { name: /arrival clip 2/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ clip: "2", t: "" });
    p.tab.page.params = { scene: "arrival", clip: "2" };
    view.rerender(<SceneReviewPage {...p} />);
    const video = await screen.findByLabelText("arrival clip 2");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${uuid(201)}/content`);
    expect(screen.getByRole("group", { name: "Clip 2 of 2" })).toBeTruthy();
    cleanup();
    render(<SceneReviewPage {...props({ scene: "survey" })} />);
    // A clip-less scene with a site opens "Vehicles & survey data" straight away, with no sentence pointing at it.
    expect((await screen.findByRole("button", { name: "Vehicles & survey data" })).getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText(/Recordings for this scene come from/)).toBeNull();
    cleanup();
    scenes = [sceneDoc(5, "events", 11, { media: 0 })];
    clearQueries();
    const q = props({ scene: "events" });
    render(<SceneReviewPage {...q} />);
    await screen.findByText("This scene has no recorded clip yet.");
    fireEvent.click(screen.getByRole("button", { name: /Open Activity/ }));
    expect(q.open).toHaveBeenCalledWith({ kind: "changewatch", params: {} });
  });

  it("links the scene's site and plays that site's survey recordings", async () => {
    const p = props({ scene: "survey" });
    render(<SceneReviewPage {...p} />);
    const related = await screen.findByRole("region", { name: "Related records" });
    fireEvent.click(within(related).getByRole("button"));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: SITE } });
    const camera = await screen.findByRole("combobox", { name: "Recording" });
    expect(Array.from((camera as HTMLSelectElement).options, (o) => o.text)).toEqual([`${robotName("dexi-5")} camera`, `${robotName("go2")} camera`]);
    fireEvent.change(camera, { target: { value: surveyDocs[1].id } });
    expect(p.setParams).toHaveBeenLastCalledWith({ rec: surveyDocs[1].id, lidar: "" });
    const video = await screen.findByLabelText("Survey recording: DEXI-5 drone camera");
    expect(video.getAttribute("src")).toBe(`/os-api/blobs/${surveyDocs[0].blob_id}/content`);
    const survey = fake.calls.find((c) => c.path === "/documents" && c.query?.entity_type === "site");
    expect(survey?.query).toMatchObject({ entity_type: "site", entity_id: SITE });
  });

  it("says when a linked site has no survey recordings", async () => {
    fake.onQuery = (_path, q) => (q?.kind === "scene-evidence" ? { items: scenes, next_cursor: null } : { items: [], next_cursor: null });
    render(<SceneReviewPage {...props({ scene: "survey" })} />);
    await screen.findByText("No survey recordings for this site yet");
  });

  it("counts unreadable scene documents instead of showing them", async () => {
    scenes = [...scenes, { id: uuid(77), kind: "scene-evidence", schema: "exowatt.scene-evidence/1", body: "{}" }];
    render(<SceneReviewPage {...props()} />);
    await waitFor(() => expect(screen.getByText("1 scene couldn't be read and isn't shown.")).toBeTruthy());
  });

  it("survives a shell setTitle that returns a value (the effect must not return it)", async () => {
    const p = { ...props(), setTitle: vi.fn(() => false) as unknown as PageProps["setTitle"] };
    render(<SceneReviewPage {...p} />);
    await screen.findAllByText(/Building the P3/i);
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

const storyHead = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\s*\\d`) });
const storyOpen = (name: string) => storyHead(name).getAttribute("aria-expanded");
const sceneRows = () => Array.from(screen.getByRole("navigation", { name: "Scenes" }).querySelectorAll(".f-rows button"), (b) => b.textContent);

describe("separate scene stories", () => {
  beforeEach(() => {
    scenes = [storyDoc(4, "beta-last", 2, "beta"), storyDoc(3, "alpha-last", 2, "alpha"),
      storyDoc(2, "beta-first", 1, "beta"), storyDoc(1, "alpha-first", 1, "alpha")];
  });

  it("shows one story's ordered scenes and stops at its first and last scenes", async () => {
    const p = props();
    const view = render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    // Stories are groups: the selected scene's story is open, the others wait closed (no rows rendered).
    expect(storyOpen("Story alpha")).toBe("true");
    expect(storyOpen("Story beta")).toBe("false");
    expect(sceneRows()).toEqual(["Title alpha-first1clip", "Title alpha-last1clip"]);
    expect(screen.getByText("Scene 1 of 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Previous scene/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next scene: Title alpha-last" }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "alpha", scene: "alpha-last", clip: "", t: "", rec: "", lidar: "" });
    p.tab.page.params = { story: "alpha", scene: "alpha-last" };
    view.rerender(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-last" });
    expect(screen.getByText("Scene 2 of 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Next scene/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous scene: Title alpha-first" }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "alpha", scene: "alpha-first", clip: "", t: "", rec: "", lidar: "" });
  });

  it("opens a scene deep link in its own story and gives an explicit story priority", async () => {
    const p = props({ scene: "beta-last" });
    const view = render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title beta-last" });
    expect(storyOpen("Story beta")).toBe("true");
    expect(screen.queryByRole("button", { name: /Title alpha/ })).toBeNull();
    p.tab.page.params = { story: "alpha", scene: "beta-last" };
    view.rerender(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect(storyOpen("Story alpha")).toBe("true");
  });

  it("switches to the first scene of another story and unmounts the previous media", async () => {
    const p = props({ story: "alpha", scene: "alpha-last" });
    const view = render(<SceneReviewPage {...p} />);
    const oldVideo = await screen.findByLabelText("alpha-last clip 1");
    fireEvent.click(storyHead("Story beta"));
    fireEvent.click(screen.getByRole("button", { name: /^Title beta-first/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "beta", scene: "beta-first", clip: "", t: "", rec: "", lidar: "" });
    p.tab.page.params = { story: "beta", scene: "beta-first" };
    view.rerender(<SceneReviewPage {...p} />);
    const nextVideo = await screen.findByLabelText("beta-first clip 1");
    expect(oldVideo.isConnected).toBe(false);
    expect(nextVideo).not.toBe(oldVideo);
    expect(nextVideo.getAttribute("src")).toBe(`/os-api/blobs/${uuid(200)}/content`);
    expect(screen.queryByRole("button", { name: /Title alpha/ })).toBeNull();
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("falls back to the first story with a notice when the linked story is gone, never a dead end", async () => {
    const p = props({ story: "missing-story", scene: "beta-last" });
    render(<SceneReviewPage {...p} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect(screen.getByText(/That story isn't available, so the first story is shown/)).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Scenes" })).toBeTruthy();
    expect(storyOpen("Story alpha")).toBe("true");
    fireEvent.click(storyHead("Story beta"));
    fireEvent.click(screen.getByRole("button", { name: /^Title beta-first/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ story: "beta", scene: "beta-first", clip: "", t: "", rec: "", lidar: "" });
  });

  it("lists one story's scenes as plain rows, no story group", async () => {
    scenes = [storyDoc(1, "alpha-first", 1, "alpha")];
    render(<SceneReviewPage {...props()} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect(screen.queryByRole("button", { name: /^Story alpha/ })).toBeNull();
    expect(sceneRows()).toEqual(["Title alpha-first1clip"]);
  });

  it("handles an empty story parameter and unavailable scene using the first valid scene", async () => {
    render(<SceneReviewPage {...props({ story: "", scene: "missing-scene" })} />);
    await screen.findByRole("heading", { name: "Title alpha-first" });
    expect(screen.getByText("Scene 1 of 2")).toBeTruthy();
    cleanup();
    scenes = [];
    clearQueries();
    render(<SceneReviewPage {...props({ story: "alpha" })} />);
    await screen.findByText("No scenes yet");
    expect(screen.queryByRole("navigation", { name: "Scenes" })).toBeNull();
  });
});
