// Customize mode on screen (CONTRACT §6.5): chrome, dimmed hidden parts, no nested buttons, keyboard, Arrange…, the
// pickers, the sidebar and the banner. The real store over a fake server; miniResolve stands in for T-03's resolve().
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layout, LayoutNode, LayoutOp, OverlayOps, PluginInput } from "../layout/types";
import type { PlatformMe } from "../types";
import { childAddress, childList, findNode, humanize, nameOf, pageIdOf, parentOf } from "./tree";
import { ConnectError } from "../../omega/connect";

function place<T extends { id: string }>(list: T[], node: T, op: { before?: string; after?: string }) {
  const i = op.before ? list.findIndex((n) => n.id === op.before) : op.after ? list.findIndex((n) => n.id === op.after) + 1 : list.length;
  list.splice(i < 0 || (op.after && i === 0) ? list.length : i, 0, node);
}

function applyOp(l: Layout, op: LayoutOp) {
  if (op.op === "add" && op.parent === "page") return void (l.pages[op.node.id] = op.node as never);
  if (op.op === "add") {
    const owner = findNode(l, op.parent) as LayoutNode | null;
    if (owner && !owner.children) owner.children = [];
    const list = childList(l, op.parent);
    return list && place(list as { id: string }[], structuredClone(op.node), op);
  }
  const node = findNode(l, op.target);
  if (!node) return;
  if (op.op === "hide" || op.op === "show") node.hidden = op.op === "hide";
  else if (op.op === "set") Object.assign(node, op.values);
  else {
    const list = childList(l, parentOf(op.target) ?? "") as { id: string }[];
    list.splice(list.indexOf(node), 1);
    if (op.op === "move") place(list, node, op);
  }
}

/** hide, show, set, move, add and remove anywhere: enough of resolve() for Customize. */
function miniResolve(base: Layout, overlays: readonly OverlayOps[]) {
  const l: Layout = structuredClone(base);
  for (const o of overlays) for (const op of o.ops) applyOp(l, op);
  return { layout: l, warnings: [] };
}

const server = vi.hoisted(() => ({ ops: [] as unknown[], fail: null as Error | null, apis: null as unknown[] | null, me: null as unknown }));
vi.mock("../layout/resolve", () => ({ resolve: vi.fn((b: Layout, o: readonly OverlayOps[]) => miniResolve(b, o)) }));
vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  layoutInputs: vi.fn(async () => ({ revision: "r", base_version: "b", overlays: [{ slug: "person-1", scope: "person", revision: 1, ops: [...server.ops] }], plugins: [] })),
  appendMyLayoutOps: vi.fn(async (ops: unknown[]) => {
    if (server.fail) throw server.fail;
    server.ops.push(...ops);
    return { overlay: { slug: "person-1" }, revision: 2 };
  }),
  appendOverlayOps: vi.fn(async () => {
    if (server.fail) throw server.fail;
    return { overlay: { slug: "org" }, revision: 2 };
  }),
  resetMyLayout: vi.fn(async () => void (server.ops = [])),
  listApis: vi.fn(async () => {
    if (!server.apis) throw new Error("offline");
    return server.apis;
  }),
  listOverlays: vi.fn(async () => [
    { slug: "field-techs", name: "Field techs", scope: "audience", owner_person_id: "p-1" },
    { slug: "someone-elses", name: "Someone else's", scope: "audience", owner_person_id: "p-2" },
  ]),
}));
vi.mock("../layout/hooks", async (orig) => ({ ...(await orig<typeof import("../layout/hooks")>()), useMe: () => server.me }));

import * as api from "../api";
import { builtinBase } from "../layout/base";
import { arrange, currentLayout } from "../layout/hooks";
import { layoutTools } from "../layout/tools";
import { layoutStore } from "../layout/store";
import { SectionList } from "../sections/SectionList";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import InventoryPage from "../../pages/sheets/InventoryPage";
import { inventoryMirror } from "../../pages/sheets/live/fixtures";
import type { PageProps } from "../../pages/types";
import { CustomizeBanner, startCustomize, stopCustomize, TabChrome, toggleCustomize } from ".";
import { forgetApis } from "./AddSection";
import { targetOptions } from "./Banner";
import { addedAddress, addNavOp, addSectionOp, dropOp, freshId, gesturesFor, inverseOps, moveOp, renameOp, visibilityOp } from "./ops";
import { addableComponents, controlOf, propsFromForm, startValues } from "./props";
import { finish, perform, resetSessionForTests, SAVE_DEBOUNCE_MS, sessionView, undo } from "./session";
import { customizeState } from "./state";
import { AddPage, addablePages, NavEdit, navId, SpaceEdit } from "./sidebar";
import { extensions } from "../../shell/extensions";

const INV = "page:inventory.sheet";
const sectionIds = (page = "inventory.sheet") => currentLayout().pages[page].sections.map((s) => s.id);
const saved = () => (api.appendMyLayoutOps as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as LayoutOp[]);

function props(kind: string): PageProps {
  return {
    tab: { id: "t-1", page: { kind, params: {} }, title: kind, parent: null, createdAt: "", lastSeen: "" },
    space: { id: "procurement", name: "Procurement", icon: "box", color: "orange", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

async function serverHas(ops: LayoutOp[]) {
  server.ops = [...ops];
  await act(() => layoutStore.refresh());
}

/** The inventory page has drawn its sections (its data arrives a moment after the first render). */
const loaded = () => screen.findAllByRole("columnheader");
const bar = (name: string) => screen.getByRole("toolbar", { name: `Section: ${name}` });
const section = (id: string) => document.querySelector<HTMLElement>(`.cz-section[data-cz-id="${id}"]`)!;

beforeEach(async () => {
  server.fail = null;
  server.apis = [{ slug: "purchase-requests", title: "Purchase requests" }];
  server.me = null;
  vi.mocked(api.appendMyLayoutOps).mockClear();
  vi.mocked(api.resetMyLayout).mockClear();
  vi.mocked(api.appendOverlayOps).mockClear();
  forgetApis();
  mirror.dispose();
  clearQueries();
  await serverHas([]);
  resetSessionForTests();
});
afterEach(async () => {
  cleanup();
  await act(async () => {
    stopCustomize();
    await finish();
  });
  resetSessionForTests();
  mirror.dispose();
  setDataBackend(null);
});

describe("a page in Customize mode", () => {
  beforeEach(() => setDataBackend(fakeData({ status: signedInStatus(), mirror: inventoryMirror() })));

  it("puts chrome on each section, dims the hidden ones, and never nests a button in a button", async () => {
    await serverHas([
      { op: "hide", target: `${INV}/section:filters` },
      { op: "hide", target: `${INV}/section:stock/column:where` },
    ]);
    render(<InventoryPage {...props("inventory.sheet")} />);
    await loaded();
    expect(screen.queryByRole("toolbar", { name: /^Section:/ })).toBeNull();
    act(() => startCustomize({ kind: "me" }));
    expect(bar("Filters")).toBeTruthy();
    expect(bar("Stock")).toBeTruthy();
    expect(section("filters").dataset.hidden).toBe("true");
    expect(within(bar("Filters")).getByText("Hidden")).toBeTruthy();
    expect(within(bar("Filters")).getByRole("button", { name: "Show Filters" })).toBeTruthy();
    expect(section("stock").dataset.hidden).toBeUndefined();
    const where = (await screen.findAllByRole("columnheader")).find((h) => h.textContent?.startsWith("Where"))!;
    expect(where.textContent).toBe("WhereHidden");
    expect(screen.getAllByRole("button", { name: /Add section/ }).length).toBe(3);
    expect(document.querySelectorAll("button button, button a[href], a[href] button")).toHaveLength(0);
    act(() => stopCustomize());
    expect(document.querySelector(".cz-section")).toBeNull();
    expect((await screen.findAllByRole("columnheader")).map((h) => h.textContent)).not.toContain("Where");
  });

  it("moves, hides and renames by keyboard; the gestures save as one batch", async () => {
    render(<InventoryPage {...props("inventory.sheet")} />);
    await loaded();
    act(() => startCustomize({ kind: "me" }));
    const handle = within(bar("Stock")).getByRole("button", { name: "Reorder Stock" });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(sectionIds()).toEqual(["stock", "filters"]);
    expect(document.activeElement).toBe(within(bar("Stock")).getByRole("button", { name: "Reorder Stock" }));
    expect(within(bar("Stock")).getByRole("button", { name: "Move Stock up" })).toHaveProperty("disabled", true);

    fireEvent.keyDown(bar("Stock"), { key: "ArrowDown", altKey: true });
    expect(sectionIds()).toEqual(["filters", "stock"]);

    fireEvent.click(within(bar("Filters")).getByRole("button", { name: "Hide Filters" }));
    expect(section("filters").dataset.hidden).toBe("true");

    fireEvent.click(within(bar("Stock")).getByRole("button", { name: "Rename Stock" }));
    const input = screen.getByRole("textbox", { name: "New name for Stock" });
    fireEvent.change(input, { target: { value: "On hand" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(bar("On hand")).toBeTruthy();
    expect(saved()).toEqual([]);

    await act(() => finish());
    expect(saved()).toEqual([
      [
        { op: "move", target: `${INV}/section:stock`, before: "filters" },
        { op: "move", target: `${INV}/section:stock`, after: "filters" },
        { op: "hide", target: `${INV}/section:filters` },
        { op: "set", target: `${INV}/section:stock`, values: { title: "On hand" } },
      ],
    ]);
    expect(customizeState().active).toBe(false);
  });

  it("a failed save puts the page back and the banner says why, with the hint", async () => {
    server.fail = Object.assign(new Error("Your layout couldn't be saved"), { code: "conflict", hint: "Reload and try again." });
    render(
      <>
        <InventoryPage {...props("inventory.sheet")} />
        <CustomizeBanner />
      </>,
    );
    await loaded();
    act(() => startCustomize({ kind: "me" }));
    fireEvent.click(within(bar("Filters")).getByRole("button", { name: "Hide Filters" }));
    expect(section("filters").dataset.hidden).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your layout couldn't be saved");
    expect(alert.textContent).toContain("Reload and try again.");
    expect(section("filters").dataset.hidden).toBeUndefined();
    expect(customizeState().active).toBe(true);
  });
});

describe("Arrange…", () => {
  beforeEach(() => setDataBackend(fakeData({ status: signedInStatus(), mirror: inventoryMirror() })));

  it("lists a table's columns: hide, rename and move them by keyboard", async () => {
    render(<InventoryPage {...props("inventory.sheet")} />);
    await loaded();
    act(() => startCustomize({ kind: "me" }));
    fireEvent.click(within(bar("Stock")).getByRole("button", { name: "Arrange Stock…" }));
    const dialog = screen.getByRole("dialog", { name: "Arrange Stock" });
    const rows = () => within(dialog).getAllByRole("listitem");
    const names = () => rows().map((r) => r.querySelector(".cz-name")?.textContent);
    expect(names()).toEqual(["Part", "Place", "On hand", "Where", "Status", "Updated"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hide Where" }));
    expect(within(dialog).getByRole("button", { name: "Show Where" })).toBeTruthy();
    const down = within(dialog).getByRole("button", { name: "Move Part down" });
    down.focus();
    fireEvent.keyDown(down, { key: "ArrowDown", altKey: true });
    expect(rows()[1].querySelector(".cz-name")?.textContent).toBe("Part");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Move Part down" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename On hand" }));
    const input = within(dialog).getByRole("textbox", { name: "New name for On hand" });
    fireEvent.change(input, { target: { value: "Count" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(names()).toEqual(["Place", "Part", "Count", "Where", "Status", "Updated"]);
    expect(rows()[3].dataset.hidden).toBe("true");
    expect(findNode(currentLayout(), `${INV}/section:stock/column:where`)?.hidden).toBe(true);
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Done" })[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fields only hide, and required ones not at all", () => {
    const node = findNode(currentLayout(), "page:deploy.sites/section:table") as LayoutNode;
    act(() => startCustomize({ kind: "me" }));
    render(<SectionList address="page:deploy.sites" render={{ table: () => <p>Sites</p> }} />);
    fireEvent.click(screen.getByRole("button", { name: "Arrange Sites…" }));
    const dialog = screen.getByRole("dialog", { name: "Arrange Sites" });
    const row = (id: string) => dialog.querySelector<HTMLElement>(`[data-cz-id="${id}"]`)!;
    expect(node.children?.find((c) => c.id === "unit")?.props?.required).toBe(true);
    expect(within(row("unit")).queryAllByRole("button")).toHaveLength(0);
    expect(within(row("unit")).getByText("Always shown")).toBeTruthy();
    expect(within(row("status")).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Hide Status"]);
  });
});

describe("+ Add section", () => {
  const page = () => <SectionList address={INV} render={{ filters: () => <p>Filters here</p>, stock: () => <p>Stock here</p> }} />;

  it("adds a no-code block with its props right where it was asked for", async () => {
    act(() => startCustomize({ kind: "me" }));
    render(page());
    fireEvent.click(screen.getAllByRole("button", { name: "Add section" })[1]);
    const dialog = screen.getByRole("dialog", { name: "Add a section" });
    expect(within(dialog).getByRole("group", { name: "Building blocks" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Text/ }));
    const form = screen.getByRole("dialog", { name: "Add Text" });
    expect(form.contains(document.activeElement) && document.activeElement?.tagName).toBe("INPUT");
    fireEvent.click(within(form).getByRole("button", { name: "Back" }));
    expect(document.activeElement?.textContent).toMatch(/^Text/);
    fireEvent.click(document.activeElement!);
    fireEvent.click(within(form).getByRole("button", { name: "Add section" }));
    expect(within(form).getByText("Markdown is required")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox", { name: /Markdown/ }), { target: { value: "Count weekly." } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Title/ }), { target: { value: "How we count" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add section" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sectionIds()).toEqual(["filters", "how-we-count", "stock"]);
    expect(currentLayout().pages["inventory.sheet"].sections[1]).toEqual({ id: "how-we-count", kind: "section", component: "os.markdown", title: "How we count", props: { text: "Count weekly." } });
    expect(bar("How we count")).toBeTruthy();
  });

  it("picks the API from the published ones, else asks for its slug", async () => {
    act(() => startCustomize({ kind: "me" }));
    render(page());
    fireEvent.click(screen.getAllByRole("button", { name: "Add section" })[2]);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Table/ }));
    const select = await screen.findByRole("combobox", { name: /API/ });
    expect(within(select).getByRole("option", { name: "Purchase requests (purchase-requests)" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "purchase-requests" } });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Add Table" })).getByRole("button", { name: "Add section" }));
    expect(currentLayout().pages["inventory.sheet"].sections.at(-1)).toEqual({ id: "table", kind: "section", component: "os.table", props: { api: "purchase-requests" } });
    cleanup();

    server.apis = null;
    forgetApis();
    render(page());
    fireEvent.click(screen.getAllByRole("button", { name: "Add section" })[0]);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Number/ }));
    expect(await screen.findByText("Couldn't list the APIs: type the API's slug.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /API/ })).toBeTruthy();
  });
});

describe("tabs while customizing", () => {
  it("a hidden tab stays listed, dimmed with Hidden, and its chrome has nothing to click", async () => {
    await serverHas([{ op: "hide", target: "page:ops.board/section:board/tab:fault" }]);
    act(() => startCustomize({ kind: "me" }));
    render(
      <button type="button">
        <TabChrome address="page:ops.board/section:board/tab:fault" node={{ id: "fault", kind: "tab", title: "Faults" }}>
          Faults
        </TabChrome>
      </button>,
    );
    const tab = screen.getByRole("button", { name: /Faults/ });
    expect(tab.textContent).toBe("FaultsHidden");
    expect(tab.querySelector("[data-hidden]")).toBeTruthy();
    expect(tab.querySelectorAll("button, a, input, [tabindex]")).toHaveLength(0);
  });
});

describe("the sidebar while customizing", () => {
  const procurement = () => currentLayout().spaces.find((s) => s.id === "procurement")!;
  const navPages = () => procurement().nav.map((n) => n.page);
  const rows = () => (
    <>
      {procurement().nav.slice(0, 3).map((n) => (
        <NavEdit key={n.id} parent="space:procurement" page={n.page}>
          <button className="tab">{n.page}</button>
        </NavEdit>
      ))}
      <AddPage parent="space:procurement" label="Procurement" />
    </>
  );

  it("reorders by Alt+↑/↓ and drag, hides with the eye, renames in place", () => {
    act(() => startCustomize({ kind: "me" }));
    const [a, b, c] = navPages();
    const { rerender } = render(rows());
    const first = screen.getByRole("button", { name: a });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(navPages().slice(0, 3)).toEqual([b, a, c]);
    rerender(rows());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: a }));

    const drag = document.querySelector<HTMLElement>(`[data-cz-id="${procurement().nav[2].id}"]`)!;
    const onto = document.querySelector<HTMLElement>(`[data-cz-id="${procurement().nav[0].id}"]`)!;
    fireEvent.dragStart(drag);
    fireEvent.dragOver(onto, { clientY: 0 });
    fireEvent.drop(onto, { clientY: 0 });
    expect(navPages().slice(0, 3)).toEqual([c, b, a]);
    rerender(rows());

    const label = currentLayout().pages[c].title;
    fireEvent.click(screen.getByRole("button", { name: `Hide the ${label} page` }));
    expect(procurement().nav[0].hidden).toBe(true);
    rerender(rows());
    expect(screen.getByRole("button", { name: `Show the ${label} page` })).toBeTruthy();
    expect(document.querySelector(`[data-cz-id="${procurement().nav[0].id}"]`)?.textContent).toContain("Hidden");

    fireEvent.click(screen.getByRole("button", { name: `Rename the ${label} page` }));
    const input = screen.getByRole("textbox", { name: `New name for the ${label} page` });
    fireEvent.change(input, { target: { value: "Stock" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(procurement().nav[0].label).toBe("Stock");
    expect(document.querySelectorAll("button button")).toHaveLength(0);
  });

  it("spaces reorder and hide too; + Add page adds a nav row", () => {
    act(() => startCustomize({ kind: "me" }));
    const ids = () => currentLayout().spaces.map((s) => s.id);
    const [s1, s2] = ids();
    render(
      <>
        {[s1, s2].map((id) => (
          <SpaceEdit key={id} id={id}>
            <button className="space-row">{id}</button>
          </SpaceEdit>
        ))}
        <AddPage parent="space:procurement" label="Procurement" />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: s1 }), { key: "ArrowDown", altKey: true });
    expect(ids().slice(0, 2)).toEqual([s2, s1]);
    const title = currentLayout().spaces.find((s) => s.id === s2)!.title;
    fireEvent.click(screen.getByRole("button", { name: `Hide the ${title} space` }));
    expect(currentLayout().spaces.find((s) => s.id === s2)!.hidden).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Add page" }));
    const dialog = screen.getByRole("dialog", { name: "Add a page to Procurement" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Canvas/ }));
    expect(procurement().nav.at(-1)).toEqual({ id: "canvas", page: "canvas", hidden: false });
  });

  it("renders nothing extra outside Customize", () => {
    render(rows());
    expect(document.querySelector(".cz-side")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull();
  });
});

describe("the banner and the ways in", () => {
  const me = (admin: boolean): PlatformMe => ({ person: { id: "p-1", email: "a@x", name: "A" }, roles: [], admin, can: { edit_org_layout: false, publish_api: false, publish_plugin: false, flight_everyone: false, manage_grants: false } });

  it("offers Just me; Everyone for admins; the audience overlays they own", () => {
    const list = [{ slug: "mine", name: "Mine", scope: "audience", owner_person_id: "p-1" }, { slug: "theirs", name: "Theirs", scope: "audience", owner_person_id: "p-2" }, { slug: "org", name: "Org", scope: "org", owner_person_id: null }] as never;
    expect(targetOptions(me(false), list, { kind: "me" }).map((o) => o.label)).toEqual(["Just me", "Mine"]);
    expect(targetOptions({ ...me(false), can: { ...me(false).can, edit_org_layout: true } }, list, { kind: "me" }).map((o) => o.value)).toEqual(["me", "org", "mine"]);
    expect(targetOptions(me(true), list, { kind: "me" }).map((o) => o.value)).toEqual(["me", "org", "mine", "theirs"]);
    expect(targetOptions(null, [], { kind: "overlay", slug: "x" }).map((o) => o.value)).toEqual(["me", "x"]);
  });

  it("switches target, undoes, resets after a confirmation, and Escape is Done", async () => {
    server.me = me(true);
    render(<CustomizeBanner />);
    expect(screen.queryByRole("region", { name: "Customize layout" })).toBeNull();
    act(() => toggleCustomize());
    const banner = screen.getByRole("region", { name: "Customize layout" });
    const select = within(banner).getByRole("combobox", { name: "Changes apply to" });
    await waitFor(() => expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Just me", "Everyone", "Field techs", "Someone else's"]));
    fireEvent.change(select, { target: { value: "field-techs" } });
    expect(customizeState().target).toEqual({ kind: "overlay", slug: "field-techs" });
    expect(within(banner).queryByRole("button", { name: "Reset" })).toBeNull();
    fireEvent.change(select, { target: { value: "me" } });

    const undo = within(banner).getByRole("button", { name: "Undo" });
    expect(undo).toHaveProperty("disabled", true);
    render(<SectionList address={INV} render={{ filters: () => <p>F</p>, stock: () => <p>S</p> }} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide Filters" }));
    expect(undo).toHaveProperty("disabled", false);
    fireEvent.click(undo);
    expect(section("filters").dataset.hidden).toBeUndefined();

    await serverHas([{ op: "hide", target: `${INV}/section:stock` }]);
    fireEvent.click(within(banner).getByRole("button", { name: "Reset" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(customizeState().active).toBe(true);
    const confirm = screen.getByRole("alertdialog", { name: "Reset your layout?" });
    await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Reset" })));
    await waitFor(() => expect(api.resetMyLayout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(section("stock").dataset.hidden).toBeUndefined());

    await act(async () => fireEvent.keyDown(document.body, { key: "Escape" }));
    await waitFor(() => expect(customizeState().active).toBe(false));
    expect(screen.queryByRole("region", { name: "Customize layout" })).toBeNull();
  });

  it("⌘K has Customize layout and the banner is a shell overlay", () => {
    const cmd = extensions.commands.find((c) => c.id === "customize")!;
    expect(cmd.title).toBe("Customize layout");
    cmd.run({} as never);
    expect(customizeState()).toEqual({ active: true, target: { kind: "me" } });
    expect(extensions.overlays.some((o) => o.id === "customize")).toBe(true);
  });
});

// ---------- each gesture as ops (CONTRACT §3.3), and Undo's inverse ops ----------

const STOCK = `${INV}/section:stock`;
const hide = (id: string): LayoutOp => visibilityOp(`${INV}/section:${id}`, true);
const show = (id: string): LayoutOp => visibilityOp(`${INV}/section:${id}`, false);

describe("gesture ops", () => {
  it("rename: nav rows by label, everything else by title; blank renames nothing", () => {
    expect(renameOp("space:rnd/nav:cad", "nav", "  Models ")).toEqual({ op: "set", target: "space:rnd/nav:cad", values: { label: "Models" } });
    expect(renameOp(`${STOCK}/column:qty`, "column", "Qty")).toEqual({ op: "set", target: `${STOCK}/column:qty`, values: { title: "Qty" } });
    expect(renameOp(STOCK, "section", "   ")).toBeNull();
  });

  it("move by a step or a drop names its neighbour; nothing past the ends, no-op drops are no op", () => {
    const ids = ["a", "b", "c"];
    expect(moveOp(`${INV}/section:b`, ids, "b", -1)).toEqual({ op: "move", target: `${INV}/section:b`, before: "a" });
    expect(moveOp(`${INV}/section:b`, ids, "b", 1)).toEqual({ op: "move", target: `${INV}/section:b`, after: "c" });
    expect(moveOp(`${INV}/section:a`, ids, "a", -1)).toBeNull();
    expect(dropOp("space:a", ids, "a", "c", true)).toEqual({ op: "move", target: "space:a", after: "c" });
    expect(dropOp("space:c", ids, "c", "a", false)).toEqual({ op: "move", target: "space:c", before: "a" });
    expect(dropOp("space:a", ids, "a", "b", false)).toBeNull();
    expect(dropOp("space:b", ids, "b", "a", true)).toBeNull();
  });

  it("adds carry an explicit kind and a fresh id; nav rows name their page", () => {
    const node: LayoutNode = { id: "notes", component: "os.markdown", props: { text: "Hi" } };
    expect(addSectionOp(INV, node, "stock")).toEqual({ op: "add", parent: INV, node: { ...node, kind: "section" }, before: "stock" });
    expect(addNavOp("global", "canvas", "canvas~2")).toEqual({ op: "add", parent: "global", node: { id: "canvas~2", page: "canvas", hidden: false } });
    expect(freshId("Open requests", [])).toBe("open-requests");
    expect(freshId("Table", ["table", "table-2"])).toBe("table-3");
    expect(freshId("!!!", [])).toBe("section");
    expect(addedAddress({ op: "add", parent: "space:rnd", node: { id: "cfg:x", page: "cfg:x", hidden: false } })).toBe("space:rnd/nav:cfg%3Ax");
    expect(addedAddress({ op: "add", parent: STOCK, node: { id: "cost", kind: "column" } })).toBe(`${STOCK}/column:cost`);
  });

  it("fields only hide, required fields nothing; everything else hides, renames and moves", () => {
    expect(gesturesFor("field", {})).toEqual({ hide: true, rename: false, move: false });
    expect(gesturesFor("field", { props: { required: true } })).toEqual({ hide: false, rename: false, move: false });
    expect(gesturesFor("tab", {})).toEqual({ hide: true, rename: true, move: true });
  });

  it("the inverse of a batch: hide ↔ show, the old title back, the old place back, add → remove", () => {
    const base = builtinBase();
    const page = base.pages["inventory.sheet"];
    const l = { ...base, pages: { ...base.pages, "inventory.sheet": { ...page, sections: page.sections.map((s) => (s.id === "stock" ? { ...s, title: "Stock", hidden: true } : s)) } } };
    expect(inverseOps(l, [hide("filters"), show("stock"), { op: "set", target: STOCK, values: { title: "Inventory" } }, { op: "move", target: `${INV}/section:filters`, after: "stock" }, addSectionOp(INV, { id: "notes", component: "os.markdown" })])).toEqual([
      { op: "remove", target: `${INV}/section:notes` },
      { op: "move", target: `${INV}/section:filters`, before: "stock" },
      { op: "set", target: STOCK, values: { title: "Stock" } },
      hide("stock"),
      show("filters"),
    ]);
    expect(inverseOps(base, [{ op: "set", target: `${INV}/section:filters`, values: { title: "Find" } }])).toEqual([{ op: "set", target: `${INV}/section:filters`, values: { title: "Filters" } }]);
    expect(inverseOps(base, [{ op: "move", target: STOCK, before: "filters" }])).toEqual([{ op: "move", target: STOCK, after: "filters" }]);
  });

  it("reads the layout by address, and names an untitled node by its id in words", () => {
    const base = builtinBase();
    expect(childList(base, STOCK)?.map((n) => n.id)).toEqual(["part", "location", "qty", "where", "status", "updated"]);
    expect(childList(base, "space")?.length).toBe(base.spaces.length);
    expect(parentOf("space:rnd")).toBe("space");
    expect(parentOf("global/nav:changewatch")).toBe("global");
    expect(childAddress("page:plugin%3Ax%2Fy", "section", "a b")).toBe("page:plugin%3Ax%2Fy/section:a%20b");
    expect(pageIdOf("page:plugin%3Ax%2Fy/section:a")).toBe("plugin:x/y");
    expect(humanize("type-part-revision")).toBe("Type part revision");
    expect(nameOf({ id: "on-board" })).toBe("On board");
  });

  it("tabs and columns keep their hidden ones, marked, only while customizing", () => {
    const defaults = [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }];
    const nodes: LayoutNode[] = [{ id: "b", kind: "tab", hidden: true, title: "Bee" }, { id: "a", kind: "tab" }];
    expect(arrange(defaults, nodes)).toEqual([{ id: "a", title: "A" }, { id: "c", title: "C" }]);
    expect(arrange(defaults, nodes, true)).toEqual([{ id: "b", title: "Bee", hidden: true }, { id: "a", title: "A" }, { id: "c", title: "C" }]);
  });
});

describe("what the pickers offer", () => {
  const plugin: PluginInput = {
    id: "exowatt.requests",
    version: "1.0.0",
    digest: "d".repeat(64),
    remote: { name: "r", entry: "/x.js" },
    exposes: { "./RequestsPage": { kind: "page" }, "./PartRequests": { kind: "section" }, "./OpenRequests": { kind: "widget" } },
    contributes: { sections: [{ page: "os.entity", parent: "page:os.entity", id: "part-requests", component: "./PartRequests", title: "Purchase requests" }] },
    settings: {},
    status: "installed",
  };

  it("+ Add section: the os.* blocks, then installed plugins' sections and widgets (no pages)", () => {
    const all = addableComponents([plugin, { ...plugin, id: "off", status: "available" }]);
    expect(all.map((o) => o.ref)).toEqual(expect.arrayContaining(["os.table", "os.form", "os.markdown", "os.stat"]));
    expect(all.map((o) => o.ref)).not.toContain("os.page");
    expect(all.filter((o) => o.plugin).map((o) => [o.ref, o.title, o.kind])).toEqual([
      ["plugin:exowatt.requests/./PartRequests", "Purchase requests", "section"],
      ["plugin:exowatt.requests/./OpenRequests", "Open requests", "widget"],
    ]);
  });

  it("its props form: defaults to start, typed props out (defaults left out), and what's wrong", () => {
    const table = addableComponents([]).find((o) => o.ref === "os.table")!;
    const start = startValues(table.propsHint);
    expect(start).toMatchObject({ api: "", search: false, open: "drawer", pageSize: "25" });
    expect(["api", "filters", "columns", "open", "search"].map((k) => controlOf(k, table.propsHint[k]))).toEqual(["api", "list", "json", "select", "checkbox"]);
    const done = propsFromForm(table.propsHint, { ...start, api: "purchase-requests", filters: "status, vendor", search: true, pageSize: "50", columns: '[{"field":"title"}]' });
    expect(done).toEqual({ errors: {}, props: { api: "purchase-requests", filters: ["status", "vendor"], search: true, pageSize: 50, columns: [{ field: "title" }] } });
    expect(propsFromForm(table.propsHint, { ...start, pageSize: "500", columns: "[" }).errors).toEqual({ api: "API is required", pageSize: "Page size must be at most 200", columns: "Columns isn't valid JSON" });
  });

  it("+ Add page: pages the list doesn't have, built-in kinds that stand alone, cfg: and plugin pages", () => {
    const base = builtinBase();
    const l: Layout = {
      ...base,
      pages: {
        ...base.pages,
        "cfg:requests": { id: "cfg:requests", title: "Requests", source: "config", component: "os.page", sections: [] },
        "plugin:x/p": { id: "plugin:x/p", title: "Plugin page", source: "plugin", plugin: "x", component: "plugin:x/./P", sections: [] },
      },
    };
    const nav = l.spaces.find((s) => s.id === "procurement")!.nav;
    const offered = addablePages(l, "space:procurement").map((o) => o.page);
    expect(offered).toEqual(expect.arrayContaining(["cfg:requests", "plugin:x/p", "canvas", "ops.board"]));
    for (const k of [...nav.map((n) => n.page), "web", "app", "os.entity", "mfg.journey", "deploy.unit"]) expect(offered).not.toContain(k);
    expect(navId(l, "space:procurement", "cfg:requests")).toBe("cfg:requests");
    expect(navId(l, "space:procurement", nav[0].id)).toBe(`${nav[0].id}~2`);
  });
});

// ---------- the session: shown at once, saved in 800 ms batches, reverted on failure ----------

describe("a Customize session", () => {
  const hidden = (id: string) => !!findNode(currentLayout(), `${INV}/section:${id}`)?.hidden;
  const overlaySaves = () => vi.mocked(api.appendOverlayOps).mock.calls.map((c) => [c[0], c[1], c[2]]);
  beforeEach(() => {
    vi.useFakeTimers();
    startCustomize({ kind: "me" });
  });
  afterEach(() => vi.useRealTimers());

  it("shows each gesture at once and saves gestures within 800 ms as one batch; later ones separately", async () => {
    perform([hide("filters")], "Hid Filters");
    expect(hidden("filters")).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    perform([hide("stock")], "Hid Stock");
    expect(sessionView().waiting).toBe(2);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 1);
    expect(saved()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.mocked(api.appendMyLayoutOps).mock.calls).toEqual([[[hide("filters"), hide("stock")], "Customize: Hid Filters; Hid Stock"]]);
    expect(sessionView()).toMatchObject({ saving: false, waiting: 0, error: null, undo: "Hid Stock" });
    perform([show("stock")], "Showed Stock");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(saved()).toEqual([[hide("filters"), hide("stock")], [show("stock")]]);
    expect([hidden("filters"), hidden("stock")]).toEqual([true, false]);
  });

  it("a failed save puts its gestures back and keeps the server's message and hint", async () => {
    server.fail = new ConnectError({ status: 403, code: "forbidden", message: "You can't edit that layout", hint: "Ask an admin for the layout role." });
    perform([hide("filters")], "Hid Filters");
    perform([hide("stock")], "Hid Stock");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect([hidden("filters"), hidden("stock")]).toEqual([false, false]);
    expect(sessionView()).toMatchObject({ error: { message: "You can't edit that layout", hint: "Ask an admin for the layout role." }, undo: null });
  });

  it("a new target first saves what waits to the old one; later gestures go to the new one", async () => {
    perform([hide("filters")], "Hid Filters");
    startCustomize({ kind: "org" });
    await vi.advanceTimersByTimeAsync(0);
    expect(saved()).toEqual([[hide("filters")]]);
    perform([hide("stock")], "Hid Stock");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    startCustomize({ kind: "overlay", slug: "field-techs" });
    perform([show("stock")], "Showed Stock");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(overlaySaves()).toEqual([
      ["org", [hide("stock")], "Customize: Hid Stock"],
      ["field-techs", [show("stock")], "Customize: Showed Stock"],
    ]);
  });

  it("Undo before the save sends nothing; after it, the inverse ops", async () => {
    perform([hide("stock")], "Hid Stock");
    undo();
    expect(hidden("stock")).toBe(false);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2);
    expect(saved()).toEqual([]);
    perform([hide("filters")], "Hid Filters");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    undo();
    expect(hidden("filters")).toBe(false);
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(vi.mocked(api.appendMyLayoutOps).mock.calls.at(-1)).toEqual([[show("filters")], "Customize: Undid: Hid Filters"]);
    expect(sessionView().undo).toBeNull();
  });

  it("Done saves at once and leaves; a failed save keeps Customize on; leaving another way still saves", async () => {
    perform([hide("filters")], "Hid Filters");
    expect(await finish()).toBe(true);
    expect(customizeState().active).toBe(false);
    startCustomize({ kind: "me" });
    server.fail = new Error("offline");
    perform([hide("stock")], "Hid Stock");
    expect(await finish()).toBe(false);
    expect(customizeState().active).toBe(true);
    server.fail = null;
    perform([hide("stock")], "Hid Stock");
    stopCustomize();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved()).toEqual([[hide("filters")], [hide("stock")], [hide("stock")]]);
    expect(hidden("stock")).toBe(true);
  });

  it("layout_customize starts on a target and finishes, refusing bad calls and an unsaved finish", async () => {
    const run = (args: Record<string, unknown>) => layoutTools.find((t) => t.name === "layout_customize")!.run(args, {} as never);
    stopCustomize();
    await expect(run({ on: true, target: "org" })).resolves.toEqual({ on: true, target: "org" });
    expect(customizeState()).toEqual({ active: true, target: { kind: "org" } });
    await expect(run({ on: false })).resolves.toEqual({ on: false, target: "org" });
    await expect(run({ on: true })).resolves.toEqual({ on: true, target: "me" });
    await expect(run({})).rejects.toThrow(/on must be/);
    await expect(run({ on: true, target: "Bad Slug" })).rejects.toThrow(/target must be/);
    server.fail = new ConnectError({ message: "Not allowed", hint: "Ask an admin." });
    perform([hide("filters")], "Hid Filters");
    await expect(run({ on: false })).rejects.toThrow("Customize stayed on: the last changes weren't saved (Not allowed). Ask an admin.");
    expect(customizeState().active).toBe(true);
  });
});
