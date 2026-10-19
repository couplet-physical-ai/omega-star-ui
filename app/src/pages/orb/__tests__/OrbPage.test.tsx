// The Orb page shows only the person's own project and the real orb CLI's output, in sentences:
// no bundled sample. Apply asks first. Without the CLI it says how to install it; in a browser it
// says Orb runs in the desktop app.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const fx = (f: string) => readFileSync(resolve(__dirname, "../fixtures", f), "utf8");

describe("OrbPage", () => {
  it("in a browser: one line that Orb runs in the desktop app, and no controls", () => {
    const { container } = show();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Orb");
    expect(screen.getByText("Orb runs in the Omega Star desktop app.")).toBeTruthy();
    // No tab vocabulary and no instructions paragraph: the (i) holds what Orb is.
    expect(container.textContent).not.toMatch(/Close tab|Open Orb there/);
    expect(screen.getByRole("link", { name: "Open in the desktop app" }).getAttribute("href")).toMatch(/^omegastar:\/\/page\/orb.studio/);
    expect(container.textContent).not.toMatch(/sample|go2-office|brew|Pick the/i);
    expect(screen.queryByRole("button", { name: /Open project|Preview|Apply/ })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("on the desktop without the orb CLI: says it isn't installed, and no plan is made up", async () => {
    omega.isDesktop = true;
    omega.readFile.mockResolvedValue(new TextEncoder().encode('site "lab" {}\n'));
    omega.tool.mockResolvedValue({ code: 127, stdout: "", stderr: "sh: orb: command not found" });
    const { container } = show({ dir: "/w/lab", files: "lab.orb" });
    expect(await screen.findByText("lab.orb", { selector: ".orb-file-name" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Preview/ })));
    expect(omega.tool).toHaveBeenCalledWith("orb", ["plan", "."], "/w/lab");
    expect(screen.getByText(/^Orb isn't installed on this (Mac|computer)$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy install command/ })).toBeTruthy();
    expect(container.querySelector(".orb-counts")).toBeNull();
    expect(container.textContent).not.toMatch(/Press Preview to see/);
  });

  it("Apply asks first, naming what it removes, and runs only once confirmed", async () => {
    omega.isDesktop = true;
    omega.readFile.mockResolvedValue(new TextEncoder().encode('part "hip" {}\n'));
    omega.tool.mockImplementation(async (_t: string, args: string[]) => {
      if (args[0] === "plan") return { code: 0, stdout: fx("plan-changes.txt"), stderr: "" };
      if (args[0] === "apply") return { code: 0, stdout: fx("apply-changes.jsonl"), stderr: "" };
      return { code: 1, stdout: "", stderr: "" };
    });
    show({ dir: "/w/go2", files: "go2.orb" });
    await screen.findByText("go2.orb", { selector: ".orb-file-name" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Apply…/ })));
    // No preview yet: it previews first, then asks.
    expect(omega.tool).toHaveBeenCalledWith("orb", ["plan", "."], "/w/go2");
    expect(omega.tool).not.toHaveBeenCalledWith("orb", expect.arrayContaining(["apply"]), "/w/go2");
    const sheet = await screen.findByRole("alertdialog");
    expect(sheet.textContent).toContain("Changes 3 things and removes 1 tracked item: calf-L-0043.");
    expect(sheet.textContent).toContain("Writes MuJoCo and Isaac Sim exports to build/.");
    // The plan itself reads as sentences with units.
    expect(screen.getByText("Go2 — links; mass 15.02 → 15.07 kg")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/to destroy|0 to add|\(changed\)/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply changes" })));
    expect(omega.tool).toHaveBeenCalledWith("orb", ["apply", ".", "--json"], "/w/go2");
    expect(await screen.findByText(/^Applied · .* · twin updated \(3 changed, 1 removed\)$/)).toBeTruthy();
    expect(screen.getAllByText("MuJoCo scene").length).toBe(1);
    expect(document.body.textContent).not.toMatch(/orb\.state\.json/);
  });

  it("a compile error shows on every tab with a Go to line, and the old plan goes", async () => {
    omega.isDesktop = true;
    omega.readFile.mockResolvedValue(new TextEncoder().encode("x\n"));
    omega.tool.mockImplementation(async (_t: string, args: string[]) => {
      if (args[0] === "plan") return { code: 0, stdout: fx("plan-changes.txt"), stderr: "" };
      if (args[0] === "apply") return { code: 1, stdout: fx("apply-error.jsonl"), stderr: "" };
      return { code: 1, stdout: "", stderr: "" };
    });
    show({ dir: "/w/go2", files: "parts.orb" });
    await screen.findByText("parts.orb", { selector: ".orb-file-name" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Apply…/ })));
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Apply changes" })));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Orb couldn't read your files — parts.orb, line 86: can't add a mass to a length.Go to line");
    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/calf-L-0043/)).toBeNull();
  });
});
