import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import type { Space, Tab } from "../../omega/types";
import type { PageProps } from "../types";
import {
  addGoal, appsFor, goalLink, editGoal, lifecycles, normalizeGoals, otherPages, pagesFor, progress, removeGoal, seedGoals,
  shortDate, toggleGoal,
} from "./home";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", async (orig) => ({
  ...(await orig<typeof import("../../omega/store")>()),
  store: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    delete: async (k: string) => void mem.delete(k),
    keys: async () => [...mem.keys()],
  },
}));

describe("goals", () => {
  it("seeds, toggles, adds, renames and removes", () => {
    let d = seedGoals(["A", "B"]);
    expect(progress(d)).toEqual({ done: 0, total: 2 });
    d = toggleGoal(d, "seed-1");
    expect(progress(d)).toEqual({ done: 1, total: 2 });
    d = addGoal(d, "  C ");
    expect(d.goals.map((g) => g.text)).toEqual(["A", "B", "C"]);
    expect(addGoal(d, "   ")).toBe(d);
    d = editGoal(d, "seed-0", "A2");
    expect(d.goals[0].text).toBe("A2");
    d = editGoal(d, "seed-0", "");
    expect(d.goals.map((g) => g.text)).toEqual(["B", "C"]);
    d = removeGoal(d, d.goals[1].id);
    expect(d.goals.map((g) => g.text)).toEqual(["B"]);
  });
  it("normalises stored values", () => {
    expect(normalizeGoals(undefined)).toBeNull();
    expect(normalizeGoals({ goals: "x" })).toBeNull();
    expect(normalizeGoals({ goals: [{ text: "a", done: true }, { nope: 1 }, null] })).toEqual({
      v: 1,
      goals: [{ id: "g-0", text: "a", done: true }],
    });
  });
  it("formats dates", () => {
    expect(shortDate("2026-10-08")).toBe("8 Oct");
    expect(shortDate("bad")).toBe("bad");
  });
});

describe("catalog lookups", () => {
  it("suggests the space's pages and the everywhere pages, never the overview", () => {
    const kinds = pagesFor(catalog, "deployment").map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(["canvas", "deploy.timeline", "emu.twin"]));
    expect(kinds).not.toContain("space.home");
    expect(kinds).not.toContain("app");
    expect(pagesFor(catalog, "s-new").map((p) => p.kind)).toEqual(["exodyne.glance", "canvas"]);
    const all = [...pagesFor(catalog, "dodo"), ...otherPages(catalog, "dodo")];
    expect(kinds).not.toContain("web"); // web tabs come from bookmarks and the field, not the page list
    expect(new Set(all.map((p) => p.kind)).size).toBe(catalog.pages.length - 3);
  });
  it("lists apps and lifecycles", () => {
    expect(appsFor(catalog, "dodo").map((a) => a.id)).toEqual(["drone-simulator", "phifactory"]);
    expect(lifecycles(catalog).map((s) => s.lifecycle)).toEqual(["01", "02", "03", "04"]);
  });
});

function props(space: Partial<Space> & { id: string }, params: Record<string, string> = {}) {
  const tab: Tab = { id: "t-1", page: { kind: "space.home", params }, title: "Overview", parent: null, createdAt: "", lastSeen: "" };
  return {
    tab,
    space: { name: space.id, icon: "folder", color: "orange", lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [], ...space } as Space,
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } satisfies PageProps;
}

describe("SpaceHome", () => {
  afterEach(() => {
    cleanup();
    mem.clear();
  });

  it("renders a lifecycle with its goals, pages and apps, and opens them", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "manufacturing", name: "Manufacturing & R&D", color: "orange", lifecycle: "02", icon: "sun" });
    render(<SpaceHome {...p} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Manufacturing & R&D");
    // No lifecycle numbers on screen: the eyebrow is the short name, the badge and rail are icons.
    expect(document.querySelector(".home-hero .eyebrow")?.textContent).toBe("Build");
    expect(document.querySelector(".home-badge svg")).toBeTruthy();
    expect(document.querySelectorAll(".home-rail-icon svg")).toHaveLength(4);
    expect(document.querySelector(".home-rail-num")).toBeNull();
    expect(document.querySelector(".home-rail")?.textContent).not.toMatch(/0[1-4]/);
    expect(document.querySelector(".home-hero")?.textContent).not.toMatch(/\b0[1-4]\b|Lifecycle/);
    await screen.findByText("Rough arm model in OrbLang");
    fireEvent.click(screen.getByText("CAD viewer"));
    expect(p.open).toHaveBeenCalledWith({ kind: "cad.viewer" });
    fireEvent.click(screen.getByText("Gate"));
    expect(p.open).toHaveBeenCalledWith({ kind: "app", params: { app: "gate", url: "https://gate.apps.exowatt.com/" } });
  });

  it("persists checked goals per space", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });
    render(<SpaceHome {...p} />);
    expect(screen.getByText("Owner · Puranjay")).toBeTruthy();
    const box = await screen.findByRole("checkbox", { name: "Vehicle logistics" });
    fireEvent.click(box);
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Add a goal"), { target: { value: "Crane plan" } });
    fireEvent.submit(screen.getByLabelText("Add a goal").closest("form")!);
    await screen.findByText("Crane plan");
    await waitFor(
      () => {
        const saved = mem.get("space.home/deployment") as { goals: { text: string; done: boolean }[] };
        expect(saved.goals.find((g) => g.text === "Vehicle logistics")?.done).toBe(true);
        expect(saved.goals.at(-1)?.text).toBe("Crane plan");
      },
      { timeout: 2000 },
    );
    cleanup();
    render(<SpaceHome {...p} />);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Vehicle logistics" }).getAttribute("aria-checked")).toBe("true"));
  });

  it("links the Enrollment → EMS goal to the commissioning guide", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });
    render(<SpaceHome {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /One-scan commissioning/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.commission", params: { guide: "1" } });
    expect(goalLink("Enrollment -> EMS")?.kind).toBe("deploy.commission");
    expect(goalLink("Vehicle logistics")).toBeNull();
  });

  it("opens P3 Commissioning, an app built into Omega Star, as its own page", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });
    render(<SpaceHome {...p} />);
    const tile = await screen.findByRole("button", { name: /P3 Commissioning/ });
    expect(tile.textContent).toContain("Omega Star");
    fireEvent.click(tile);
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.commission" });
  });

  it("shows the robots on Simulations", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    expect(screen.getByText("DEXI-5")).toBeTruthy();
    expect(screen.getByText("Unitree Go2")).toBeTruthy();
    expect(screen.getByText("dodo-sim-2")).toBeTruthy();
    expect(screen.getByText("Why us")).toBeTruthy();
    await screen.findByText("No goals yet.");
  });

  it("lets a user-made space keep a description", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "s-123", name: "Side quest", color: "pink" });
    render(<SpaceHome {...p} />);
    expect(screen.getByText("Space")).toBeTruthy();
    fireEvent.click(screen.getByText("Add a description"));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "  Crane research " } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Description").closest("form")!));
    expect(p.setParams).toHaveBeenCalledWith({ description: "Crane research" });
    await screen.findByText("What is this space for? Add a goal.");
  });
});
