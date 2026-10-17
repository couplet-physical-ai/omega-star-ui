// R4b F8: in the web build, a desktop-only page (Orb, the EMU twins) opened from a link or a stored tab
// opens a tab that says where it works and links to the desktop app, never the toast "unknown page kind".
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function asWebBuild() {
  vi.resetModules();
  vi.stubEnv("MODE", "web");
  vi.stubEnv("BASE_URL", "/app/");
  const omega = await import("../omega");
  const ops = await import("../omega/ops");
  const { Stage } = await import("./Stage");
  return { omega, ops, Stage };
}

describe("desktop-only pages on the web", () => {
  it("open as a tab with the desktop-app card; truly unknown kinds still refuse", async () => {
    const { omega, ops, Stage } = await asWebBuild();
    const { catalog } = omega;
    expect(catalog.pages.some((p) => p.kind === "orb.studio")).toBe(false);
    let s = ops.initialSession(catalog);
    s = ops.apply(catalog, s, "tab_open", { page: { kind: "orb.studio" }, space: s.activeSpace });
    const tab = Object.values(s.tabsById).find((t) => t.page.kind === "orb.studio")!;
    expect(tab.title).toBe("Orb");
    expect(() => ops.apply(catalog, s, "tab_open", { page: { kind: "does.not.exist" }, space: s.activeSpace })).toThrow(/unknown page kind/);
    const call = vi.fn(async () => null);
    render(<Stage session={s} actions={{ call, palette: vi.fn(), newEasel: vi.fn(), openWeb: vi.fn(), settings: vi.fn() }} />);
    expect(screen.getByRole("heading", { name: "Orb opens in the Omega Star desktop app" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open in the desktop app" }).getAttribute("href")).toMatch(/^omegastar:\/\/page\/orb\.studio/);
    expect(screen.getByRole("button", { name: "Close tab" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/unknown page kind|orb\.studio/);
  });
});
