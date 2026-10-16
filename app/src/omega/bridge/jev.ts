// Jev's page side (copper-pagejs `js/jev/fast.js` and `js/trail/layer.js`, adapted to our DOM):
// the ultrafast observe/act script the Rust loop in crates/omega-agent/src/jev.rs drives through
// the page bridge.
//
//   jev_observe  — every visible control inside the tab's pane as an indexed action list
//                  (`[3] combobox Vendor · Acme` once Rust tables it), the visible text, a
//                  semantic marker (what the page means) and a page key + per-node guard (what
//                  the form state is). Nodes get stable ids in a WeakMap; Jev only ever picks one.
//   jev_check    — is the marker still the one the decision was made on?
//   jev_act      — freshness (the marker, or for a click the page key plus the target's own
//                  guard) and occlusion are checked again here, atomically with the input; the
//                  input goes in as real DOM events (pointer/mouse/click, native value setters +
//                  input/change) so React sees it; then the page's own settle.
//   jev_trail    — the on-page trail: the element about to be acted on outlined and named, a
//                  pointer that glides, a numbered dot, the typed value beside the field (masked
//                  for secret-looking fields), a chevron for a scroll, a pulse over what was read.
//
// Model output never becomes a selector or JavaScript: Rust hands back an action this code
// observed, by its node id.

import type { PageOpContext, registerPageOp } from "./index";

type Args = Record<string, unknown>;

export interface JevRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface JevAction {
  id: string;
  kind: "click" | "fill" | "select" | "scroll" | "wait";
  label: string;
  node?: number;
  role?: string;
  rect?: JevRect;
  value?: string;
  current_value?: string;
  checked?: string;
  selected?: string;
  expanded?: string;
  delta?: number;
}

export interface Observation {
  url: string;
  title: string;
  w: number;
  h: number;
  text: string;
  scroll: { y: number; height: number };
  actions: JevAction[];
  marker: string;
  page_key: string;
  guards: Record<string, string | null>;
  omitted_actions: number;
}

const ROLES = [
  "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemradio", "option",
  "gridcell", "combobox", "textbox", "searchbox", "spinbutton",
];
const SELECTOR = 'a[href],button,input,textarea,select,summary,[contenteditable="true"],' + ROLES.map((r) => `[role="${r}"]`).join(",");
const CAP = 250;
const TEXT_CAP = 6000;

// ---------- identity ----------

const ids = new WeakMap<Element, number>();
const nodes = new Map<number, Element>();
let next = 1;

function identity(e: Element): number {
  let id = ids.get(e);
  if (!id) {
    id = next++;
    ids.set(e, id);
  }
  nodes.set(id, e);
  return id;
}

/** The element behind an observed node id (tests and the Rust loop never see elements). */
export const nodeOf = (id: number): Element | undefined => nodes.get(id);

// ---------- the page ----------

const asInput = (e: Element) => e as HTMLInputElement;
const safe = (e: Element) => !["password", "file", "hidden"].includes(asInput(e).type ?? "");

function visible(e: Element): boolean {
  if (e.closest('[aria-hidden="true"],[inert]')) return false;
  const el = e as HTMLElement & { checkVisibility?: (o?: object) => boolean };
  if (typeof el.checkVisibility === "function") return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const cs = e.ownerDocument.defaultView?.getComputedStyle(e);
  return !cs || (cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0");
}

function name(e: Element | null, seen = new Set<Element>()): string {
  if (!e || seen.has(e)) return "";
  seen.add(e);
  const doc = e.ownerDocument;
  const referenced = (e.getAttribute("aria-labelledby") || "")
    .split(/\s+/)
    .map((id) => name(doc.getElementById(id), seen))
    .filter(Boolean)
    .join(" ");
  if (referenced) return referenced;
  const aria = e.getAttribute("aria-label");
  if (aria) return aria;
  const labels = (e as HTMLInputElement).labels;
  const fromLabels = labels ? [...labels].map((l) => name(l, seen)).filter(Boolean).join(" ") : "";
  if (fromLabels) return fromLabels;
  const type = asInput(e).type;
  if (["button", "submit", "reset"].includes(type) && asInput(e).value) return asInput(e).value;
  const alt = e.getAttribute("alt");
  if (alt) return alt;
  if (e.tagName !== "INPUT") {
    const own = [...e.childNodes]
      .map((n) => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 && (n as Element).getAttribute("aria-hidden") !== "true" ? name(n as Element, seen) : ""))
      .join(" ")
      .trim();
    if (own) return own;
  }
  return e.getAttribute("title") || e.getAttribute("placeholder") || "";
}

function role(e: Element): string | null {
  const explicit = e.getAttribute("role");
  if (explicit && ROLES.includes(explicit)) return explicit;
  const tag = e.tagName;
  if (tag === "BUTTON" || tag === "SUMMARY") return "button";
  if (tag === "A") return "link";
  if (tag === "SELECT") return "combobox";
  if (tag === "TEXTAREA" || (e as HTMLElement).isContentEditable) return "textbox";
  if (tag === "INPUT") {
    const type = asInput(e).type;
    if (type === "checkbox" || type === "radio") return type;
    if (["button", "submit", "reset", "image"].includes(type)) return "button";
    if (type === "search") return "searchbox";
    if (type === "number") return "spinbutton";
    if (["text", "email", "url", "tel", "date", "datetime-local", "month", "time"].includes(type)) return "textbox";
  }
  return null;
}

/** The pane's body: the page, never the shell. */
function rootOf(ctx: PageOpContext): HTMLElement {
  const pane = ctx.pane;
  if (!pane) throw new Error("no page is shown for this tab");
  return pane.querySelector<HTMLElement>(":scope > .pane-body") ?? pane;
}

/** The element the page scrolls in (the first `.page` or the root itself). */
function scrollerOf(root: HTMLElement): HTMLElement {
  const page = root.querySelector<HTMLElement>(".page");
  return page && page.scrollHeight > page.clientHeight ? page : root;
}

const win = (root: Element) => root.ownerDocument.defaultView ?? window;

function formState(root: Element): unknown[] {
  return [...root.querySelectorAll("input,textarea,select")].filter(safe).map((e) => {
    const i = asInput(e);
    return [identity(e), i.value, i.checked, (e as HTMLSelectElement).selectedIndex, i.disabled, i.readOnly];
  });
}

function pageKey(root: HTMLElement): string {
  const r = root.getBoundingClientRect();
  const sc = scrollerOf(root);
  return JSON.stringify([root.ownerDocument.location?.href ?? "", sc.scrollTop, r.width, r.height, formState(root)]);
}

function guard(root: HTMLElement, e: Element | undefined): string | null {
  if (!e?.isConnected || !root.contains(e) || !visible(e)) return null;
  const scope = e.closest("form,dialog,[role=dialog],article,li,tr,[role=row],section") || e.parentElement;
  const i = asInput(e);
  return JSON.stringify([
    identity(e), role(e), name(e), i.value ?? null, i.checked ?? null, (e as HTMLSelectElement).selectedIndex ?? null,
    i.readOnly ?? null, e.matches(":disabled"), e.getAttribute("aria-disabled"), e.getAttribute("aria-expanded"),
    e.getAttribute("aria-checked"), e.getAttribute("aria-selected"), e.getAttribute("href"),
    ((scope as HTMLElement | null)?.innerText ?? scope?.textContent ?? "").slice(0, 6000),
  ]);
}

/** The visible text inside the root (rects within the root's box), up to TEXT_CAP characters. */
function visibleText(root: HTMLElement): string {
  const doc = root.ownerDocument;
  const box = root.getBoundingClientRect();
  const words: string[] = [];
  let length = 0;
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const range = doc.createRange();
  let node: Node | null;
  while ((node = walker.nextNode()) && length < TEXT_CAP) {
    const value = (node.textContent ?? "").trim();
    const parent = node.parentElement;
    if (!value || !parent || parent.closest("script,style,noscript,template,svg") || !visible(parent)) continue;
    range.selectNodeContents(node);
    // jsdom has no Range geometry: then the parent's box (or nothing) decides.
    const r = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : parent.getBoundingClientRect();
    const inView = box.width === 0 || r.width === 0 || (r.width > 0 && r.height > 0 && r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right);
    if (inView) {
      words.push(value);
      length += value.length;
    }
  }
  return words.join("\n").slice(0, TEXT_CAP);
}

/** Read the page as Jev sees it. `null` before the pane has a body. */
export function observe(ctx: PageOpContext): Observation | null {
  const root = rootOf(ctx);
  if (!root.isConnected) return null;
  for (const [id, e] of nodes) if (!e.isConnected) nodes.delete(id);
  const box = root.getBoundingClientRect();
  const unbounded = box.width === 0 && box.height === 0; // jsdom: no layout
  const actions: JevAction[] = [];
  for (const e of root.querySelectorAll(SELECTOR)) {
    if (!safe(e) || !visible(e) || e.matches(":disabled") || e.closest('[aria-disabled="true"]')) continue;
    const r = e.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const rname = role(e);
    if (!rname) continue;
    if (!unbounded && (r.width <= 0 || r.height <= 0 || x < box.left || y < box.top || x >= box.right || y >= box.bottom)) continue;
    if (rname === "gridcell" && e.querySelector('button,[role="button"]')) continue;
    const base: JevAction = { id: "", kind: "click", node: identity(e), role: rname, label: name(e) || rname, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
    for (const key of ["checked", "selected", "expanded"] as const) {
      const v = e.getAttribute(`aria-${key}`);
      if (v !== null) base[key] = v;
    }
    const type = asInput(e).type;
    if (type === "checkbox" || type === "radio") base.checked = String(asInput(e).checked);
    if (e.tagName === "SELECT") {
      const sel = e as HTMLSelectElement;
      const current = [...sel.selectedOptions].map((o) => o.label).join(", ");
      for (const o of sel.options) {
        if (o.selected || o.disabled || o.closest("optgroup[disabled]")) continue;
        actions.push({ ...base, kind: "select", value: o.value, current_value: current, label: `${base.label} → ${o.label}` });
      }
    } else {
      const editable =
        !asInput(e).readOnly &&
        e.getAttribute("aria-readonly") !== "true" &&
        (["textbox", "searchbox", "spinbutton"].includes(rname) || (rname === "combobox" && ["INPUT", "TEXTAREA"].includes(e.tagName)));
      const value = "value" in e ? String((e as HTMLInputElement).value) : (e as HTMLElement).isContentEditable || rname === "combobox" ? ((e as HTMLElement).innerText ?? e.textContent ?? "").trim() : "";
      actions.push({ ...base, kind: editable ? "fill" : "click", value });
      if (editable) actions.push({ ...base, kind: "click", value, label: `Open ${base.label}` });
    }
  }
  const text = visibleText(root);
  const sc = scrollerOf(root);
  const page_key = pageKey(root);
  const guards: Record<string, string | null> = {};
  for (const a of actions) if (a.node !== undefined && !(a.node in guards)) guards[a.node] = guard(root, nodes.get(a.node));
  // Compare meaning and identity; geometry is resolved and hit-tested again just before input.
  const semantics = actions.map(({ rect: _r, ...a }) => a);
  const tab = ctx.tab;
  const marker = JSON.stringify([tab?.id ?? "", sc.scrollTop, box.width, box.height, tab?.title ?? "", text, semantics, formState(root)]);
  const omitted_actions = Math.max(0, actions.length - CAP);
  actions.splice(CAP);
  actions.forEach((a, i) => (a.id = `e${i + 1}`));
  if (sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2) actions.push({ id: "scroll_down", kind: "scroll", label: "Scroll down", delta: 560 });
  if (sc.scrollTop > 0) actions.push({ id: "scroll_up", kind: "scroll", label: "Scroll up", delta: -560 });
  actions.push({ id: "wait", kind: "wait", label: "Wait for the page to update" });
  return {
    url: `omega://${tab?.page.kind ?? "page"}/${tab?.id ?? ""}`,
    title: tab?.title ?? root.ownerDocument.title,
    w: box.width,
    h: box.height,
    text,
    scroll: { y: sc.scrollTop, height: sc.scrollHeight },
    actions,
    marker,
    page_key,
    guards,
    omitted_actions,
  };
}

export const marker = (ctx: PageOpContext): string | null => observe(ctx)?.marker ?? null;

// ---------- input ----------

const SECRET = /pass(word|code|phrase)?|secret|token|api[-_ ]?key|ssn|social security|card number|cvv|cvc|pin\b/i;

/** Whether the field sounds like a secret (the typed bubble is masked). */
export function secretLooking(e: Element): boolean {
  const i = asInput(e);
  const words = [i.type, i.name, i.id, i.autocomplete, e.getAttribute("aria-label"), e.getAttribute("placeholder"), name(e)].filter(Boolean).join(" ");
  return i.type === "password" || SECRET.test(words);
}

function fire(e: Element, type: string, init: Record<string, unknown> = {}): boolean {
  const w = win(e) as Window & typeof globalThis;
  let ev: Event;
  if (type.startsWith("pointer") && typeof w.PointerEvent === "function") ev = new w.PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: "mouse", isPrimary: true, ...init });
  else if (type.startsWith("mouse") || type === "click" || type === "dblclick") ev = new w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init });
  else if (type.startsWith("key")) ev = new w.KeyboardEvent(type, { bubbles: true, cancelable: true, composed: true, ...init });
  else if (typeof w.InputEvent === "function" && type === "input") ev = new w.InputEvent(type, { bubbles: true, cancelable: false, composed: true, ...init });
  else ev = new w.Event(type, { bubbles: true, cancelable: true, composed: true });
  return e.dispatchEvent(ev);
}

/** A real click at a point: pointer, mouse and click events, focus first. */
export function domClick(e: Element, x: number, y: number) {
  const at = { clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 1 };
  (e as HTMLElement).focus?.({ preventScroll: true });
  fire(e, "pointerover", at);
  fire(e, "pointerenter", { ...at, bubbles: false });
  fire(e, "mouseover", at);
  fire(e, "pointermove", at);
  fire(e, "mousemove", at);
  fire(e, "pointerdown", at);
  const down = fire(e, "mousedown", at);
  fire(e, "pointerup", { ...at, buttons: 0 });
  fire(e, "mouseup", { ...at, buttons: 0 });
  if (down !== false || true) {
    // The element's own activation behaviour (a checkbox toggles, a submit submits, a React
    // onClick runs): `click()` on the element, so what the page does is what a person's click does.
    if (typeof (e as HTMLElement).click === "function") (e as HTMLElement).click();
    else fire(e, "click", { ...at, buttons: 0, detail: 1 });
  }
}

/** Set a value the way frameworks notice: the prototype's own setter, then input + change. */
export function setValue(e: Element, text: string) {
  const el = e as HTMLInputElement | HTMLTextAreaElement | HTMLElement;
  (el as HTMLElement).focus?.({ preventScroll: true });
  if ((el as HTMLElement).isContentEditable) {
    (el as HTMLElement).textContent = text;
  } else {
    const proto = Object.getPrototypeOf(el);
    const d = Object.getOwnPropertyDescriptor(proto, "value");
    if (d?.set) d.set.call(el, text);
    else (el as HTMLInputElement).value = text;
  }
  fire(e, "input", { inputType: "insertText", data: text });
  fire(e, "change");
}

export function selectAll(e: Element): boolean {
  const el = e as HTMLInputElement;
  el.focus?.({ preventScroll: true });
  if (typeof el.select === "function") {
    try {
      el.select();
      return true;
    } catch {
      return false;
    }
  }
  if ((e as HTMLElement).isContentEditable) {
    const doc = e.ownerDocument;
    const r = doc.createRange();
    r.selectNodeContents(e);
    const s = doc.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    return true;
  }
  return false;
}

/** Where to put the input, now — or null when the target moved, hid, got covered or (for a
 * dropdown) lost the option. A select is done here in full, since a real click can't open a
 * native popup for us. */
export function resolve(root: HTMLElement, action: JevAction): { x: number; y: number } | null {
  const e = action.node !== undefined ? nodes.get(action.node) : undefined;
  if (!e?.isConnected || !root.contains(e) || e.matches(":disabled") || e.closest('[aria-disabled="true"],[inert]') || !visible(e)) return null;
  if (action.kind === "fill" && (asInput(e).readOnly || e.getAttribute("aria-readonly") === "true")) return null;
  const r = e.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const unbounded = box.width === 0 && box.height === 0;
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  if (!unbounded) {
    if (!r.width || !r.height || x < box.left || y < box.top || x >= box.right || y >= box.bottom) return null;
    const doc = e.ownerDocument;
    if (typeof doc.elementFromPoint === "function") {
      const hit = doc.elementFromPoint(x, y);
      // The trail's own layer never counts as covering.
      if (hit && !hit.closest(`#${TRAIL_ID}`) && !e.contains(hit)) return null;
    }
  }
  if (action.kind === "select") {
    const sel = e as HTMLSelectElement;
    if (e.tagName !== "SELECT" || ![...sel.options].some((o) => o.value === action.value && !o.disabled && !o.closest("optgroup[disabled]"))) return null;
    const proto = Object.getPrototypeOf(sel);
    const d = Object.getOwnPropertyDescriptor(proto, "value");
    if (d?.set) d.set.call(sel, action.value);
    else sel.value = action.value ?? "";
    fire(sel, "input");
    fire(sel, "change");
  }
  return { x, y };
}

/** After an input: two frames or 50 ms; for an autocomplete field, the first visible option
 * or 200 ms. Read-only. */
export function settle(root: HTMLElement, action: JevAction): Promise<boolean> {
  return new Promise((done) => {
    const field = action.node !== undefined ? nodes.get(action.node) : undefined;
    const autocomplete = action.kind === "fill" && field?.getAttribute("role") === "combobox";
    const w = win(root);
    let frames = 0;
    let stopped = false;
    const finish = () => {
      stopped = true;
      done(true);
    };
    setTimeout(finish, autocomplete ? 200 : 50);
    const raf = typeof w.requestAnimationFrame === "function" ? w.requestAnimationFrame.bind(w) : (f: () => void) => setTimeout(f, 16);
    const ready = () => {
      if (stopped) return;
      const ids = (field?.getAttribute("aria-controls") || field?.getAttribute("aria-owns") || "").split(/\s+/).filter(Boolean);
      const roots: ParentNode[] = ids.length ? (ids.map((id) => root.ownerDocument.getElementById(id)).filter(Boolean) as Element[]) : [root.ownerDocument];
      const options = roots.flatMap((r) => [...r.querySelectorAll('[role="option"]')]);
      if (++frames >= 2 && (!autocomplete || options.some((o) => visible(o) && o.getBoundingClientRect().height > 0))) finish();
      else raf(ready);
    };
    raf(ready);
  });
}

// ---------- the trail (cosmetic) ----------

const TRAIL_ID = "__jev-trail";
const NS = "http://www.w3.org/2000/svg";
const ACCENT = "#FF6363"; // Raycast red, the app accent
const ON_ACCENT = "#151515"; // text on it: 6.3:1 (white would be 2.9:1)
const HALO = "rgba(255,255,255,0.62)";
const KEEP = 10;
const FADE = [1, 0.75, 0.5, 0.35];

interface TrailState {
  svg: SVGSVGElement | null;
  scan: SVGGElement | null;
  page: SVGGElement | null;
  view: SVGGElement | null;
  cursor: SVGGElement | null;
  clicks: { x: number; y: number; node: SVGGElement }[];
  box: SVGGElement | null;
  tag: SVGGElement | null;
  tagTimer: ReturnType<typeof setTimeout> | 0;
  count: number;
  at: { x: number; y: number } | null;
}

const blank = (): TrailState => ({ svg: null, scan: null, page: null, view: null, cursor: null, clicks: [], box: null, tag: null, tagTimer: 0, count: 0, at: null });
let trail = blank();
let timers: ReturnType<typeof setTimeout>[] = [];

function el<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K, props: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(NS, tag);
  for (const k of Object.keys(props)) node.setAttribute(k, String(props[k]));
  return node;
}
const drop = (node: Element | null | undefined) => node?.parentNode?.removeChild(node);
const later = (fn: () => void, ms: number) => {
  const id = setTimeout(fn, ms);
  timers.push(id);
  return id;
};
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/** A small rAF tween with a timer behind it, so a hidden tab still lands on the last frame. */
function tween(ms: number, step: (t: number) => void, done?: () => void) {
  ms = Math.max(1, ms);
  let start: number | null = null;
  let over = false;
  const settleNow = () => {
    if (over) return;
    over = true;
    clearTimeout(guardTimer);
    step(1);
    done?.();
  };
  const frame = (now: number) => {
    if (over) return;
    if (start === null) start = now;
    const t = Math.min(1, (now - start) / ms);
    if (t >= 1) return settleNow();
    step(t);
    requestAnimationFrame(frame);
  };
  const guardTimer = later(settleNow, ms + 160);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(frame);
}

const ARROW = "M0,0 L0,17.4 L4.4,13.3 L7.0,18.8 L9.7,17.5 L7.1,12.2 L12.6,12.0 Z";

function ensure(doc: Document): SVGSVGElement | null {
  const found = doc.getElementById(TRAIL_ID) as Element | null;
  if (found && found.isConnected && found === (trail.svg as Element | null)) return trail.svg;
  drop(found);
  const count = trail.count;
  trail = blank();
  trail.count = count;
  const root = doc.documentElement || doc.body;
  if (!root) return null;
  const svg = doc.createElementNS(NS, "svg");
  svg.setAttribute("id", TRAIL_ID);
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;background:none;";
  const defs = el(doc, "defs", {});
  const shade = el(doc, "filter", { id: "__jev-trail-shade", x: "-60%", y: "-60%", width: "260%", height: "260%" });
  shade.appendChild(el(doc, "feDropShadow", { dx: 0, dy: 1, stdDeviation: 1.3, "flood-color": "#000000", "flood-opacity": 0.35 }));
  defs.appendChild(shade);
  svg.appendChild(defs);
  const scan = el(doc, "g", {});
  const page = el(doc, "g", {});
  const view = el(doc, "g", {});
  const cursor = el(doc, "g", { opacity: 0, filter: "url(#__jev-trail-shade)" });
  const arrow = el(doc, "path", { d: ARROW, fill: ACCENT, stroke: "#ffffff", "stroke-width": 2.5, "stroke-linejoin": "round" });
  arrow.style.paintOrder = "stroke fill";
  cursor.appendChild(arrow);
  svg.append(scan, page, view, cursor);
  root.appendChild(svg);
  Object.assign(trail, { svg, scan, page, view, cursor });
  return svg;
}

const place = (x: number, y: number, scale: number) => trail.cursor?.setAttribute("transform", `translate(${x},${y}) scale(${scale})`);

function glide(doc: Document, x: number, y: number): Promise<boolean> {
  if (!ensure(doc)) return Promise.resolve(true);
  const first = !trail.at;
  const from = trail.at ?? { x: (doc.defaultView?.innerWidth ?? 800) / 2, y: (doc.defaultView?.innerHeight ?? 600) / 2 };
  const far = Math.hypot(x - from.x, y - from.y);
  const ms = Math.min(320, 120 + far * 0.35);
  const cursor = trail.cursor!;
  place(from.x, from.y, 1);
  cursor.setAttribute("opacity", first ? "0" : "1");
  return new Promise((resolveGlide) => {
    tween(
      ms,
      (t) => {
        const e = ease(t);
        place(from.x + (x - from.x) * e, from.y + (y - from.y) * e, 1);
        if (first) cursor.setAttribute("opacity", String(e));
      },
      () => {
        trail.at = { x, y };
        place(x, y, 1);
        cursor.setAttribute("opacity", "1");
        resolveGlide(true);
      },
    );
  });
}

function tagFor(operation: string, label: string): string {
  const op = String(operation || "").toUpperCase();
  const word = op === "TYPE_TEXT" ? "TYPE" : op;
  let n = String(label || "").replace(/\s+/g, " ").trim();
  if (n.length > 28) n = n.slice(0, 27) + "…";
  return word && n ? `${word} · ${n}` : word || n;
}

/** The element Jev is about to act on: an outline that settles onto the box, the move named above it. */
function target(doc: Document, r: JevRect, label: string, operation: string) {
  if (!ensure(doc)) return;
  const w = Math.max(2, r.w);
  const h = Math.max(2, r.h);
  const { x, y } = r;
  drop(trail.box);
  drop(trail.tag);
  if (trail.tagTimer) clearTimeout(trail.tagTimer);
  trail.tagTimer = 0;
  const box = el(doc, "rect", { x, y, width: w, height: h, rx: 6, ry: 6, fill: ACCENT, "fill-opacity": 0.08, stroke: ACCENT, "stroke-opacity": 0.7, "stroke-width": 1.5 });
  const halo = el(doc, "rect", { x, y, width: w, height: h, rx: 6, ry: 6, fill: "none", stroke: HALO, "stroke-width": 3, "stroke-opacity": 0.35 });
  const group = el(doc, "g", {});
  group.append(halo, box);
  trail.page!.appendChild(group);
  trail.box = group;
  tween(180, (t) => {
    const out = 8 * (1 - ease(t));
    for (const node of [halo, box]) {
      node.setAttribute("x", String(x - out));
      node.setAttribute("y", String(y - out));
      node.setAttribute("width", String(w + out * 2));
      node.setAttribute("height", String(h + out * 2));
    }
    group.setAttribute("opacity", String(0.35 + 0.65 * t));
  });
  const text = tagFor(operation, label);
  if (!text) return;
  const tag = el(doc, "g", { opacity: 0 });
  const plate = el(doc, "rect", { rx: 4, ry: 4, fill: ACCENT, "fill-opacity": 0.95, stroke: HALO, "stroke-width": 1, "stroke-opacity": 0.3 });
  const label2 = el(doc, "text", { x: 0, y: 0, fill: ON_ACCENT, "font-size": "10.5px", "font-weight": "600", "font-family": "system-ui, -apple-system, sans-serif", "dominant-baseline": "hanging" });
  label2.textContent = text;
  tag.append(plate, label2);
  trail.page!.appendChild(tag);
  trail.tag = tag;
  let size = { width: text.length * 6, height: 12 };
  try {
    const m = label2.getBBox();
    if (m.width) size = m;
  } catch {
    /* no layout */
  }
  const tw = size.width + 12;
  const th = size.height + 6;
  const above = y > th + 6;
  const left = Math.max(2, x);
  const top = above ? y - th - 4 : y + h + 4;
  plate.setAttribute("x", String(left));
  plate.setAttribute("y", String(top));
  plate.setAttribute("width", String(tw));
  plate.setAttribute("height", String(th));
  label2.setAttribute("x", String(left + 6));
  label2.setAttribute("y", String(top + 3));
  tween(140, (t) => {
    tag.setAttribute("opacity", String(t));
    tag.setAttribute("transform", `translate(0,${(above ? 3 : -3) * (1 - t)})`);
  });
}

function retire(ms: number) {
  if (trail.tagTimer) clearTimeout(trail.tagTimer);
  const tag = trail.tag;
  if (!tag) return;
  trail.tagTimer = later(() => {
    trail.tagTimer = 0;
    if (trail.tag === tag) trail.tag = null;
    tween(260, (t) => tag.setAttribute("opacity", String(1 - t)), () => drop(tag));
  }, ms);
}

/** The press: the dot, its number, the segment back to the last one, two rings that open and go. */
function click(doc: Document, x: number, y: number) {
  if (!ensure(doc)) return;
  if (!trail.at) {
    trail.at = { x, y };
    trail.cursor!.setAttribute("opacity", "1");
  }
  const { x: px, y: py } = trail.at;
  tween(120, (t) => place(px, py, 0.85 + 0.15 * ease(t)), () => {
    place(px, py, 1);
    trail.cursor!.setAttribute("opacity", "0.7");
  });
  trail.count += 1;
  const group = el(doc, "g", {});
  const last = trail.clicks[trail.clicks.length - 1];
  if (last) {
    const far = Math.max(1, Math.hypot(x - last.x, y - last.y));
    const line = { x1: last.x, y1: last.y, x2: x, y2: y, "stroke-linecap": "round", "stroke-dasharray": far, "stroke-dashoffset": far };
    const halo = el(doc, "line", { ...line, stroke: HALO, "stroke-width": 4, "stroke-opacity": 0.6 });
    const ink = el(doc, "line", { ...line, stroke: ACCENT, "stroke-width": 2 });
    group.append(halo, ink);
    tween(220, (t) => {
      const left = far * (1 - ease(t));
      halo.setAttribute("stroke-dashoffset", String(left));
      ink.setAttribute("stroke-dashoffset", String(left));
    });
  }
  group.appendChild(el(doc, "circle", { cx: x, cy: y, r: 3, fill: ACCENT, stroke: HALO, "stroke-width": 1.5 }));
  const badge = el(doc, "g", {});
  badge.appendChild(el(doc, "circle", { cx: x + 10, cy: y - 10, r: 7, fill: ACCENT, stroke: HALO, "stroke-width": 1, "stroke-opacity": 0.5 }));
  const number = el(doc, "text", { x: x + 10, y: y - 10, fill: ON_ACCENT, "font-size": "9.5px", "font-weight": "700", "font-family": "system-ui, -apple-system, sans-serif", "text-anchor": "middle", "dominant-baseline": "central" });
  number.textContent = String(trail.count);
  badge.appendChild(number);
  group.appendChild(badge);
  trail.page!.appendChild(group);
  trail.clicks.push({ x, y, node: group });
  for (const [delay, radius] of [[0, 14], [90, 22]]) {
    later(() => {
      const ring = el(doc, "circle", { cx: x, cy: y, r: 3, fill: "none", stroke: ACCENT, "stroke-width": 1.25 });
      trail.page!.appendChild(ring);
      tween(550, (t) => {
        ring.setAttribute("r", String(3 + (radius - 3) * ease(t)));
        ring.setAttribute("opacity", String(0.85 * (1 - t)));
      }, () => drop(ring));
    }, delay);
  }
  while (trail.clicks.length > KEEP) drop(trail.clicks.shift()!.node);
  trail.clicks.forEach((c, i) => c.node.setAttribute("opacity", String(FADE[Math.min(trail.clicks.length - 1 - i, FADE.length - 1)])));
  retire(900);
}

/** The value, rising by the field and typed out, gone in 4 s. Masked for a secret-looking field. */
function typed(doc: Document, x: number, y: number, text: string, masked: boolean) {
  if (!ensure(doc)) return;
  let shown = masked ? "•".repeat(Math.min(8, Math.max(4, text.length))) : text;
  if (!shown) return;
  if (shown.length > 40) shown = shown.slice(0, 39) + "…";
  const group = el(doc, "g", { opacity: 0 });
  const plate = el(doc, "rect", { rx: 5, ry: 5, fill: ACCENT, "fill-opacity": 0.94, stroke: HALO, "stroke-width": 1, "stroke-opacity": 0.3 });
  const keys = el(doc, "g", { fill: ON_ACCENT, "fill-opacity": 0.9 });
  const label = el(doc, "text", { x: 0, y: 0, fill: ON_ACCENT, "font-size": "11px", "font-family": "system-ui, -apple-system, sans-serif", "dominant-baseline": "hanging" });
  label.textContent = shown;
  group.append(plate, keys, label);
  trail.page!.appendChild(group);
  let size = { width: shown.length * 6, height: 13 };
  try {
    const m = label.getBBox();
    if (m.width) size = m;
  } catch {
    /* no layout */
  }
  const pad = 7;
  const glyph = 13;
  const left = x + 10;
  const top = y + 12;
  const h = Math.max(size.height + 8, 18);
  plate.setAttribute("x", String(left));
  plate.setAttribute("y", String(top));
  const base = pad * 2 + glyph + 5;
  const full = size.width + base;
  plate.setAttribute("width", String(base));
  plate.setAttribute("height", String(h));
  const kx = left + pad;
  const ky = top + h / 2 - 4.5;
  for (const bar of [[0, 0, 11, 2.4], [0, 3.4, 11, 2.4], [2.6, 6.8, 5.8, 2.4]]) {
    keys.appendChild(el(doc, "rect", { x: kx + bar[0], y: ky + bar[1], width: bar[2], height: bar[3], rx: 1, ry: 1 }));
  }
  label.setAttribute("x", String(left + pad + glyph + 5));
  label.setAttribute("y", String(top + (h - size.height) / 2));
  const whole = shown;
  label.textContent = "";
  tween(120, (t) => {
    group.setAttribute("opacity", String(t));
    group.setAttribute("transform", `translate(0,${4 * (1 - t)})`);
  }, () => {
    group.setAttribute("transform", "translate(0,0)");
    tween(Math.min(300, whole.length * 14), (t) => {
      label.textContent = whole.slice(0, Math.max(1, Math.ceil(whole.length * t)));
      plate.setAttribute("width", String(base + (full - base) * t));
    }, () => plate.setAttribute("width", String(full)));
  });
  later(() => tween(260, (t) => group.setAttribute("opacity", String(1 - t)), () => drop(group)), 4000);
  retire(900);
}

/** Every control the read handed over, lit for a moment, top to bottom. */
function seen(doc: Document, rects: JevRect[]) {
  if (!ensure(doc)) return;
  const keys = new Set<string>();
  let out: JevRect[] = [];
  for (const r of rects) {
    if (!r || r.w < 2 || r.h < 2) continue;
    const key = `${r.x}:${r.y}:${r.w}:${r.h}`;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push(r);
  }
  if (!out.length) return;
  out.sort((p, q) => q.w * q.h - p.w * p.h);
  out = out.slice(0, 120);
  out.sort((p, q) => p.y - q.y);
  const group = el(doc, "g", {});
  trail.scan!.appendChild(group);
  const span = out.length > 1 ? 120 / (out.length - 1) : 0;
  out.forEach((r, i) => {
    const node = el(doc, "rect", { x: r.x, y: r.y, width: r.w, height: r.h, rx: 3, ry: 3, opacity: 0, fill: ACCENT, "fill-opacity": 0.04, stroke: ACCENT, "stroke-opacity": 0.35, "stroke-width": 1 });
    group.appendChild(node);
    later(() => tween(110, (t) => node.setAttribute("opacity", String(t))), span * i);
  });
  later(() => tween(700, (t) => group.setAttribute("opacity", String(1 - t)), () => drop(group)), 220);
}

/** Which way the page moved: a chevron drifting that way. */
function scrollMark(doc: Document, delta: number) {
  if (!ensure(doc)) return;
  const down = delta >= 0;
  const w = doc.defaultView?.innerWidth ?? 800;
  const h = doc.defaultView?.innerHeight ?? 600;
  const cx = w / 2;
  const cy = down ? h - 46 : 46;
  const arm = 13;
  const rise = down ? -9 : 9;
  const group = el(doc, "g", {});
  for (const [stroke, width, opacity] of [[HALO, 4, 0.5], [ACCENT, 1.5, 0.95]] as [string, number, number][]) {
    const pen = { stroke, "stroke-width": width, "stroke-opacity": opacity, "stroke-linecap": "round" };
    group.appendChild(el(doc, "line", { x1: cx - arm, y1: cy + rise, x2: cx, y2: cy, ...pen }));
    group.appendChild(el(doc, "line", { x1: cx + arm, y1: cy + rise, x2: cx, y2: cy, ...pen }));
    group.appendChild(el(doc, "line", { x1: cx, y1: cy + rise * 2.4, x2: cx, y2: cy + rise * 5.2, ...pen }));
  }
  trail.view!.appendChild(group);
  tween(650, (t) => {
    group.setAttribute("opacity", String(1 - t));
    group.setAttribute("transform", `translate(0,${(down ? 18 : -18) * ease(t)})`);
  }, () => drop(group));
}

function waitMark(doc: Document) {
  if (!ensure(doc)) return;
  if (!trail.at) {
    trail.at = { x: (doc.defaultView?.innerWidth ?? 800) / 2, y: (doc.defaultView?.innerHeight ?? 600) / 2 };
    place(trail.at.x, trail.at.y, 1);
  }
  const cursor = trail.cursor!;
  tween(1300, (t) => cursor.setAttribute("opacity", String(0.75 - 0.25 * Math.cos(t * 4 * Math.PI))), () => cursor.setAttribute("opacity", "0.7"));
}

/** The run is over: the layer comes off the page. */
export function clearTrail(doc: Document = document) {
  for (const id of timers) clearTimeout(id);
  timers = [];
  drop(doc.getElementById(TRAIL_ID));
  trail = blank();
}

// ---------- the ops ----------

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** One action, freshness and occlusion checked here, atomically with the input. */
export async function act(args: Args, ctx: PageOpContext): Promise<{ ok: true } | { stale: string } | { error: string }> {
  const root = rootOf(ctx);
  const doc = root.ownerDocument;
  const action = args.action as JevAction | undefined;
  if (!action || typeof action !== "object") return { error: "Invalid observed action" };
  const stale = (why = "Page changed since this decision. Observe again.") => ({ stale: why });
  const node = action.node !== undefined ? nodes.get(action.node) : undefined;
  if ((action.kind === "click" || action.kind === "select") && action.node !== undefined) {
    if (pageKey(root) !== str(args.page_key)) return stale();
    const g = guard(root, node);
    if (g === null || g !== (args.guard ?? null)) return stale();
  } else if (marker(ctx) !== str(args.marker)) {
    return stale();
  }
  switch (action.kind) {
    case "wait": {
      waitMark(doc);
      await new Promise((r) => setTimeout(r, 100));
      return { ok: true };
    }
    case "scroll": {
      const delta = typeof action.delta === "number" ? action.delta : 560;
      scrollMark(doc, delta);
      scrollerOf(root).scrollBy({ top: delta, left: 0, behavior: "instant" as ScrollBehavior });
      await settle(root, action);
      return { ok: true };
    }
    default: {
      if (!node) return { error: "Invalid observed node" };
      const point = resolve(root, action);
      if (!point) {
        if (action.kind === "select") return { error: "Dropdown execution was not confirmed; observe before retrying." };
        return stale("Target changed or is covered. Observe again.");
      }
      const operation = action.kind === "fill" ? "TYPE_TEXT" : action.kind === "select" ? "SELECT" : "CLICK";
      const r = node.getBoundingClientRect();
      target(doc, { x: r.x, y: r.y, w: r.width, h: r.height }, action.label, operation);
      if (action.kind === "select") {
        click(doc, point.x, point.y);
        await settle(root, action);
        return { ok: true };
      }
      await Promise.race([glide(doc, point.x, point.y), new Promise((r) => setTimeout(r, 400))]);
      const landed = resolve(root, action);
      if (!landed) return stale("Target changed or is covered. Observe again.");
      click(doc, landed.x, landed.y);
      domClick(node, landed.x, landed.y);
      if (action.kind === "fill") {
        const text = str(args.text);
        if (!text) return { error: "TYPE_TEXT without a value" };
        await new Promise((r) => setTimeout(r, 40));
        selectAll(node);
        setValue(node, text);
        typed(doc, landed.x, landed.y, text, secretLooking(node));
      }
      await settle(root, action);
      return { ok: true };
    }
  }
}

export const jevOps = {
  jev_observe: (_args: Args, ctx: PageOpContext) => observe(ctx),
  jev_check: (args: Args, ctx: PageOpContext) => ({ fresh: marker(ctx) === str(args.marker) }),
  jev_act: act,
  jev_trail: (args: Args, ctx: PageOpContext) => {
    const doc = (ctx.pane?.ownerDocument ?? document) as Document;
    const a = (args.args ?? {}) as Args;
    switch (str(args.name)) {
      case "seen":
        seen(doc, (Array.isArray(a.rects) ? a.rects : []) as JevRect[]);
        break;
      case "wait":
        waitMark(doc);
        break;
      case "scroll":
        scrollMark(doc, Number(a.delta ?? 560));
        break;
      case "clear":
        clearTrail(doc);
        break;
    }
    return true;
  },
};

/** Register the Jev page ops (called once from the agent feature's index). */
export function installJev(register: typeof registerPageOp) {
  register("jev_observe", jevOps.jev_observe);
  register("jev_check", jevOps.jev_check);
  register("jev_act", jevOps.jev_act);
  register("jev_trail", jevOps.jev_trail, { pane: false });
}
