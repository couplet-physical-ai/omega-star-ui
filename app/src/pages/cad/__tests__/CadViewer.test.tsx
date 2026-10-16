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

const { default: CadViewer } = await import("../CadViewer");

const tab = (params: Record<string, string>): Tab =>
  ({ id: "t-cad", page: { kind: "cad.viewer", params }, title: "CAD", parent: null, createdAt: "", lastSeen: "" }) as Tab;

afterEach(cleanup);

describe("CadViewer", () => {
  it("empty: Open file…, no sample, even for an old sample=1 tab", () => {
    const setParams = vi.fn();
    const props = { tab: tab({ sample: "1" }), setParams, setTitle: vi.fn(), open: vi.fn(), visible: true } as unknown as PageProps;
    const { container } = render(<CadViewer {...props} />);
    expect(screen.getByText("Open a CAD file")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open file/ })).toBeTruthy();
    expect(container.textContent).not.toMatch(/sample/i);
    expect(setParams).not.toHaveBeenCalled();
  });
});
