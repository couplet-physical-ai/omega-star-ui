// The update area's one prompt (CONTRACT §4): someone else's layout change waits behind "Exowatt updated your
// workspace · Update"; a newer web build offers Reload (and wins); the desktop app's own update pill wins too.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayoutInputs, LayoutOp } from "../../platform/layout/types";

const server = vi.hoisted(() => ({ org: [] as unknown[], newer: null as string | null }));
vi.mock("../../platform/api", async (orig) => ({
  ...(await orig<typeof import("../../platform/api")>()),
  layoutInputs: vi.fn(async (): Promise<LayoutInputs> => ({
    revision: `r${server.org.length}`,
    base_version: "b",
    overlays: [{ slug: "org", scope: "org", revision: server.org.length, locked: true, ops: [...server.org] as LayoutOp[] }],
    plugins: [],
  })),
}));
vi.mock("./release", async (orig) => ({ ...(await orig<typeof import("./release")>()), useNewerRelease: () => server.newer }));

import { startCustomize, stopCustomize } from "../../platform/customize/state";
import { currentLayout } from "../../platform/layout/hooks";
import { layoutStore } from "../../platform/layout/store";
import { WEB_STATUS } from "./api";
import { createReleaseWatch, releaseChecks } from "./release";
import { resetUpdatesForTests } from "./state";
import { UpdateCorner, UpdatePillSlot } from "./UpdatePill";

const rndHidden = () => !!currentLayout().spaces.find((s) => s.id === "rnd")?.hidden;

async function serverHides(...targets: string[]) {
  server.org = targets.map((target) => ({ op: "hide", target }));
  await act(() => layoutStore.refresh());
}

beforeEach(async () => {
  server.org = [];
  server.newer = null;
  resetUpdatesForTests(WEB_STATUS);
  await act(() => layoutStore.refresh("all"));
});
afterEach(() => {
  cleanup();
  stopCustomize();
});

describe("the workspace prompt", () => {
  it("someone else's change waits behind Update, saying what changed; Update applies it and the prompt goes", async () => {
    render(<UpdatePillSlot color="orange" />);
    expect(document.querySelector(".upd-slot")).toBeNull();
    await serverHides("space:rnd");
    expect(rndHidden()).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Exowatt updated your workspace");
    expect(screen.getByRole("status").textContent).toContain("R&D hidden");
    fireEvent.click(screen.getByRole("button", { name: "Update: Exowatt updated your workspace" }));
    expect(rndHidden()).toBe(true);
    expect(document.querySelector(".upd-slot")).toBeNull();
  });

  it("waits out a Customize session, and is the corner badge's one word with the sidebar hidden", async () => {
    await serverHides("space:rnd");
    act(() => startCustomize({ kind: "me" }));
    const { rerender } = render(<UpdatePillSlot color="orange" />);
    expect(document.querySelector(".upd-slot")).toBeNull();
    act(() => stopCustomize());
    rerender(<UpdateCorner color="orange" />);
    expect(screen.getByRole("button", { name: "Update: Exowatt updated your workspace" }).textContent).toBe("Update");
  });

  it("a newer web build wins the one place: Reload; the desktop's own pill wins over a workspace change", async () => {
    await serverHides("space:rnd");
    server.newer = "build-2";
    const { rerender } = render(<UpdatePillSlot color="orange" />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reload: A new version of Omega Star is ready" })).toBeTruthy();
    server.newer = null;
    act(() => resetUpdatesForTests({ ...WEB_STATUS, platform: "macos", supported: true, via: "feed", available: true, latest: "0.7.0", phase: "ready", staged: "0.7.0" }));
    rerender(<UpdatePillSlot color="orange" />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Restart to update"]);
  });
});

describe("the web build's release check", () => {
  const answer = (id: string) => vi.fn(async () => ({ ok: true, json: async () => ({ id }) }));

  it("a different id on the server offers Reload; the same id doesn't; it asks with no-store and a fresh query", async () => {
    const fetch = answer("build-2");
    const watch = createReleaseWatch({ build: "build-1", enabled: true, fetch, now: () => 42 });
    await watch.check();
    expect(watch.newer()).toBe("build-2");
    expect(fetch).toHaveBeenCalledWith("/app/release.json?t=42", expect.objectContaining({ cache: "no-store" }));
    const same = createReleaseWatch({ build: "build-2", enabled: true, fetch, now: () => 43 });
    await same.check();
    expect(same.newer()).toBeNull();
  });

  it("never checks in the desktop app, a dev server or a test run", async () => {
    expect(releaseChecks({ web: true, desktop: false, dev: false })).toBe(true);
    expect(releaseChecks({ web: true, desktop: true, dev: false })).toBe(false);
    expect(releaseChecks({ web: true, desktop: false, dev: true })).toBe(false);
    expect(releaseChecks({ web: false, desktop: true, dev: false })).toBe(false);
    const fetch = answer("build-2");
    const desktop = createReleaseWatch({ build: "build-1", enabled: false, fetch, now: () => 1 });
    await desktop.check();
    expect(fetch).not.toHaveBeenCalled();
    expect(desktop.newer()).toBeNull();
  });
});
