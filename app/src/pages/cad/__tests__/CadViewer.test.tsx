// The CAD viewer opens the person's own files only: an empty tab invites "Open file…" and has no
// built-in sample, and an old `sample=1` tab param opens nothing.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../../omega/types";
import type { PageProps } from "../../types";

vi.mock("../../../omega", () => ({ omega: { isDesktop: false, readFile: vi.fn() } }));
vi.mock("../../../omega/bridge", () => ({ useTabApi: () => {} }));
vi.mock("../../../omega/store", () => ({ store: { get: vi.fn(async () => null), set: vi.fn(async () => {}) } }));
vi.mock("../viewer", () => ({
  Viewer: class {
    constructor() {
      return new Proxy(this, { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => undefined) });
    }
  },
}));

// A stand-in loader: a .gltf needs its .bin from the resolver, as the real one does.
vi.mock("../loaders", async () => {
  const { MissingFiles } = await import("../sidecars");
  return {
    loadModel: async (_b: Uint8Array, name: string, opts: { resolve?(r: string): Promise<Uint8Array> }) => {
      if (name.endsWith(".gltf") && !(await opts.resolve?.("triangle.bin").catch(() => null))) throw new MissingFiles(["triangle.bin"]);
      return { object: {}, format: "gltf", mmPerUnit: 1000, unitsAssumed: false, stats: { meshes: 1, triangles: 1 } };
    },
  };
});

const { default: CadViewer, missingTrouble, stageText, troubleFor } = await import("../CadViewer");

const tab = (params: Record<string, string>): Tab =>
  ({ id: "t-cad", page: { kind: "cad.viewer", params }, title: "CAD", parent: null, createdAt: "", lastSeen: "" }) as Tab;

afterEach(() => {
  cleanup();
  vi.doUnmock("../../../omega");
  vi.doUnmock("../../../omega/platform");
  vi.doUnmock("@tauri-apps/plugin-dialog");
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("CadViewer", () => {
  it("empty: Open file…, no sample, even for an old sample=1 tab", () => {
    const setParams = vi.fn();
    const props = { tab: tab({ sample: "1" }), setParams, setTitle: vi.fn(), open: vi.fn(), visible: true } as unknown as PageProps;
    const { container } = render(<CadViewer {...props} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("CAD viewer");
    expect(screen.getByText("Open a 3D model")).toBeTruthy();
    // The formats and "stays on this computer" live behind the (i), not in a paragraph.
    expect(screen.getByRole("button", { name: "About the CAD viewer" })).toBeTruthy();
    expect(container.textContent).not.toMatch(/STEP, IGES|stays on this computer/);
    // No view controls and no extension list until a model is open.
    expect(screen.queryByRole("button", { name: /Front|Fit to view|Edges/ })).toBeNull();
    expect(container.textContent).not.toMatch(/\.stp|tessellat|OpenCascade/i);
    // One open button, not two.
    expect(screen.getAllByRole("button", { name: /Open/ }).map((b) => b.textContent?.trim())).toEqual(["Open file…"]);
    expect(container.textContent).not.toMatch(/sample/i);
    expect(setParams).not.toHaveBeenCalled();
  });

  it("a link to a file on someone else's computer says so in the browser", () => {
    const props = { tab: tab({ path: "/Users/olga/models/bracket.step" }), setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true } as unknown as PageProps;
    render(<CadViewer {...props} />);
    expect(screen.getByText("bracket.step is on someone else's computer")).toBeTruthy();
  });

  it("a Tauri mobile app opens files and folders through mobile file inputs, not native path dialogs", async () => {
    vi.resetModules();
    const nativeOpen = vi.fn(async () => "/tmp/model.step");
    vi.doMock("../../../omega", () => ({ omega: { isDesktop: true, readFile: vi.fn() } }));
    vi.doMock("../../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../../omega/platform")>("../../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, nativePaths: false } };
    });
    vi.doMock("@tauri-apps/plugin-dialog", () => ({ open: nativeOpen }));
    const { default: MobileCadViewer } = await import("../CadViewer");
    const props = { tab: tab({}), setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true } as unknown as PageProps;
    render(<MobileCadViewer {...props} />);

    const modelInput = screen.getByLabelText("Model files") as HTMLInputElement;
    const modelClick = vi.spyOn(modelInput, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Open file…" }));
    expect(modelClick).toHaveBeenCalledOnce();

    expect((screen.getByLabelText("Model folder") as HTMLInputElement).hasAttribute("webkitdirectory")).toBe(true);
    expect(nativeOpen).not.toHaveBeenCalled();
  });
});

describe("a .gltf with separate files in a browser", () => {
  const props = () => ({ tab: tab({}), setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true }) as unknown as PageProps & { setTitle: ReturnType<typeof vi.fn> };
  const pick = (label: string, files: File[]) => fireEvent.change(screen.getByLabelText(label), { target: { files } });

  it("opens when picked together with its .bin", async () => {
    const p = props();
    render(<CadViewer {...p} />);
    expect((screen.getByLabelText("Model files") as HTMLInputElement).multiple).toBe(true);
    pick("Model files", [new File(["{}"], "triangle.gltf"), new File(["b"], "triangle.bin")]);
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("triangle.gltf"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("alone, it names the missing file and offers its folder; the folder opens it", async () => {
    const p = props();
    render(<CadViewer {...p} />);
    pick("Model files", [new File(["{}"], "triangle.gltf")]);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/triangle.gltf keeps its geometry in separate files \(triangle.bin\)/);
    expect(alert.textContent).not.toMatch(/desktop app/);
    expect(screen.getByRole("button", { name: /Choose its folder/ })).toBeTruthy();
    expect(screen.getByLabelText("Model folder").hasAttribute("webkitdirectory")).toBe(true);
    const bin = new File(["b"], "triangle.bin");
    Object.defineProperty(bin, "webkitRelativePath", { value: "pack/triangle.bin" });
    pick("Model folder", [bin]);
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("triangle.gltf"));
  });

  it("a folder without the file says so", () => {
    expect(missingTrouble("a.gltf", ["a.bin"], true).body).toBe("a.bin wasn't found. Choose the folder that has it, or use a .glb file.");
    expect(missingTrouble("a.gltf", ["1", "2", "3", "4"], true).body).toMatch(/^1, 2, 3 and 1 more weren't found/);
  });
});

describe("what went wrong, in words", () => {
  it("a PDF isn't a 3D model; a broken STEP says what to try", () => {
    expect(troubleFor("bracket-rev-B.pdf", "bracket-rev-B.pdf: not a format this viewer opens (STEP, IGES, BREP, STL, glTF, OBJ).", false)).toEqual({
      title: "bracket-rev-B.pdf isn't a 3D model",
      body: "Open a STEP, IGES, STL, glTF or OBJ file.",
      reopen: true,
    });
    const t = troubleFor("x.step", "OpenCascade could not read this STEP file.", true);
    expect(t.body).toBe("This STEP file couldn't be read. It may be damaged or use features we don't support yet.");
    expect(t.title).toBe("Couldn't open x.step");
  });

  it("loading stages read as plain words", () => {
    expect(stageText("Tessellating STEP with OpenCascade…")).toBe("reading the STEP geometry");
    expect(stageText("Reading glTF binary…")).toBe("reading the file");
  });
});
