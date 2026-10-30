// SectionList over a resolved layout: order, hidden, title overrides, registry-rendered additions, `when`,
// bands and a page's arrange; plus the converted pages' base layouts it renders from.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Layout, LayoutNode } from "../layout/types";

const state = vi.hoisted(() => ({ layout: null as Layout | null }));
vi.mock("../layout/hooks", async (orig) => {
  const real = await orig<typeof import("../layout/hooks")>();
  return { ...real, useLayout: () => state.layout ?? real.useLayout() };
});

import { builtinBase } from "../layout/base";
import { registerComponent } from "../registry";
import { ENTITY_TYPES } from "../../pages/entity/kinds";
import { railInMain, typeSectionId } from "../../pages/entity/EntityPage";
import { leadWithPlan } from "../../pages/home/SpaceHome";
import { columnsBand, SectionList, titleOf, wrapBand } from ".";

afterEach(() => {
  cleanup();
  state.layout = null;
});

const page = (sections: LayoutNode[]): Layout => ({ ...builtinBase(), pages: { "demo.page": { id: "demo.page", title: "Demo", source: "builtin", component: "builtin:demo.page", sections } } });
const text = () => [...document.querySelectorAll("[data-s]")].map((e) => e.textContent);
const plain = (id: string) => (n: LayoutNode) => <p data-s>{titleOf(n, id.toUpperCase())}</p>;

describe("SectionList", () => {
  it("renders the layout's order, skips hidden and unmatched `when`, applies titles, and renders additions from the registry", async () => {
    const off = registerComponent("os.markdown", { kind: "section", load: async () => (p: { node: LayoutNode; page: string; record?: { id: string } }) => <p data-s>{`${p.node.props?.text} on ${p.page} for ${p.record?.id}`}</p> });
    state.layout = page([
      { id: "b", title: "Bee" },
      { id: "a" },
      { id: "gone", hidden: true },
      { id: "parts-only", when: { entity: "part" } },
      { id: "lots-or-serials", when: { entity: ["lot", "serial"] } },
      { id: "note", component: "os.markdown", props: { text: "hello" } },
      { id: "nobody", component: "plugin:not.installed/./X" },
    ]);
    const r = Object.fromEntries(["a", "b", "gone", "parts-only", "lots-or-serials"].map((id) => [id, plain(id)]));
    render(<SectionList address="page:demo.page" render={r} ctx={{ entity: "lot", record: { kind: "lot", id: "L1" } }} />);
    await screen.findByText("hello on demo.page for L1");
    expect(text()).toEqual(["Bee", "A", "LOTS-OR-SERIALS", "hello on demo.page for L1"]);
    off();
  });

  it("groups band neighbours, keeps others apart, and lets the page arrange", () => {
    state.layout = page([
      { id: "head" },
      { id: "main1", props: { band: "cols" } },
      { id: "side", props: { band: "cols", column: "side" } },
      { id: "main2", props: { band: "cols" } },
      { id: "foot" },
      { id: "late", props: { band: "cols" } },
    ]);
    const r = Object.fromEntries(["head", "main1", "side", "main2", "foot", "late"].map((id) => [id, plain(id)]));
    const { container, rerender } = render(<SectionList address="page:demo.page" render={r} bands={{ cols: columnsBand }} />);
    const cols = container.querySelectorAll(".f-cols");
    expect(cols).toHaveLength(2);
    expect(cols[0].querySelector(".f-cols-main")!.textContent).toBe("MAIN1MAIN2");
    expect(cols[0].querySelector(".f-cols-side")!.textContent).toBe("SIDE");
    expect(cols[1].classList.contains("single")).toBe(true);
    expect(container.textContent).toBe("HEADMAIN1MAIN2SIDEFOOTLATE");

    rerender(<SectionList address="page:demo.page" render={r} bands={{ cols: wrapBand("wrap") }} arrange={(ns) => [...ns].reverse()} />);
    expect([...container.querySelectorAll(".wrap")].map((w) => w.textContent)).toEqual(["LATE", "MAIN2SIDEMAIN1"]);
  });

  it("renders nested children (a section's own sections) by address", () => {
    state.layout = page([{ id: "list", children: [{ id: "y", title: "Why" }, { id: "x" }, { id: "z", hidden: true }] }]);
    render(<SectionList address="page:demo.page/section:list" render={{ x: plain("x"), y: plain("y"), z: plain("z") }} />);
    expect(text()).toEqual(["Why", "X"]);
  });
});

describe("converted pages' base layouts", () => {
  const ids = (kind: string) => builtinBase().pages[kind].sections.map((s) => s.id);

  it("are layout-aware with the contract's section ids", () => {
    const base = builtinBase().pages;
    for (const kind of ["space.home", "exodyne.glance", "os.entity", "deploy.transit", "exodyne.scenes", "deploy.unit", "tuesday.mine"]) expect(base[kind].layout, kind).toBeUndefined();
    expect(ids("space.home")).toEqual(["header", "kpis", "attention", "machines", "deeper", "plan", "other-apps"]);
    expect(ids("exodyne.glance")).toEqual(expect.arrayContaining(["header", "attention", "spaces"]));
    expect(ids("deploy.transit")).toEqual(expect.arrayContaining(["route", "on-board", "codes", "trip", "gps-track"]));
    expect(ids("exodyne.scenes")).toEqual(expect.arrayContaining(["vehicles", "about", "clip"]));
    expect(base["tuesday.mine"].sections.find((s) => s.id === "buckets")!.children!.map((c) => c.id)).toEqual(["overdue", "today", "week", "later", "none", "done"]);
  });

  it("os.entity has one `when`-scoped section per entity type; replay moves the rail into the main band", () => {
    const sections = builtinBase().pages["os.entity"].sections;
    for (const t of ENTITY_TYPES) expect(sections.find((s) => s.id === typeSectionId(t))?.when, t).toEqual({ entity: t });
    const moved = railInMain(sections).map((s) => s.id);
    expect(moved.indexOf("lifecycle")).toBe(moved.indexOf("details") - 1);
  });

  it("R&D's dashboard leads the main column with its plan", () => {
    const out = leadWithPlan(builtinBase().pages["space.home"].sections);
    expect(out.map((s) => s.id)).toEqual(["header", "kpis", "plan", "attention", "machines", "deeper", "other-apps"]);
    expect(out[2].props).toMatchObject({ band: "columns", column: "main" });
  });
});
