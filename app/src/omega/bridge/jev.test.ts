// jev.ts against a jsdom page: the indexed control list, freshness rejection, and input that
// React would see (native value setter + input/change events). jsdom has no layout, so
// getBoundingClientRect / elementFromPoint are stubbed from data attributes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, clearTrail, jevOps, nodeOf, observe, secretLooking, type JevAction, type Observation } from "./jev";
import type { PageOpContext } from "./index";
import type { Tab } from "../types";

const tab: Tab = { id: "t-orders", page: { kind: "procurement.orders" }, title: "Purchase orders", parent: null, createdAt: "", lastSeen: "" };

function page(html: string): PageOpContext {
  document.body.innerHTML = `<main class="stage"><section class="pane shown" data-tab-id="t-orders"><div class="pane-body" data-box="0,0,1200,800"><div class="page">${html}</div></div></section></main>`;
  const pane = document.querySelector<HTMLElement>(".pane")!;
  return { tab, pane, tools: {} as PageOpContext["tools"] };
}

/** Layout from data-box="x,y,w,h" (elements without one are 0-sized but still counted: no layout). */
function layout() {
  const boxes = new Map<Element, DOMRect>();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const b = this.getAttribute("data-box");
    if (b) {
      const [x, y, w, h] = b.split(",").map(Number);
      const r = { x, y, width: w, height: h, top: y, left: x, right: x + w, bottom: y + h, toJSON: () => ({}) } as DOMRect;
      boxes.set(this, r);
      return r;
    }
    return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) } as DOMRect;
  });
  document.elementFromPoint = (x: number, y: number) => {
    let hit: Element | null = null;
    for (const el of document.querySelectorAll("[data-box]")) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) hit = el; // later in the DOM paints on top
    }
    void boxes;
    return hit;
  };
}

const table = (o: Observation) => o.actions.filter((a) => a.node !== undefined).map((a) => `${a.id} ${a.kind} ${a.role} ${a.label}${a.value ? ` · ${a.value}` : ""}`);

beforeEach(() => {
  vi.useRealTimers();
});
afterEach(() => {
  clearTrail();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("jev_observe", () => {
  it("indexes the visible controls with roles, labels, values and select options", () => {
    const ctx = page(`
      <h1>Purchase orders</h1>
      <label for="q">Search</label><input id="q" type="search" value="lens" />
      <label for="v">Vendor</label><input id="v" value="Acme" />
      <label for="s">Status</label><select id="s"><option value="pr" selected>Request</option><option value="po">PO</option><option value="x" disabled>Gone</option></select>
      <input type="checkbox" aria-label="Urgent" checked />
      <button>New request</button>
      <button disabled>Nope</button>
      <input type="password" aria-label="Secret" />
      <a href="#x" aria-hidden="true">hidden</a>
      <div role="gridcell"><button>Inner</button></div>
    `);
    const o = observe(ctx)!;
    expect(o.url).toBe("omega://procurement.orders/t-orders");
    expect(o.title).toBe("Purchase orders");
    expect(table(o)).toEqual([
      "e1 fill searchbox Search · lens",
      "e2 click searchbox Open Search · lens",
      "e3 fill textbox Vendor · Acme",
      "e4 click textbox Open Vendor · Acme",
      "e5 select combobox Status → PO · po",
      "e6 click checkbox Urgent · on",
      "e7 click button New request",
      "e8 click button Inner",
    ]);
    expect(o.actions.find((a) => a.id === "e5")!.current_value).toBe("Request");
    expect(o.actions.find((a) => a.id === "e6")!.checked).toBe("true");
    expect(o.actions.map((a) => a.id)).toContain("wait");
    expect(o.text).toContain("Purchase orders");
    expect(o.text).toContain("Vendor");
    expect(Object.keys(o.guards).length).toBe(6);
    // A guard says what the control is and holds; a password field was never offered.
    expect(o.guards[String(o.actions[2].node)]).toContain("Acme");
    expect(JSON.stringify(o.actions)).not.toContain("Secret");
  });

  it("gives a node a stable id across reads and keeps the marker stable when nothing changed", () => {
    const ctx = page(`<button>Save</button>`);
    const a = observe(ctx)!;
    const b = observe(ctx)!;
    expect(a.actions[0].node).toBe(b.actions[0].node);
    expect(a.marker).toBe(b.marker);
    expect(nodeOf(a.actions[0].node!)?.textContent).toBe("Save");
    document.querySelector("button")!.textContent = "Saved";
    expect(observe(ctx)!.marker).not.toBe(a.marker);
  });

  it("offers scroll controls from the page's own scroller", () => {
    const ctx = page(`<button>One</button>`);
    const sc = document.querySelector<HTMLElement>(".page")!;
    Object.defineProperty(sc, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(sc, "clientHeight", { value: 500, configurable: true });
    sc.scrollTop = 0;
    const ids = observe(ctx)!.actions.map((a) => a.id);
    expect(ids).toContain("scroll_down");
    expect(ids).not.toContain("scroll_up");
  });
});

describe("jev_act", () => {
  it("refuses to act on a stale decision (the page changed under it)", async () => {
    const ctx = page(`<button data-box="10,10,80,30">Save</button><p>before</p>`);
    layout();
    const o = observe(ctx)!;
    const save = o.actions.find((a) => a.label === "Save")!;
    document.querySelector("p")!.textContent = "after";
    const r = await act({ action: save, marker: o.marker, page_key: o.page_key, guard: o.guards[String(save.node)] }, ctx);
    expect(r).toHaveProperty("stale");
    // A click/select checks the form state and the target's own guard, so a change elsewhere in
    // the page text does not block it — but a change to the target does.
    const o2 = observe(ctx)!;
    const save2 = o2.actions.find((a) => a.label === "Save")!;
    document.querySelector("button")!.setAttribute("aria-expanded", "true");
    const r2 = await act({ action: save2, marker: o2.marker, page_key: o2.page_key, guard: o2.guards[String(save2.node)] }, ctx);
    expect(r2).toHaveProperty("stale");
    // A wait checks the whole marker.
    const o3 = observe(ctx)!;
    document.querySelector("p")!.textContent = "changed again";
    const r3 = await act({ action: { id: "wait", kind: "wait", label: "Wait" }, marker: o3.marker }, ctx);
    expect(r3).toHaveProperty("stale");
  });

  it("refuses a covered target and reports a missing dropdown option", async () => {
    const ctx = page(`<button data-box="10,10,80,30">Save</button><div data-box="0,0,200,200">Modal</div><select data-box="10,60,80,30" aria-label="Status"><option value="a" selected>A</option><option value="b">B</option></select>`);
    layout();
    const o = observe(ctx)!;
    const save = o.actions.find((a) => a.label === "Save")!;
    const r = await act({ action: save, marker: o.marker, page_key: o.page_key, guard: o.guards[String(save.node)] }, ctx);
    expect(r).toEqual({ stale: "Target changed or is covered. Observe again." });
    const sel = o.actions.find((a) => a.kind === "select")!;
    const gone = { ...sel, value: "zzz" } as JevAction;
    const r2 = await act({ action: gone, marker: o.marker, page_key: o.page_key, guard: o.guards[String(sel.node)] }, ctx);
    expect(r2).toEqual({ error: "Dropdown execution was not confirmed; observe before retrying." });
  });

  it("clicks with real events and types with the native setter so React sees the value", async () => {
    const ctx = page(`<label for="v">Vendor</label><input id="v" value="" data-box="10,10,200,30" /><button data-box="10,60,80,30">New request</button>`);
    layout();
    const input = document.querySelector<HTMLInputElement>("#v")!;
    const button = document.querySelector<HTMLButtonElement>("button")!;
    // React listens for `input` and reads the value through the element; a value set through
    // the instance property (not the prototype setter) would be swallowed by its tracker.
    const seenValues: string[] = [];
    const events: string[] = [];
    input.addEventListener("input", (e) => seenValues.push((e.target as HTMLInputElement).value));
    input.addEventListener("change", () => events.push("change"));
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) button.addEventListener(t, () => events.push(t));
    const setter = vi.spyOn(HTMLInputElement.prototype, "value", "set");

    const o = observe(ctx)!;
    const fill = o.actions.find((a) => a.kind === "fill" && a.label === "Vendor")!;
    const r = await act({ action: fill, text: "Acme Optics", marker: o.marker, page_key: o.page_key, guard: o.guards[String(fill.node)] }, ctx);
    expect(r).toEqual({ ok: true });
    expect(input.value).toBe("Acme Optics");
    expect(seenValues).toEqual(["Acme Optics"]);
    expect(events).toContain("change");
    expect(setter).toHaveBeenCalledWith("Acme Optics");

    const o2 = observe(ctx)!;
    expect(o2.actions.find((a) => a.kind === "fill")!.value).toBe("Acme Optics");
    const click = o2.actions.find((a) => a.label === "New request")!;
    const r2 = await act({ action: click, marker: o2.marker, page_key: o2.page_key, guard: o2.guards[String(click.node)] }, ctx);
    expect(r2).toEqual({ ok: true });
    expect(events.filter((e) => e !== "change")).toEqual(["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
    // The trail drew on the page: the outline, the dot and the typed bubble live in one SVG layer
    // (the bubble types itself out over a few hundred ms).
    await new Promise((r) => setTimeout(r, 700));
    expect(document.getElementById("__jev-trail")).toBeTruthy();
    expect(document.getElementById("__jev-trail")!.textContent).toContain("Acme Optics");
    jevOps.jev_trail({ name: "clear" }, ctx);
    expect(document.getElementById("__jev-trail")).toBeNull();
  });

  it("masks the typed bubble for a secret-looking field", async () => {
    const ctx = page(`<label for="k">API key</label><input id="k" data-box="10,10,200,30" />`);
    layout();
    expect(secretLooking(document.querySelector("#k")!)).toBe(true);
    const o = observe(ctx)!;
    const fill = o.actions.find((a) => a.kind === "fill")!;
    await act({ action: fill, text: "sk-very-secret", marker: o.marker, page_key: o.page_key, guard: o.guards[String(fill.node)] }, ctx);
    await new Promise((r) => setTimeout(r, 700));
    const layer = document.getElementById("__jev-trail")!.textContent ?? "";
    expect(layer).not.toContain("sk-very-secret");
    expect(layer).toContain("••••");
  });

  it("jev_check answers freshness and a select goes through the setter", async () => {
    const ctx = page(`<select data-box="10,10,100,30" aria-label="Status"><option value="pr" selected>Request</option><option value="po">PO</option></select>`);
    layout();
    const o = observe(ctx)!;
    expect(jevOps.jev_check({ marker: o.marker }, ctx)).toEqual({ fresh: true });
    const sel = o.actions.find((a) => a.kind === "select" && a.value === "po")!;
    const changes: string[] = [];
    document.querySelector("select")!.addEventListener("change", (e) => changes.push((e.target as HTMLSelectElement).value));
    const r = await act({ action: sel, marker: o.marker, page_key: o.page_key, guard: o.guards[String(sel.node)] }, ctx);
    expect(r).toEqual({ ok: true });
    expect(changes).toEqual(["po"]);
    expect(jevOps.jev_check({ marker: o.marker }, ctx)).toEqual({ fresh: false });
  });
});
