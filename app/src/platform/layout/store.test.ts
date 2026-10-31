// The layout runtime (CONTRACT §6.1–6.2): inputs, cache, refetch, local ops, plugin contributions, the effective
// catalog, and the shell reading them. resolve() is T-03's: a small stand-in here applies the ops these tests use.
import { describe, expect, it, vi } from "vitest";
import { catalog, currentCatalog, omega } from "../../omega";
import { catalogProblems, initialSession } from "../../omega/ops";
import { globalNav, isSpaceHidden, spaceNav, spaceNavItems, visibleSpaces } from "../../shell/nav";
import type { OverlayOpsResult } from "../types";
import { parseAddress } from "./address";
import { builtinBase } from "./base";
import { currentLayout } from "./hooks";
import { createLayoutStore, effectiveCatalog, INPUTS_KEY, layoutStore, overlaysFor, pluginOps, pluginOverlays, type LayoutStoreDeps } from "./store";
import { toolOps, toolTarget } from "./tools";
import type { Layout, LayoutInputs, LayoutOp, NavNode, OverlayOps, PluginInput, SpaceNode } from "./types";

/** hide / show / set / add on spaces, nav rows and pages: enough of resolve() for the shell's side. */
function miniResolve(base: Layout, overlays: readonly OverlayOps[]) {
  const l: Layout = structuredClone(base);
  const navOf = (p: string): NavNode[] | undefined => (p === "global" ? l.global : l.spaces.find((s) => `space:${s.id}` === p)?.nav);
  const find = (target: string): { hidden?: boolean; title?: string; label?: string; icon?: string; color?: string } | undefined => {
    const a = parseAddress(target);
    const [first, second] = a?.path ?? [];
    if (a?.root === "page") return first && l.pages[first.id];
    const sp = l.spaces.find((s) => s.id === first?.id);
    if (a?.root === "global") return l.global.find((n) => n.id === first?.id);
    return second ? sp?.nav.find((n) => n.id === second.id) : sp;
  };
  for (const o of overlays)
    for (const op of o.ops) {
      if (op.op === "add" && op.parent === "page") l.pages[op.node.id] = op.node as never;
      else if (op.op === "add" && op.parent === "space") l.spaces.push(op.node as SpaceNode);
      else if (op.op === "add") navOf(op.parent)?.push(op.node as NavNode);
      else if (op.op === "hide" || op.op === "show") Object.assign(find(op.target) ?? {}, { hidden: op.op === "hide" });
      else if (op.op === "set") Object.assign(find(op.target) ?? {}, op.values);
    }
  return { layout: l, warnings: [] };
}

vi.mock("./resolve", async (real) => ({
  ...(await real<typeof import("./resolve")>()),
  resolve: vi.fn((base: Layout, overlays: readonly OverlayOps[]) => miniResolve(base, overlays)),
}));

const plugin = (status: PluginInput["status"] = "installed"): PluginInput => ({
  id: "exowatt.purchase-requests",
  version: "1.0.0",
  digest: "d".repeat(64),
  remote: { name: "exowatt_purchase_requests", entry: "/api/v1/platform/plugins/exowatt.purchase-requests/files/d/remoteEntry.js" },
  exposes: { "./RequestsPage": { kind: "page" }, "./PartRequests": { kind: "section" } },
  contributes: {
    pages: [{ id: "requests", title: "Purchase requests", icon: "shopping-cart", component: "./RequestsPage", sections: [] }],
    nav: [{ space: "procurement", page: "requests", label: "Requests", after: "procurement.orders" }],
    sections: [{ page: "os.entity", parent: "page:os.entity", id: "part-requests", component: "./PartRequests", title: "Purchase requests", after: "details", when: { entity: "part" } }],
    widgets: [{ id: "open-requests", component: "./OpenRequests", title: "Open requests" }],
  },
  settings: {},
  status,
});

const PAGE = "plugin:exowatt.purchase-requests/requests";

const inputs = (overlays: LayoutInputs["overlays"] = [], plugins: PluginInput[] = [], revision = "r1"): LayoutInputs => ({ revision, base_version: "client-test", overlays, plugins });

function memory(): LayoutStoreDeps["storage"] & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

function fakes(over: Partial<LayoutStoreDeps> = {}) {
  const published: Layout[] = [];
  const deps: LayoutStoreDeps = {
    fetchInputs: vi.fn(async () => inputs()),
    appendOps: vi.fn(async () => ({ overlay: { slug: "person-1" }, revision: "r2" }) as unknown as OverlayOpsResult),
    resetMine: vi.fn(async () => {}),
    storage: memory(),
    now: () => 1_000,
    base: builtinBase,
    devOverlays: () => [],
    publish: (l) => void published.push(l),
    pluginInputs: vi.fn(),
    ...over,
  };
  return { deps, published };
}

describe("effective catalog", () => {
  it("is this build's catalog itself for the built-in base (no overlays: everything as today)", () => {
    expect(effectiveCatalog(builtinBase(), catalog)).toBe(catalog);
    expect(effectiveCatalog(structuredClone(builtinBase()), catalog)).toEqual(catalog);
    expect(effectiveCatalog(structuredClone(builtinBase()), catalog)).toBe(catalog);
    expect(catalogProblems(catalog)).toEqual([]);
  });

  it("follows the layout: order, renames, added spaces and plugin pages; hidden ones stay; unusable rows go", () => {
    const l = structuredClone(builtinBase());
    l.spaces.reverse();
    const proc = l.spaces.find((s) => s.id === "procurement")!;
    proc.title = "Buying";
    proc.color = "#ff0000";
    proc.hidden = true;
    proc.nav.push({ id: PAGE, page: PAGE, label: "Requests", hidden: false }, { id: "nope", page: "nope", hidden: false });
    proc.nav.push({ ...proc.nav[1], id: `${proc.nav[1].id}~2` });
    l.pages[PAGE] = { id: PAGE, title: "Purchase requests", icon: "no-such-icon", source: "plugin", plugin: "exowatt.purchase-requests", component: "plugin:exowatt.purchase-requests/./RequestsPage", sections: [] };
    l.pages["inventory.sheet"].title = "Stock";
    l.spaces.push({ id: "labs", title: "Labs", hidden: false, nav: [{ id: "space.home", page: "space.home", label: "Dashboard", hidden: false }] });
    const c = effectiveCatalog(l, catalog);
    expect(catalogProblems(c)).toEqual([]);
    expect(c.spaces.map((s) => s.id)).toEqual([...catalog.spaces.map((s) => s.id)].reverse().concat("labs"));
    const p = c.spaces.find((s) => s.id === "procurement")!;
    expect(p).toMatchObject({ name: "Buying", color: "amber", icon: catalog.spaces[0].icon, short: catalog.spaces[0].short });
    expect(p.nav.map((e) => e.kind)).toEqual([...catalog.spaces[0].nav.map((e) => e.kind), PAGE]);
    expect(p.nav.at(-1)).toEqual({ kind: PAGE, label: "Requests" });
    expect(c.spaces.at(-1)).toEqual({ id: "labs", name: "Labs", short: "Labs", lifecycle: null, icon: "circle", color: "slate", nav: [{ kind: "space.home", label: "Dashboard" }] });
    expect(c.pages.find((x) => x.kind === "inventory.sheet")!.title).toBe("Stock");
    expect(c.pages.at(-1)).toEqual({ kind: PAGE, title: "Purchase requests", icon: "box", description: "", spaces: [] });
    expect(c.spaces.find((s) => s.id === "dodo")).toBe(catalog.spaces.find((s) => s.id === "dodo"));
  });
});

describe("plugin contributions", () => {
  it("a plugin space is one exclusive add carrying its nav; the effective catalog and a new session land on its home", async () => {
    const real = await vi.importActual<typeof import("./resolve")>("./resolve");
    const p = plugin();
    p.contributes = {
      spaces: [{ id: "requests", name: "Requests", purpose: "Buying asks.", icon: "shopping-cart", color: "blue", home: "requests", after: "procurement" }],
      pages: [{ id: "requests", title: "Purchase requests", component: "./RequestsPage" }],
      nav: [{ space: "requests", page: "requests", label: "Open" }, { space: "procurement", page: "requests", label: "Requests" }],
    };
    const ops = pluginOps(p);
    expect(ops.map((o) => [o.op, "parent" in o ? o.parent : ""])).toEqual([["add", "page"], ["add", "space"], ["add", "space:procurement"]]);
    expect(ops[1]).toMatchObject({ exclusive: true, after: "procurement", node: { id: "requests", home: PAGE, nav: [{ id: PAGE, label: "Open" }] } });
    const { layout } = real.resolve(builtinBase(), [{ overlay: "plugin:x", ops }]);
    const c = effectiveCatalog(layout, catalog);
    const sp = c.spaces.find((s) => s.id === "requests")!;
    expect(c.spaces[c.spaces.indexOf(sp) - 1].id).toBe("procurement");
    expect(sp).toMatchObject({ name: "Requests", home: PAGE, color: "blue", nav: [{ kind: PAGE, label: "Open" }] });
    const s = initialSession(c);
    const tab = s.tabsById[s.spaces.find((x) => x.id === "requests")!.tabs[0]];
    expect(tab.page.kind).toBe(PAGE);
  });

  it("become ops as the server makes them: pages, then nav, then sections; widgets aren't ops", () => {
    const ops = pluginOps(plugin());
    expect(ops).toEqual([
      { op: "add", parent: "page", node: { id: PAGE, title: "Purchase requests", icon: "shopping-cart", source: "plugin", plugin: "exowatt.purchase-requests", component: "plugin:exowatt.purchase-requests/./RequestsPage", sections: [] } },
      { op: "add", parent: "space:procurement", node: { id: PAGE, page: PAGE, label: "Requests", hidden: false }, after: "procurement.orders" },
      { op: "add", parent: "page:os.entity", node: { id: "part-requests", kind: "section", title: "Purchase requests", component: "plugin:exowatt.purchase-requests/./PartRequests", when: { entity: "part" } }, after: "details" },
    ]);
  });

  it("apply for installed and update-pending plugins, in install order, before the org overlay", () => {
    const other = { ...plugin(), id: "exowatt.b" };
    expect(pluginOverlays([plugin("available"), plugin("dismissed")])).toEqual([]);
    expect(pluginOverlays([plugin("update")]).map((o) => o.overlay)).toEqual(["plugin:exowatt.purchase-requests"]);
    expect(pluginOverlays([other, plugin()]).map((o) => o.overlay)).toEqual(["plugin:exowatt.b", "plugin:exowatt.purchase-requests"]);
    const order = overlaysFor(inputs([{ slug: "org", scope: "org", revision: 1, ops: [] }], [plugin()]), [], [{ overlay: "dev:x", ops: [] }]);
    expect(order.map((o) => o.overlay)).toEqual(["plugin:exowatt.purchase-requests", "org", "dev:x"]);
  });
});

describe("resolution order with local ops", () => {
  const hide = (t: string): LayoutOp => ({ op: "hide", target: t });
  const given = inputs([
    { slug: "org", scope: "org", revision: 3, ops: [hide("space:rnd")] },
    { slug: "eng", scope: "audience", revision: 1, ops: [] },
    { slug: "person-1", scope: "person", revision: 2, ops: [hide("space:dodo")] },
  ]);

  it("appends pending ops to their overlay's own ops, in the inputs' order, dev plugins last", () => {
    const out = overlaysFor(given, [{ id: 1, target: "me", ops: [hide("a")] }, { id: 2, target: "org", ops: [hide("b")] }, { id: 3, target: "eng", ops: [hide("c")] }], [{ overlay: "dev", ops: [] }]);
    expect(out).toEqual([
      { overlay: "org", ops: [hide("space:rnd"), hide("b")] },
      { overlay: "eng", ops: [hide("c")] },
      { overlay: "person-1", ops: [hide("space:dodo"), hide("a")] },
      { overlay: "dev", ops: [] },
    ]);
  });

  it("puts an overlay the inputs lack where its scope goes: org after plugins, before audiences; mine last", () => {
    const out = overlaysFor(inputs([{ slug: "eng", scope: "audience", revision: 1, ops: [] }], [plugin()]), [{ id: 1, target: "org", ops: [hide("x")] }, { id: 2, target: "me", ops: [hide("y")] }], []);
    expect(out.map((o) => o.overlay)).toEqual(["plugin:exowatt.purchase-requests", "org", "eng", "me"]);
  });
});

describe("the store", () => {
  it("starts from the cached inputs (plugins handed over), refetches into the cache, keeps them when offline", async () => {
    const storage = memory();
    storage.map.set(INPUTS_KEY, JSON.stringify({ v: 1, at: 500, inputs: inputs([], [plugin()], "r0") }));
    const fetchInputs = vi.fn<() => Promise<LayoutInputs>>().mockResolvedValueOnce(inputs([], [], "r1")).mockRejectedValueOnce(new Error("offline"));
    const { deps } = fakes({ storage, fetchInputs });
    const store = createLayoutStore(deps);
    expect(store.snapshot()).toMatchObject({ source: "cache", fetchedAt: 500, error: null });
    expect(store.snapshot().layout.pages[PAGE]).toBeDefined();
    expect(deps.pluginInputs).toHaveBeenLastCalledWith([plugin()]);
    await store.refresh();
    expect(store.snapshot()).toMatchObject({ source: "server", fetchedAt: 1_000, error: null });
    expect(store.snapshot().layout.pages[PAGE]).toBeUndefined();
    expect(JSON.parse(storage.map.get(INPUTS_KEY)!)).toEqual({ v: 1, at: 1_000, inputs: inputs([], [], "r1") });
    expect(deps.pluginInputs).toHaveBeenLastCalledWith([]);
    await store.refresh();
    expect(store.snapshot()).toMatchObject({ source: "server", error: "offline" });
    expect(store.snapshot().inputs?.revision).toBe("r1");
  });

  it("ignores a broken or foreign cache, and a refetch that changed nothing keeps the layout object", async () => {
    const storage = memory();
    storage.map.set(INPUTS_KEY, "{ not json");
    const { deps, published } = fakes({ storage });
    const store = createLayoutStore(deps);
    expect(store.snapshot().source).toBe("base");
    const first = store.snapshot().layout;
    await store.refresh();
    expect(store.snapshot().layout).toBe(first);
    expect(published).toHaveLength(1);
  });

  it("runs one fetch at a time: calls made during one get one more after it", async () => {
    let release!: () => void;
    const fetchInputs = vi.fn(() => new Promise<LayoutInputs>((ok) => (release = () => ok(inputs()))));
    const store = createLayoutStore(fakes({ fetchInputs }).deps);
    const a = store.refresh();
    const b = store.refresh();
    const c = store.refresh();
    release();
    await Promise.resolve();
    await new Promise((ok) => setTimeout(ok, 0));
    release();
    await Promise.all([a, b, c]);
    expect(fetchInputs).toHaveBeenCalledTimes(2);
  });

  it("shows local ops at once (undo takes them back), saves them, and refetches", async () => {
    const { deps, published } = fakes();
    const store = createLayoutStore(deps);
    const undo = store.applyLocalOps("me", [{ op: "hide", target: "space:dodo" }]);
    expect(store.snapshot().pending).toBe(1);
    expect(store.snapshot().layout.spaces.find((s) => s.id === "dodo")!.hidden).toBe(true);
    undo();
    expect(store.snapshot().pending).toBe(0);
    expect(store.snapshot().layout.spaces.find((s) => s.id === "dodo")!.hidden).toBe(false);
    expect(published).toHaveLength(3);

    store.applyLocalOps("me", [{ op: "hide", target: "space:dodo" }]);
    const ops: LayoutOp[] = [{ op: "hide", target: "space:dodo" }];
    vi.mocked(deps.fetchInputs).mockResolvedValueOnce(inputs([{ slug: "person-1", scope: "person", revision: 2, ops }], [], "r2"));
    await store.saveOps("me", ops, "tidy");
    expect(deps.appendOps).toHaveBeenCalledWith("me", ops, "tidy");
    expect(store.snapshot()).toMatchObject({ pending: 0, source: "server" });
    expect(store.snapshot().layout.spaces.find((s) => s.id === "dodo")!.hidden).toBe(true);
  });

  it("drops a failed save's local ops and rethrows; Reset clears my overlay", async () => {
    const appendOps = vi.fn().mockRejectedValue(new Error("forbidden"));
    const fetchInputs = vi.fn(async () => inputs([{ slug: "person-1", scope: "person", revision: 2, ops: [{ op: "hide", target: "space:dodo" }] }]));
    const { deps } = fakes({ appendOps, fetchInputs });
    const store = createLayoutStore(deps);
    await store.refresh();
    store.applyLocalOps("org", [{ op: "hide", target: "space:rnd" }]);
    await expect(store.saveOps("org", [{ op: "hide", target: "space:rnd" }])).rejects.toThrow("forbidden");
    expect(store.snapshot().pending).toBe(0);
    expect(store.snapshot().layout.spaces.find((s) => s.id === "rnd")!.hidden).toBe(false);
    fetchInputs.mockResolvedValueOnce(inputs([{ slug: "person-1", scope: "person", revision: 3, ops: [] }]));
    await store.resetMine();
    expect(deps.resetMine).toHaveBeenCalled();
    expect(store.snapshot().layout.spaces.find((s) => s.id === "dodo")!.hidden).toBe(false);
  });
});

describe("the shell reads the layout", () => {
  it("hides spaces and rows from the sidebar and cycling but keeps them in the catalog; renames reach the rows", async () => {
    const session = initialSession(catalog);
    expect(spaceNav("procurement")).toEqual(catalog.spaces[0].nav.map((e) => e.kind));
    const undo = layoutStore.applyLocalOps("me", [
      { op: "hide", target: "space:rnd" },
      { op: "hide", target: "space:procurement/nav:inventory.sheet" },
      { op: "set", target: "global/nav:changewatch", values: { label: "Changes" } },
      { op: "set", target: "space:dodo", values: { title: "Robots" } },
    ]);
    expect(currentLayout().spaces.find((s) => s.id === "rnd")!.hidden).toBe(true);
    expect(isSpaceHidden("rnd")).toBe(true);
    expect(visibleSpaces(session).map((s) => s.id)).not.toContain("rnd");
    expect(visibleSpaces(session, true)).toHaveLength(session.spaces.length);
    expect(spaceNav("procurement")).not.toContain("inventory.sheet");
    expect(spaceNavItems("procurement", true).find((i) => i.kind === "inventory.sheet")).toMatchObject({ hidden: true });
    expect(globalNav().find((i) => i.kind === "changewatch")!.label).toBe("Changes");
    // The effective catalog keeps the hidden space and row (their tabs stay) and takes the rename.
    const c = currentCatalog();
    expect(c.spaces.map((s) => s.id)).toEqual(catalog.spaces.map((s) => s.id));
    expect(c.spaces[0].nav.map((e) => e.kind)).toContain("inventory.sheet");
    expect(c.spaces.find((s) => s.id === "dodo")!.name).toBe("Robots");
    expect(omega.catalog).toBe(c);
    undo();
    expect(currentCatalog()).toBe(catalog);
    expect(spaceNav("procurement")).toContain("inventory.sheet");
  });

  it("never hides every space", () => {
    const session = initialSession(catalog);
    const undo = layoutStore.applyLocalOps("me", catalog.spaces.map((s) => ({ op: "hide" as const, target: `space:${s.id}` })));
    expect(visibleSpaces(session)).toHaveLength(session.spaces.length);
    undo();
  });
});

describe("layout_apply_ops arguments", () => {
  it("takes me (default), org or an overlay slug as target", () => {
    expect(toolTarget(undefined)).toBe("me");
    expect(toolTarget("org")).toBe("org");
    expect(toolTarget("night-shift")).toBe("night-shift");
    expect(() => toolTarget("Night Shift")).toThrow(/overlay slug/);
  });

  it("checks the ops' shape only", () => {
    expect(toolOps([{ op: "hide", target: "space:rnd" }])).toHaveLength(1);
    expect(() => toolOps([])).toThrow(/non-empty/);
    expect(() => toolOps([{ op: "rename", target: "x" }])).toThrow(/ops\[0\]/);
  });
});
