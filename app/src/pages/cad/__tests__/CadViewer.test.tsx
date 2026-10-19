// The CAD viewer opens the person's own files only: an empty tab invites "Open file…" and has no
// built-in sample, and an old `sample=1` tab param opens nothing.
import { cleanup, render, screen } from "@testing-library/react";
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

const { default: CadViewer, stageText, troubleFor } = await import("../CadViewer");

const tab = (params: Record<string, string>): Tab =>
  ({ id: "t-cad", page: { kind: "cad.viewer", params }, title: "CAD", parent: null, createdAt: "", lastSeen: "" }) as Tab;

afterEach(cleanup);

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
