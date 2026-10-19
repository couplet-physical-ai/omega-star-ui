// Re-render hygiene: an op that touches one tab must not re-render every sidebar row and every
// mounted page. Counts renders of instrumented pages and of Icon (one per sidebar row and tile)
// after an op, with the plain-browser backend standing in for Rust.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const counts = vi.hoisted(() => ({ pages: new Map<string, number>(), icons: 0 }));

vi.mock("../pages/registry", async () => {
  const { memo } = await import("react");
  const Page = ({ tab }: { tab: { id: string; title: string } }) => {
    counts.pages.set(tab.id, (counts.pages.get(tab.id) ?? 0) + 1);
    return <div data-page={tab.id}>{tab.title}</div>;
  };
  const P = memo(Page);
  return { pages: new Proxy({}, { get: () => P }), prefetchPage: () => {} };
});

vi.mock("./Icon", async (orig) => {
  const real = await orig<typeof import("./Icon")>();
  return {
    ...real,
    Icon: (p: Parameters<typeof real.Icon>[0]) => {
      counts.icons++;
      return real.Icon(p);
    },
  };
});

import { omega, type Session } from "../omega";
import { App } from "./App";

const reset = () => {
  counts.pages.clear();
  counts.icons = 0;
};
const sum = () => [...counts.pages.values()].reduce((a, b) => a + b, 0);

async function setup() {
  localStorage.clear();
  render(<App />);
  await act(async () => {});
  let s: Session = await omega.session();
  const sp = s.spaces.find((x) => x.id === s.activeSpace)!;
  // Open a few records in the space and show each, so several pages are mounted.
  for (const [kind, params] of [["os.entity", { type: "lot", id: "L1" }], ["deploy.unit", { serial: "P3-1" }], ["mfg.journey", { serial: "P3-2" }]] as const) {
    await act(async () => void (s = await omega.call("tab_open", { page: { kind, params }, space: sp.id })));
  }
  const all = [...s.spaces.find((x) => x.id === sp.id)!.pinned, ...s.spaces.find((x) => x.id === sp.id)!.tabs];
  for (const id of all) await act(async () => void (s = await omega.call("tab_select", { id })));
  return { s, ids: all, space: sp.id };
}

describe("re-render hygiene", () => {
  beforeEach(reset);
  afterEach(cleanup);

  it("an unrelated op re-renders only what changed", async () => {
    const { ids } = await setup();
    const mounted = counts.pages.size;
    expect(mounted).toBeGreaterThan(3);

    // A page persisting its own state: only that page (and its row) should render.
    reset();
    await act(async () => void (await omega.call("tab_update", { id: ids[0], params: { x: "1" } })));
    const afterUpdate = { pages: sum(), icons: counts.icons };

    // Switching between two mounted tabs: the two pages flip visibility, nothing else.
    reset();
    await act(async () => void (await omega.call("tab_select", { id: ids[1] })));
    const afterSelect = { pages: sum(), icons: counts.icons };

    console.log(`[renders] mounted pages ${mounted}; tab_update → pages ${afterUpdate.pages}, icons ${afterUpdate.icons}; tab_select → pages ${afterSelect.pages}, icons ${afterSelect.icons}`);
    // Before structural sharing and memoised rows/pages: 6 pages + 11 icons, and 6 pages + 22 icons.
    expect(afterUpdate.pages).toBe(1);
    expect(afterSelect.pages).toBe(2);
    expect(afterUpdate.icons).toBeLessThanOrEqual(1);
    expect(afterSelect.icons).toBeLessThanOrEqual(3);
  });
});

describe("share", () => {
  it("keeps unchanged tabs and spaces, and the whole session when nothing changed", async () => {
    const { share } = await import("./session");
    localStorage.clear();
    const a = await omega.session();
    const b = structuredClone(a);
    expect(share(a, b)).toBe(a);
    const id = a.spaces[0].tabs[0];
    const c = structuredClone(a);
    c.tabsById[id].title = "Renamed";
    const out = share(a, c);
    expect(out).not.toBe(a);
    expect(out.tabsById[id]).toBe(c.tabsById[id]);
    const other = Object.keys(a.tabsById).find((x) => x !== id)!;
    expect(out.tabsById[other]).toBe(a.tabsById[other]);
    expect(out.spaces).toBe(a.spaces);
  });
});
