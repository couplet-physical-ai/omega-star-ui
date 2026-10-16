// The Orb page shows only the person's own project and the real orb CLI's output: no bundled
// sample. Without the CLI (or in a browser) it says so and shows how to install Orb Studio.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../../omega/types";
import type { PageProps } from "../../types";

const omega = vi.hoisted(() => ({ isDesktop: false, tool: vi.fn(), readFile: vi.fn(), writeFile: vi.fn() }));
vi.mock("../../../omega", () => ({ omega }));
vi.mock("../WorldPreview", () => ({ WorldPreview: () => null }));

const { default: OrbPage } = await import("../OrbPage");

const tab = (params: Record<string, string> = {}): Tab =>
  ({ id: "t-orb", page: { kind: "orb.studio", params }, title: "Orb", parent: null, createdAt: "", lastSeen: "" }) as Tab;

function show(params: Record<string, string> = {}) {
  const props = { tab: tab(params), setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true } as unknown as PageProps;
  return render(<OrbPage {...props} />);
}

beforeEach(() => {
  omega.isDesktop = false;
  omega.tool.mockReset();
  omega.readFile.mockReset();
});
afterEach(cleanup);

describe("OrbPage", () => {
  it("in a browser: no project, no sample plan, just how to get the desktop app and Orb Studio", () => {
    const { container } = show();
    expect(screen.getByText("Orb projects open in the desktop app")).toBeTruthy();
    expect(screen.getByText("Plan and Apply need the Omega Star desktop app")).toBeTruthy();
    expect(container.textContent).not.toMatch(/sample|go2-office/i);
    expect(screen.queryByRole("button", { name: /Open project/ })).toBeNull();
  });

  it("on the desktop without the orb CLI: 'Orb Studio not installed', and no plan is made up", async () => {
    omega.isDesktop = true;
    omega.readFile.mockResolvedValue(new TextEncoder().encode('site "lab" {}\n'));
    omega.tool.mockResolvedValue({ code: 127, stdout: "", stderr: "sh: orb: command not found" });
    const { container } = show({ dir: "/w/lab", files: "lab.orb" });
    expect(await screen.findByText("lab.orb", { selector: ".orb-file-name" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Plan/ })));
    expect(omega.tool).toHaveBeenCalledWith("orb", ["plan", "."], "/w/lab");
    expect(screen.getByText("Orb Studio not installed")).toBeTruthy();
    expect(container.querySelector(".orb-counts")).toBeNull();
    expect(container.textContent).not.toMatch(/sample|go2-office/i);
  });
});
