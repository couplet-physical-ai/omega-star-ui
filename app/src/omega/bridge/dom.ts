// The page bridge's DOM ops (docs/agents.md › The page bridge): snapshot, text, click, type,
// press, scroll, select, wait_for and screenshot. Each acts only inside the tab's pane (its
// `.pane-body`, so not the split header), including same-origin iframes inside it (canvases);
// a cross-origin iframe shows as `iframe "title" (cross-origin: not reachable)`.
//
// - snapshot: a Playwright-style ARIA snapshot. Interactive elements get refs (e1, e2…); a ref
//   keeps its number for as long as its element lives, and the other ops resolve refs against the
//   pane's LAST snapshot.
// - Input goes in as real DOM events (pointer/mouse/click, native value setters + input/change,
//   key events), built from the element's own window so iframes work, so React sees it.
// - screenshot: modern-screenshot. WebGL canvases are read inside a requestAnimationFrame
//   callback (three.js without preserveDrawingBuffer clears after compositing) and handed to
//   modern-screenshot through a temporary own `toDataURL` on the canvas. Same-origin iframes are
//   shot separately and drawn over their box.

import { nextFrame as frameOrTimer } from "./frame";
import type { PageOpContext, registerPageOp } from "./index";

type Args = Record<string, unknown>;
type Win = Window & typeof globalThis;

const MAX_OUT = 40_000;
const MAX_ELEMENTS = 30_000;

// ---------- small helpers ----------

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function winOf(n: Node): Win {
  const doc = (n.nodeType === 9 ? n : n.ownerDocument) as Document | null;
  return (doc?.defaultView ?? window) as Win;
}

const nextFrame = (win: Win, fn?: () => void) => frameOrTimer(win, fn);

function styleOf(el: Element): CSSStyleDeclaration | null {
  try {
    return winOf(el).getComputedStyle(el);
  } catch {
    return null;
  }
}

/** The document of a same-origin iframe; null when it's cross-origin (or not there). */
function frameDoc(f: Element): Document | null {
  try {
    const d = (f as HTMLIFrameElement).contentDocument;
    if (!d) return null;
    void d.body;
    return d;
  } catch {
    return null;
  }
}

const isEl = (n: Node | null | undefined): n is Element => !!n && n.nodeType === 1;

function rootOf(ctx: PageOpContext): HTMLElement {
  const pane = ctx.pane;
  if (!pane) throw new Error("no page is shown for this tab");
  return pane.querySelector<HTMLElement>(":scope > .pane-body") ?? pane;
}

/** Whether `el` is inside `root`, directly or through same-origin iframes. */
function within(root: Element, el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (cur === root || root.contains(cur)) return true;
    let fe: Element | null = null;
    try {
      fe = winOf(cur).frameElement;
    } catch {
      fe = null;
    }
    cur = fe;
  }
  return false;
}

function sameOriginFrames(root: Element): Document[] {
  const out: Document[] = [];
  root.querySelectorAll("iframe").forEach((f) => {
    const d = frameDoc(f);
    if (d?.documentElement) out.push(d);
  });
  return out;
}

/** querySelector inside the pane, then inside its same-origin iframes. */
function query(root: Element, sel: string): Element | null {
  let hit: Element | null;
  try {
    hit = root.querySelector(sel);
  } catch {
    throw new Error(`invalid CSS selector ${JSON.stringify(sel)}`);
  }
  if (hit) return hit;
  for (const d of sameOriginFrames(root)) {
    const h = query(d.documentElement, sel);
    if (h) return h;
  }
  return null;
}

/** An element's rendered children: its open shadow root's, and only the summary of a closed <details>. */
function childrenOf(node: Node): Node[] {
  if (!isEl(node)) return Array.from(node.childNodes);
  if (node.shadowRoot) return Array.from(node.shadowRoot.childNodes);
  if (node.localName === "details" && !node.hasAttribute("open")) {
    const s = node.querySelector(":scope > summary");
    return s ? [s] : [];
  }
  return Array.from(node.childNodes);
}

// ---------- visibility ----------

const SKIP_TAGS = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "datalist", "base"]);
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "kbd", "label", "mark", "q", "s", "samp",
  "small", "span", "strong", "sub", "sup", "time", "u", "var", "img", "input", "button", "select", "textarea", "font",
]);

type Vis = "show" | "self" | "none";

/** "none": the element and everything in it is hidden; "self": its own text is (visibility: hidden). */
function visibility(el: Element): [Vis, CSSStyleDeclaration | null] {
  const tag = el.localName;
  if (SKIP_TAGS.has(tag)) return ["none", null];
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert")) return ["none", null];
  const p = el.parentElement;
  if (p && p.localName === "details" && !p.hasAttribute("open") && !(tag === "summary" && p.querySelector(":scope > summary") === el)) return ["none", null];
  if (tag === "option" || tag === "optgroup") return ["show", null]; // their computed style says nothing useful
  const cs = styleOf(el);
  if (!cs) return ["show", null];
  if (cs.display === "none") return ["none", cs];
  if ((cs as unknown as Record<string, string>).contentVisibility === "hidden") return ["none", cs];
  if (cs.visibility === "hidden" || cs.visibility === "collapse") return ["self", cs];
  return ["show", cs];
}

function isBlock(el: Element, cs: CSSStyleDeclaration | null): boolean {
  const d = cs?.display;
  if (!d) return !INLINE_TAGS.has(el.localName);
  return !(d.startsWith("inline") || d === "contents" || d === "none");
}

// ---------- roles, names, states ----------

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "option", "menuitem",
  "menuitemcheckbox", "menuitemradio", "tab", "switch", "slider", "spinbutton", "treeitem", "gridcell", "canvas",
]);
const NAME_FROM_CONTENT = new Set([
  "button", "link", "heading", "cell", "gridcell", "columnheader", "rowheader", "row", "tab", "option", "menuitem",
  "menuitemcheckbox", "menuitemradio", "treeitem", "checkbox", "radio", "switch", "tooltip",
]);
/** Roles whose DOM children aren't walked (their name/value says it all). */
const LEAF = new Set(["textbox", "searchbox", "checkbox", "radio", "slider", "spinbutton", "img", "canvas", "separator", "progressbar", "meter"]);
const TEXT_INPUT_EXCLUDED = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "file", "hidden", "range", "color"]);

const inputType = (el: Element) => ((el as HTMLInputElement).type || el.getAttribute("type") || "text").toLowerCase();
const isTextInput = (el: Element) => el.localName === "input" && !TEXT_INPUT_EXCLUDED.has(inputType(el));

function isContentEditable(el: Element): boolean {
  const v = el.getAttribute("contenteditable");
  return v !== null && v.toLowerCase() !== "false";
}

function ancestorWithin(el: Element, root: Element, tags: Set<string>): boolean {
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (tags.has(p.localName)) return true;
  return false;
}
const SECTIONING = new Set(["article", "aside", "main", "nav", "section"]);

function implicitRole(el: Element, root: Element): string | null {
  const tag = el.localName;
  switch (tag) {
    case "a":
    case "area":
      return el.hasAttribute("href") ? "link" : null;
    case "button":
      return "button";
    case "summary":
      return "button";
    case "input": {
      const t = inputType(el);
      if (t === "hidden") return null;
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "button" || t === "submit" || t === "reset" || t === "image" || t === "file" || t === "color") return "button";
      if (t === "range") return "slider";
      if (t === "number") return "spinbutton";
      if (el.hasAttribute("list")) return "combobox";
      if (t === "search") return "searchbox";
      return "textbox";
    }
    case "textarea":
      return "textbox";
    case "select":
      return (el as HTMLSelectElement).multiple || Number(el.getAttribute("size")) > 1 ? "listbox" : "combobox";
    case "option":
      return "option";
    case "optgroup":
      return "group";
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return "heading";
    case "ul":
    case "ol":
    case "menu":
      return "list";
    case "li":
      return "listitem";
    case "dt":
      return "term";
    case "dd":
      return "definition";
    case "table":
      return "table";
    case "tr":
      return "row";
    case "td": {
      const grid = el.closest("[role=grid],[role=treegrid]");
      return grid && grid.contains(el) ? "gridcell" : "cell";
    }
    case "th":
      return el.getAttribute("scope") === "row" ? "rowheader" : "columnheader";
    case "img":
      return el.getAttribute("alt") === "" ? null : "img";
    case "canvas":
      return "canvas";
    case "svg":
      return el.getAttribute("aria-label") || el.querySelector(":scope > title") ? "img" : null;
    case "nav":
      return "navigation";
    case "main":
      return "main";
    case "aside":
      return "complementary";
    case "article":
      return "article";
    case "header":
      return ancestorWithin(el, root, SECTIONING) ? null : "banner";
    case "footer":
      return ancestorWithin(el, root, SECTIONING) ? null : "contentinfo";
    case "section":
    case "form":
      return el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") ? (tag === "form" ? "form" : "region") : null;
    case "dialog":
      return "dialog";
    case "fieldset":
    case "details":
      return "group";
    case "p":
      return "paragraph";
    case "blockquote":
      return "blockquote";
    case "hr":
      return "separator";
    case "progress":
      return "progressbar";
    case "meter":
      return "meter";
    case "output":
      return "status";
    case "figure":
      return "figure";
    case "iframe":
      return "iframe";
  }
  if (isContentEditable(el) && !(el.parentElement && isContentEditable(el.parentElement))) return "textbox";
  return null;
}

function roleOf(el: Element, root: Element): string | null {
  const explicit = el.getAttribute("role")?.trim().toLowerCase().split(/\s+/)[0];
  if (explicit) {
    if (explicit === "none" || explicit === "presentation" || explicit === "generic") return null;
    return explicit;
  }
  return implicitRole(el, root);
}

function reactClickable(el: Element): boolean {
  for (const k of Object.keys(el)) {
    if (k.startsWith("__reactProps$")) {
      const p = (el as unknown as Record<string, Record<string, unknown> | null>)[k];
      return !!(p && (typeof p.onClick === "function" || typeof p.onDoubleClick === "function"));
    }
  }
  return false;
}

/** Not an interactive role, but something you can click or focus. */
function clickable(el: Element): boolean {
  if (el.hasAttribute("onclick")) return true;
  const ti = el.getAttribute("tabindex");
  if (ti !== null && Number(ti) >= 0) return true;
  if (isContentEditable(el)) return true;
  return reactClickable(el);
}

/** Whether a span-like element is laid out inline (a flex/block span reads as its own word). */
function displayedInline(el: Element): boolean {
  try {
    const d = (el.ownerDocument.defaultView ?? window).getComputedStyle(el).display;
    return !d || d.startsWith("inline") || d === "contents";
  } catch {
    return true;
  }
}

/** Text of an element's content, for accessible names. */
function contentText(el: Element, skip?: Element): string {
  let out = "";
  for (const c of childrenOf(el)) {
    if (c.nodeType === 3) out += (c as Text).data;
    else if (isEl(c)) {
      if (c === skip || SKIP_TAGS.has(c.localName)) continue;
      if (visibility(c)[0] === "none") continue;
      const al = c.getAttribute("aria-label");
      const tag = c.localName;
      if (al && al.trim()) out += ` ${al} `;
      else if (tag === "img") out += ` ${c.getAttribute("alt") ?? ""} `;
      else if (isTextInput(c) || tag === "textarea") out += ` ${(c as HTMLInputElement).value} `;
      else if (tag === "select") out += ` ${selectedText(c as HTMLSelectElement)} `;
      else if (INLINE_TAGS.has(tag) && displayedInline(c)) out += contentText(c, skip);
      else out += ` ${contentText(c, skip)} `;
    }
  }
  return out;
}

const optionLabel = (o: HTMLOptionElement) => collapse(o.label || o.text || o.textContent || "");
const selectedText = (s: HTMLSelectElement) =>
  Array.from(s.options)
    .filter((o) => o.selected)
    .map(optionLabel)
    .join(", ");

function nameOf(el: Element, role: string | null): string {
  const doc = el.ownerDocument;
  const lb = el.getAttribute("aria-labelledby");
  if (lb) {
    const t = collapse(
      lb
        .split(/\s+/)
        .map((id) => doc.getElementById(id))
        .filter((e): e is HTMLElement => !!e)
        .map((e) => e.getAttribute("aria-label") || contentText(e))
        .join(" "),
    );
    if (t) return t;
  }
  const al = el.getAttribute("aria-label");
  if (al && collapse(al)) return collapse(al);
  const tag = el.localName;
  if (tag === "input" || tag === "textarea" || tag === "select" || tag === "meter" || tag === "progress" || tag === "output") {
    const t = tag === "input" ? inputType(el) : "";
    if (t === "button" || t === "submit" || t === "reset") return collapse((el as HTMLInputElement).value) || (t === "submit" ? "Submit" : t === "reset" ? "Reset" : "");
    if (t === "image") return collapse(el.getAttribute("alt") ?? "") || "Submit";
    const labels = (el as HTMLInputElement).labels;
    if (labels && labels.length) {
      const l = collapse(Array.from(labels).map((x) => contentText(x, el)).join(" "));
      if (l) return l;
    }
    return collapse(el.getAttribute("title") ?? "") || collapse(el.getAttribute("placeholder") ?? "");
  }
  if (tag === "img" || tag === "area") return collapse(el.getAttribute("alt") ?? "") || collapse(el.getAttribute("title") ?? "");
  if (tag === "fieldset") {
    const lg = el.querySelector(":scope > legend");
    if (lg) return collapse(contentText(lg));
  }
  if (tag === "table") {
    const cap = el.querySelector(":scope > caption");
    if (cap) return collapse(contentText(cap));
  }
  if (tag === "figure") {
    const fc = el.querySelector(":scope > figcaption");
    if (fc) return collapse(contentText(fc));
  }
  if (tag === "svg") {
    const t = el.querySelector(":scope > title");
    if (t) return collapse(t.textContent ?? "");
  }
  if (tag === "iframe") return collapse(el.getAttribute("title") ?? "") || collapse(el.getAttribute("name") ?? "");
  if (role && NAME_FROM_CONTENT.has(role)) {
    const t = collapse(contentText(el));
    if (t) return t;
  }
  return collapse(el.getAttribute("title") ?? "");
}

function isDisabled(el: Element): boolean {
  try {
    if (el.matches(":disabled")) return true;
  } catch {
    /* odd elements */
  }
  return !!el.closest('[aria-disabled="true"]');
}

function statesOf(el: Element, role: string): string[] {
  const a: string[] = [];
  const tag = el.localName;
  if (tag === "input" && (inputType(el) === "checkbox" || inputType(el) === "radio")) {
    const i = el as HTMLInputElement;
    if (i.indeterminate) a.push("[checked=mixed]");
    else if (i.checked) a.push("[checked]");
  } else {
    const c = el.getAttribute("aria-checked");
    if (c === "true") a.push("[checked]");
    else if (c === "mixed") a.push("[checked=mixed]");
  }
  if (isDisabled(el)) a.push("[disabled]");
  if (el.getAttribute("aria-expanded") === "true" || (tag === "summary" && el.parentElement?.hasAttribute("open"))) a.push("[expanded]");
  if (role === "heading") {
    const lv = Number(el.getAttribute("aria-level")) || (/^h[1-6]$/.test(tag) ? Number(tag[1]) : 2);
    a.push(`[level=${lv}]`);
  }
  const pr = el.getAttribute("aria-pressed");
  if (pr === "true") a.push("[pressed]");
  else if (pr === "mixed") a.push("[pressed=mixed]");
  if (el.getAttribute("aria-selected") === "true" || (tag === "option" && (el as HTMLOptionElement).selected)) a.push("[selected]");
  return a;
}

function valueOf(el: Element, role: string): string | undefined {
  const tag = el.localName;
  if (tag === "input") {
    const t = inputType(el);
    if (t === "checkbox" || t === "radio" || t === "button" || t === "submit" || t === "reset" || t === "image") return undefined;
    const v = (el as HTMLInputElement).value;
    if (t === "password") return v ? "•".repeat(Math.min(v.length, 8)) : undefined;
    return v || undefined;
  }
  if (tag === "textarea") return (el as HTMLTextAreaElement).value || undefined;
  if (tag === "select") return selectedText(el as HTMLSelectElement) || undefined;
  if (role === "textbox" && isContentEditable(el)) return collapse(el.textContent ?? "") || undefined;
  const vn = el.getAttribute("aria-valuetext") ?? el.getAttribute("aria-valuenow");
  if (vn && (role === "slider" || role === "spinbutton" || role === "progressbar" || role === "meter" || role === "scrollbar")) return vn;
  if (role === "combobox") {
    const inner = el.querySelector("input");
    if (inner) return (inner as HTMLInputElement).value || undefined;
  }
  return undefined;
}

/** `button "Save"`, for messages. */
function describe(el: Element): string {
  const root = el.ownerDocument.body ?? el;
  const role = roleOf(el, root);
  const name = nameOf(el, role ?? (el.localName === "a" ? "link" : "button"));
  return `${role ?? el.localName}${name ? ` ${JSON.stringify(cut(name, 80))}` : ""}`;
}

// ---------- refs ----------

interface PaneRefs {
  ids: WeakMap<Element, string>;
  next: number;
  map: Map<string, Element>;
}
const paneRefs = new WeakMap<Element, PaneRefs>();

function refsOf(pane: Element): PaneRefs {
  let r = paneRefs.get(pane);
  if (!r) paneRefs.set(pane, (r = { ids: new WeakMap(), next: 0, map: new Map() }));
  return r;
}

const stale = (ref: string) => new Error(`ref ${ref} isn't on the page any more: take a new page_snapshot`);

/** The element an op is aimed at: `ref` (from the last snapshot) or `selector`. */
function target(args: Args, ctx: PageOpContext): Element {
  const root = rootOf(ctx);
  const rawRef = str(args.ref).trim();
  const sel = str(args.selector).trim();
  if (rawRef) {
    const ref = rawRef.match(/e\d+/)?.[0] ?? rawRef;
    const el = paneRefs.get(ctx.pane!)?.map.get(ref);
    if (!el || !el.isConnected || !within(root, el)) throw stale(ref);
    return el;
  }
  if (sel) {
    const el = query(root, sel);
    if (!el) throw new Error(`nothing on the page matches the selector ${JSON.stringify(sel)}`);
    return el;
  }
  throw new Error('say which element: pass a ref from page_snapshot (e.g. "e12") or a CSS selector');
}

// ---------- snapshot ----------

interface ANode {
  role: string;
  name: string;
  attrs: string[];
  ref?: string;
  value?: string;
  note?: string;
  kids: (ANode | string)[];
  /** The next text starts a new string (a block boundary). */
  brk?: boolean;
}

function pushText(parent: ANode, s: string) {
  const last = parent.kids[parent.kids.length - 1];
  if (typeof last === "string" && !parent.brk) parent.kids[parent.kids.length - 1] = last + s;
  else parent.kids.push(s);
  parent.brk = false;
}

class Snapshotter {
  refs = new Map<string, Element>();
  count = 0;
  capped = false;

  constructor(
    private st: PaneRefs,
    private root: Element,
  ) {}

  private refFor(el: Element): string {
    let id = this.st.ids.get(el);
    if (!id) {
      id = `e${++this.st.next}`;
      this.st.ids.set(el, id);
    }
    this.refs.set(id, el);
    return id;
  }

  walk(node: Node, parent: ANode, ownTextHidden = false) {
    for (const c of childrenOf(node)) {
      if (c.nodeType === 3) {
        if (!ownTextHidden) pushText(parent, (c as Text).data);
      } else if (isEl(c)) this.visit(c, parent);
    }
  }

  visit(el: Element, parent: ANode) {
    if (++this.count > MAX_ELEMENTS) {
      this.capped = true;
      return;
    }
    const [vis, cs] = visibility(el);
    if (vis === "none") return;
    const tag = el.localName;
    if (tag === "iframe") return this.frame(el, parent);
    if (tag === "slot") {
      for (const n of (el as HTMLSlotElement).assignedNodes?.({ flatten: true }) ?? []) {
        if (n.nodeType === 3) pushText(parent, (n as Text).data);
        else if (isEl(n)) this.visit(n, parent);
      }
      return;
    }
    if (tag === "br") {
      parent.brk = true;
      return;
    }
    if (vis === "self") return this.walk(el, parent, true);
    const role = roleOf(el, this.root);
    if (tag === "svg" && !role) return; // decoration
    const handler = !role && clickable(el);
    if (!role && !handler) {
      const block = isBlock(el, cs);
      if (block) parent.brk = true;
      this.walk(el, parent);
      if (block) parent.brk = true;
      return;
    }
    const r = role ?? "generic";
    const node: ANode = { role: r, name: role ? nameOf(el, role) : collapse(el.getAttribute("aria-label") ?? el.getAttribute("title") ?? ""), attrs: statesOf(el, r), kids: [] };
    if (INTERACTIVE.has(r) || handler || clickable(el)) node.ref = this.refFor(el);
    node.value = valueOf(el, r);
    parent.kids.push(node);
    parent.brk = true;
    if (!LEAF.has(r)) this.walk(el, node);
  }

  private frame(el: Element, parent: ANode) {
    const node: ANode = { role: "iframe", name: nameOf(el, "iframe"), attrs: [], kids: [] };
    const doc = frameDoc(el);
    if (!doc) node.note = "(cross-origin: not reachable)";
    else if (doc.body) this.walk(doc.body, node);
    parent.kids.push(node);
    parent.brk = true;
  }
}

class Out {
  lines: string[] = [];
  size = 0;
  dropped = 0;
  constructor(private max: number) {}
  add(line: string) {
    if (this.dropped || this.size + line.length + 1 > this.max) {
      this.dropped++;
      return;
    }
    this.lines.push(line);
    this.size += line.length + 1;
  }
}

const TEXT_CAP = 400;

function renderNode(node: ANode, depth: number, out: Out) {
  const pad = "  ".repeat(depth);
  let line = `${pad}- ${node.role}`;
  if (node.name) line += ` ${JSON.stringify(cut(node.name, 200))}`;
  if (node.attrs.length) line += ` ${node.attrs.join(" ")}`;
  if (node.ref) line += ` [ref=${node.ref}]`;
  if (node.note) line += ` ${node.note}`;
  const kids = node.kids.map((k) => (typeof k === "string" ? cut(collapse(k), TEXT_CAP) : k)).filter((k) => k !== "");
  const value = node.value !== undefined ? cut(collapse(node.value), TEXT_CAP) : undefined;
  if (kids.every((k) => typeof k === "string")) {
    const text = (kids as string[]).join(" ");
    const shown = value ?? (text && text !== node.name ? text : "");
    out.add(shown ? `${line}: ${shown}` : line);
    return;
  }
  out.add(value ? `${line}: ${value}` : `${line}:`);
  renderKids(kids, depth + 1, out);
}

function renderKids(kids: (ANode | string)[], depth: number, out: Out) {
  const pad = "  ".repeat(depth);
  for (const k of kids) {
    if (typeof k === "string") {
      const t = cut(collapse(k), TEXT_CAP);
      if (t) out.add(`${pad}- text: ${t}`);
    } else renderNode(k, depth, out);
  }
}

function snapshot(args: Args, ctx: PageOpContext): string {
  const root = rootOf(ctx);
  const sel = str(args.selector).trim();
  const start = sel ? query(root, sel) : root;
  if (!start) throw new Error(`nothing on the page matches the selector ${JSON.stringify(sel)}`);
  const max = clamp(Number(args.max) || MAX_OUT, 1000, 200_000);
  const st = refsOf(ctx.pane!);
  const snap = new Snapshotter(st, root);
  const top: ANode = { role: "", name: "", attrs: [], kids: [] };
  if (start === root) snap.walk(root, top);
  else snap.visit(start, top);
  st.map = snap.refs;
  const title = ctx.tab?.title || ctx.pane?.getAttribute("aria-label") || "page";
  const out = new Out(max);
  renderKids(top.kids, 0, out);
  const head = `# ${title} (page)${sel ? ` › ${sel}` : ""}`;
  const lines = [head, ...out.lines];
  if (!out.lines.length) lines.push("- text: (nothing visible)");
  if (out.dropped) lines.push(`# … truncated: ${out.dropped} more lines; pass a selector to snapshot part of the page`);
  else if (snap.capped) lines.push(`# … truncated: the page has more than ${MAX_ELEMENTS} elements; pass a selector to snapshot part of it`);
  return lines.join("\n");
}

// ---------- text ----------

function visibleText(start: Element): string {
  let acc = "";
  const go = (node: Node, ownHidden: boolean, pre: boolean) => {
    for (const c of childrenOf(node)) {
      if (c.nodeType === 3) {
        if (!ownHidden) acc += pre ? (c as Text).data.replace(/\n/g, "\u0002") : (c as Text).data;
        continue;
      }
      if (!isEl(c)) continue;
      const [vis, cs] = visibility(c);
      if (vis === "none") continue;
      const tag = c.localName;
      if (tag === "iframe") {
        const d = frameDoc(c);
        if (d?.body) {
          acc += "\u0003";
          go(d.body, false, false);
          acc += "\u0003";
        }
        continue;
      }
      if (tag === "br") {
        acc += "\u0002";
        continue;
      }
      if (tag === "select") {
        acc += ` ${selectedText(c as HTMLSelectElement)} `;
        continue;
      }
      if (tag === "svg" || tag === "img" || tag === "canvas" || tag === "textarea" || tag === "input") continue;
      const d = cs?.display || (INLINE_TAGS.has(tag) ? "inline" : "block");
      const cell = d === "table-cell";
      const block = !cell && !(d.startsWith("inline") || d === "contents");
      if (block) acc += "\u0003";
      go(c, vis === "self", pre || !!cs?.whiteSpace?.startsWith("pre"));
      if (cell) acc += "\u0001";
      else if (block) acc += "\u0003";
    }
  };
  go(start, false, false);
  // \u0001 cell end, \u0002 hard line break (<br>, pre), \u0003 block boundary (runs count once).
  const lines = acc
    .replace(/\s+/g, " ")
    .replace(/ ?\u0003[ \u0003]*/g, "\u0003")
    .split(/[\u0002\u0003]/)
    .map((l) => l.replace(/ ?\u0001 ?/g, "\t").trim().replace(/\t+$/, ""));
  const out: string[] = [];
  for (const l of lines) if (l || (out.length && out[out.length - 1] !== "")) out.push(l);
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

function text(args: Args, ctx: PageOpContext): string {
  const root = rootOf(ctx);
  const sel = str(args.selector).trim();
  const el = sel ? query(root, sel) : root;
  if (!el) throw new Error(`nothing on the page matches the selector ${JSON.stringify(sel)}`);
  const max = clamp(Number(args.max) || MAX_OUT, 1000, 200_000);
  const t = visibleText(el);
  return t.length > max ? `${t.slice(0, max)}\n… (truncated: ${t.length - max} more characters; pass a selector to narrow it)` : t;
}

// ---------- pointer input ----------

interface Mods {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function modsOf(list: unknown): Mods {
  const m: Mods = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  const items = Array.isArray(list) ? list.map(str) : typeof list === "string" ? list.split("+") : [];
  for (const raw of items) {
    const k = raw.trim().toLowerCase();
    if (k === "control" || k === "ctrl") m.ctrlKey = true;
    else if (k === "meta" || k === "cmd" || k === "command") m.metaKey = true;
    else if (k === "shift") m.shiftKey = true;
    else if (k === "alt" || k === "option") m.altKey = true;
    else if (k === "controlormeta") (isMac() ? (m.metaKey = true) : (m.ctrlKey = true));
  }
  return m;
}

const FOCUSABLE =
  'a[href],area[href],button,input:not([type=hidden]),select,textarea,iframe,summary,[tabindex],[contenteditable]:not([contenteditable="false"])';

function focusEl(el: Element) {
  const f = el.closest(FOCUSABLE) as HTMLElement | null;
  try {
    f?.focus({ preventScroll: true });
  } catch {
    f?.focus();
  }
}

function scrollIntoView(el: Element) {
  const s = (el as HTMLElement).scrollIntoView;
  if (typeof s === "function") {
    try {
      s.call(el, { block: "center", inline: "center" });
    } catch {
      /* ignore */
    }
  }
}

function centre(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

/**
 * While events run, stop a form submission the page didn't handle from navigating the whole
 * webview (it would reload Omega Star). A listener on the window runs after React's.
 */
function guardSubmit<T>(el: Element, fn: () => T): T {
  const win = winOf(el);
  const guard = (e: Event) => {
    if (!e.defaultPrevented) e.preventDefault();
  };
  win.addEventListener("submit", guard);
  try {
    return fn();
  } finally {
    win.removeEventListener("submit", guard);
  }
}

function clickEl(el: Element, opts: { button?: number; mods?: Mods; double?: boolean } = {}) {
  const win = winOf(el);
  const button = opts.button ?? 0;
  const mods = opts.mods ?? modsOf([]);
  const { x, y } = centre(el);
  const ME = win.MouseEvent;
  const PE = (typeof win.PointerEvent === "function" ? win.PointerEvent : win.MouseEvent) as typeof MouseEvent;
  const base: MouseEventInit = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button, ...mods };
  const p = { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true, width: 1, height: 1 } as MouseEventInit;
  const bits = [1, 4, 2][button] ?? 1;
  const fire = (type: string, Ctor: typeof MouseEvent, init: MouseEventInit) => el.dispatchEvent(new Ctor(type, init));
  guardSubmit(el, () => {
    fire("pointerover", PE, { ...p, buttons: 0 });
    fire("pointerenter", PE, { ...p, buttons: 0, bubbles: false, cancelable: false });
    fire("mouseover", ME, { ...base, buttons: 0 });
    fire("mouseenter", ME, { ...base, buttons: 0, bubbles: false, cancelable: false });
    const times = opts.double ? 2 : 1;
    for (let detail = 1; detail <= times; detail++) {
      if (!el.isConnected) break;
      const pdOk = fire("pointerdown", PE, { ...p, buttons: bits });
      const mdOk = pdOk ? fire("mousedown", ME, { ...base, buttons: bits, detail }) : true;
      if (mdOk) focusEl(el);
      fire("pointerup", PE, { ...p, buttons: 0 });
      if (pdOk) fire("mouseup", ME, { ...base, buttons: 0, detail });
      if (button === 0) fire("click", ME, { ...base, buttons: 0, detail });
      else if (button === 2) fire("contextmenu", ME, { ...base, buttons: 0, detail });
      else fire("auxclick", ME, { ...base, buttons: 0, detail });
    }
    if (opts.double && button === 0) fire("dblclick", ME, { ...base, buttons: 0, detail: 2 });
  });
}

async function click(args: Args, ctx: PageOpContext): Promise<string> {
  const el = target(args, ctx);
  const what = describe(el);
  if (isDisabled(el)) throw new Error(`${what} is disabled`);
  scrollIntoView(el);
  const button = ({ left: 0, middle: 1, right: 2 } as Record<string, number>)[str(args.button) || "left"] ?? 0;
  clickEl(el, { button, mods: modsOf(args.modifiers), double: !!args.doubleClick });
  await sleep(0);
  return `${args.doubleClick ? "double-clicked" : button === 2 ? "right-clicked" : "clicked"} ${what}`;
}

// ---------- keys ----------

const KEY_ALIASES: Record<string, string> = {
  esc: "Escape", escape: "Escape", return: "Enter", enter: "Enter", space: " ", spacebar: " ", tab: "Tab",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", arrowup: "ArrowUp", arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft", arrowright: "ArrowRight", del: "Delete", delete: "Delete", backspace: "Backspace",
  home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", insert: "Insert",
};
const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, " ": 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46,
};
const PUNCT_CODES: Record<string, [string, number]> = {
  "-": ["Minus", 189], "=": ["Equal", 187], "[": ["BracketLeft", 219], "]": ["BracketRight", 221], "\\": ["Backslash", 220],
  ";": ["Semicolon", 186], "'": ["Quote", 222], ",": ["Comma", 188], ".": ["Period", 190], "/": ["Slash", 191], "`": ["Backquote", 192],
};

interface Key {
  key: string;
  code: string;
  keyCode: number;
  mods: Mods;
}

function parseKey(spec: string): Key {
  let keyPart: string;
  let modPart: string[];
  if (spec.length > 1 && spec.endsWith("++")) {
    keyPart = "+";
    modPart = spec.slice(0, -2).split("+");
  } else {
    const parts = spec.split("+");
    keyPart = parts.pop() ?? "";
    modPart = parts;
  }
  if (spec === "+") (keyPart = "+"), (modPart = []);
  const mods = modsOf(modPart);
  let key = keyPart.length === 1 ? keyPart : KEY_ALIASES[keyPart.toLowerCase()] ?? (/^f\d{1,2}$/i.test(keyPart) ? keyPart.toUpperCase() : keyPart);
  if (!key) throw new Error(`no key in ${JSON.stringify(spec)}; try "Enter", "Escape" or "Control+a"`);
  if (key.length === 1 && mods.shiftKey && /[a-z]/.test(key)) key = key.toUpperCase();
  let code = key;
  let keyCode = KEY_CODES[key] ?? 0;
  if (/^[a-z]$/i.test(key)) (code = `Key${key.toUpperCase()}`), (keyCode = key.toUpperCase().charCodeAt(0));
  else if (/^\d$/.test(key)) (code = `Digit${key}`), (keyCode = key.charCodeAt(0));
  else if (key === " ") code = "Space";
  else if (PUNCT_CODES[key]) [code, keyCode] = PUNCT_CODES[key];
  else if (/^F\d+$/.test(key)) keyCode = 111 + Number(key.slice(1));
  return { key, code, keyCode, mods };
}

function keyEvent(el: Element, type: string, k: Key, charCode = 0): KeyboardEvent {
  const win = winOf(el);
  const e = new win.KeyboardEvent(type, { key: k.key, code: k.code, bubbles: true, cancelable: true, composed: true, ...k.mods });
  const kc = type === "keypress" ? charCode : k.keyCode;
  try {
    Object.defineProperty(e, "keyCode", { get: () => kc });
    Object.defineProperty(e, "which", { get: () => kc });
    Object.defineProperty(e, "charCode", { get: () => (type === "keypress" ? charCode : 0) });
  } catch {
    /* read-only in some engines */
  }
  el.dispatchEvent(e);
  return e;
}

function isSubmitButton(e: Element) {
  return (e.localName === "button" && (e.getAttribute("type") ?? "submit").toLowerCase() === "submit") || (e.localName === "input" && (inputType(e) === "submit" || inputType(e) === "image"));
}

/** What Enter in a form field does: submit via the default button (implicit submission). */
function implicitSubmit(form: HTMLFormElement) {
  const btn = Array.from(form.elements).find(isSubmitButton) as HTMLElement | undefined;
  if (btn && isDisabled(btn)) return;
  if (typeof form.requestSubmit === "function") {
    try {
      form.requestSubmit(btn ?? null);
    } catch {
      form.requestSubmit();
    }
  } else form.dispatchEvent(new (winOf(form).Event)("submit", { bubbles: true, cancelable: true }));
}

/** keydown, keypress (printable keys and Enter), keyup on `el`. Enter in a form field submits. */
function pressKey(el: Element, spec: string): { submitted: boolean } {
  const k = parseKey(spec);
  const anyMod = k.mods.ctrlKey || k.mods.metaKey || k.mods.altKey;
  const form = k.key === "Enter" && !anyMod && el.localName === "input" ? (el as HTMLInputElement).form : null;
  let submitted = false;
  const onSubmit = () => {
    submitted = true;
  };
  form?.addEventListener("submit", onSubmit, true);
  try {
    return guardSubmit(el, () => {
      const kd = keyEvent(el, "keydown", k);
      const printable = k.key.length === 1 && !k.mods.ctrlKey && !k.mods.metaKey;
      let kpPrevented = false;
      if (!kd.defaultPrevented && (printable || k.key === "Enter")) kpPrevented = keyEvent(el, "keypress", k, k.key === "Enter" ? 13 : k.key.charCodeAt(0)).defaultPrevented;
      if (form && !kd.defaultPrevented && !kpPrevented && !submitted) implicitSubmit(form);
      keyEvent(el, "keyup", k);
      return { submitted };
    });
  } finally {
    form?.removeEventListener("submit", onSubmit, true);
  }
}

/** The focused element inside the pane (through same-origin iframes), if any. */
function focusedIn(root: Element): Element | null {
  let a: Element | null = root.ownerDocument.activeElement;
  while (a && a.localName === "iframe") {
    const d = frameDoc(a);
    if (!d) break;
    const inner: Element | null = d.activeElement && d.activeElement !== d.body ? d.activeElement : null;
    if (!inner) break;
    a = inner;
  }
  if (!a || a === root.ownerDocument.body || !within(root, a)) return null;
  return a;
}

async function press(args: Args, ctx: PageOpContext): Promise<string> {
  const spec = str(args.key).trim() || str(args.key);
  if (!spec) throw new Error('say which key, e.g. "Enter", "Escape", "ArrowDown" or "Control+a"');
  let el: Element;
  if (str(args.ref) || str(args.selector)) {
    el = target(args, ctx);
    focusEl(el);
  } else el = focusedIn(rootOf(ctx)) ?? rootOf(ctx);
  const r = pressKey(el, spec);
  await sleep(0);
  return `pressed ${spec} on ${describe(el)}${r.submitted ? " (the form was submitted)" : ""}`;
}

// ---------- typing ----------

function editableIn(el: Element): Element | null {
  if (isTextInput(el) || el.localName === "textarea" || isContentEditable(el)) return el;
  return el.querySelector('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=button]):not([type=submit]),textarea,[contenteditable]:not([contenteditable="false"])');
}

function setNativeValue(el: Element, value: string, data: string | null, inputType = "insertText") {
  const win = winOf(el);
  const proto = el.localName === "textarea" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (set) set.call(el, value);
  else (el as HTMLInputElement).value = value;
  const IE = (typeof win.InputEvent === "function" ? win.InputEvent : win.Event) as typeof InputEvent;
  el.dispatchEvent(new IE("input", { bubbles: true, cancelable: false, composed: true, inputType, data }));
}

function typeContentEditable(el: HTMLElement, text: string, clear: boolean) {
  const doc = el.ownerDocument;
  const win = winOf(el);
  el.focus();
  const sel = win.getSelection?.();
  if (sel) {
    const range = doc.createRange();
    range.selectNodeContents(el);
    if (!clear) range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  let ok = false;
  try {
    const supported = typeof doc.queryCommandSupported === "function" ? doc.queryCommandSupported("insertText") : false;
    if (supported && typeof doc.execCommand === "function") ok = text ? doc.execCommand("insertText", false, text) : doc.execCommand("delete", false);
  } catch {
    ok = false;
  }
  if (!ok) {
    el.textContent = clear ? text : (el.textContent ?? "") + text;
    const IE = (typeof win.InputEvent === "function" ? win.InputEvent : win.Event) as typeof InputEvent;
    el.dispatchEvent(new IE("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
  }
}

async function type(args: Args, ctx: PageOpContext): Promise<string> {
  const picked = target(args, ctx);
  const text = str(args.text);
  if (picked.localName === "select") {
    const r = await doSelect(picked, [text], ctx);
    return `chose ${r.selected.map((v) => JSON.stringify(v)).join(", ")} in ${describe(picked)}`;
  }
  const el = editableIn(picked);
  if (!el) throw new Error(`${describe(picked)} isn't a text field: click it, or pass the text field's ref`);
  const what = describe(el);
  if (isDisabled(el)) throw new Error(`${what} is disabled`);
  if ((el as HTMLInputElement).readOnly) throw new Error(`${what} is read-only`);
  scrollIntoView(el);
  focusEl(el);
  const clear = args.clear !== false;
  if (isContentEditable(el) && el.localName !== "input" && el.localName !== "textarea") typeContentEditable(el as HTMLElement, text, clear);
  else {
    const field = el as HTMLInputElement;
    if (args.slowly) {
      let cur = clear ? "" : field.value;
      if (clear && field.value) setNativeValue(el, "", null, "deleteContentBackward");
      for (const ch of Array.from(text)) {
        const k = parseKey(ch === "+" ? "+" : ch);
        const kd = keyEvent(el, "keydown", k);
        const kp = kd.defaultPrevented ? true : keyEvent(el, "keypress", k, ch.charCodeAt(0)).defaultPrevented;
        if (!kd.defaultPrevented && !kp) {
          cur += ch;
          setNativeValue(el, cur, ch);
        }
        keyEvent(el, "keyup", k);
        await sleep(15);
      }
    } else setNativeValue(el, clear ? text : field.value + text, text || null, text ? "insertText" : "deleteContentBackward");
    el.dispatchEvent(new (winOf(el).Event)("change", { bubbles: true }));
  }
  let submitted = false;
  if (args.submit) submitted = pressKey(el, "Enter").submitted;
  await sleep(0);
  return `typed ${JSON.stringify(cut(text, 60))} into ${what}${args.submit ? ` and pressed Enter${submitted ? " (the form was submitted)" : ""}` : ""}`;
}

// ---------- scrolling ----------

function isScrollable(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) return false;
  if (el === el.ownerDocument.scrollingElement) return true;
  const cs = styleOf(el);
  const o = `${cs?.overflowY ?? ""} ${cs?.overflowX ?? ""}`;
  return /auto|scroll|overlay/.test(o);
}

function biggestScrollable(root: Element): Element | null {
  let best: Element | null = null;
  let area = 0;
  const consider = (e: Element) => {
    if (!isScrollable(e)) return;
    const a = e.clientWidth * e.clientHeight || 1;
    if (a > area) (best = e), (area = a);
  };
  consider(root);
  root.querySelectorAll("*").forEach(consider);
  for (const d of sameOriginFrames(root)) if (d.scrollingElement) consider(d.scrollingElement);
  return best;
}

async function scroll(args: Args, ctx: PageOpContext) {
  const root = rootOf(ctx);
  const dx = Number(args.dx) || 0;
  const dy = Number(args.dy) || 0;
  const to = str(args.to).toLowerCase();
  let el: Element;
  if (str(args.ref) || str(args.selector)) {
    const t = target(args, ctx);
    if (!dx && !dy && !to) {
      scrollIntoView(t);
      await nextFrame(winOf(t));
      return { scrolledIntoView: describe(t) };
    }
    let s: Element | null = t;
    while (s && !isScrollable(s) && s !== root) s = s.parentElement;
    el = s && isScrollable(s) ? s : t;
  } else el = biggestScrollable(root) ?? root;
  if (to === "top") el.scrollTop = 0;
  else if (to === "bottom") el.scrollTop = el.scrollHeight;
  else if (to === "left") el.scrollLeft = 0;
  else if (to === "right") el.scrollLeft = el.scrollWidth;
  if (dy) el.scrollTop = el.scrollTop + dy;
  if (dx) el.scrollLeft = el.scrollLeft + dx;
  const win = winOf(el);
  const scrollTarget: EventTarget = el === el.ownerDocument.scrollingElement ? el.ownerDocument : el;
  scrollTarget.dispatchEvent(new win.Event("scroll", { bubbles: scrollTarget !== el }));
  await nextFrame(win);
  return { scrollTop: Math.round(el.scrollTop), scrollLeft: Math.round(el.scrollLeft), scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, element: describe(el) };
}

// ---------- select ----------

function matchBy<T>(items: T[], want: string, keys: (t: T) => string[]): T | undefined {
  const w = collapse(want);
  const lw = w.toLowerCase();
  return (
    items.find((t) => keys(t).some((k) => k === want || k === w)) ??
    items.find((t) => keys(t).some((k) => k.toLowerCase() === lw)) ??
    items.find((t) => keys(t).some((k) => !!lw && k.toLowerCase().includes(lw)))
  );
}

function visibleOptions(scope: Element): Element[] {
  return Array.from(scope.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]')).filter((o) => {
    for (let e: Element | null = o; e && e !== scope.parentElement; e = e.parentElement) if (visibility(e)[0] === "none") return false;
    return true;
  });
}

function popupOf(el: Element): Element | null {
  const doc = el.ownerDocument;
  for (const attr of ["aria-controls", "aria-owns"]) {
    for (const id of (el.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean)) {
      const p = doc.getElementById(id);
      if (p) return p;
    }
  }
  const inner = el.querySelector("[aria-controls],[aria-owns]");
  return inner && inner !== el ? popupOf(inner) : null;
}

async function doSelect(el: Element, values: string[], ctx: PageOpContext): Promise<{ selected: string[] }> {
  const what = describe(el);
  if (isDisabled(el)) throw new Error(`${what} is disabled`);
  if (el.localName === "select") {
    const s = el as HTMLSelectElement;
    const opts = Array.from(s.options);
    const want = s.multiple ? values : values.slice(0, 1);
    const picked = want.map((v) => {
      const o = matchBy(opts, v, (o) => [o.value, optionLabel(o)]);
      if (!o) throw new Error(`${what} has no option ${JSON.stringify(v)}; it has: ${opts.map((o) => JSON.stringify(optionLabel(o))).join(", ")}`);
      if (o.disabled) throw new Error(`option ${JSON.stringify(optionLabel(o))} in ${what} is disabled`);
      return o;
    });
    const win = winOf(s);
    const set = Object.getOwnPropertyDescriptor(win.HTMLOptionElement.prototype, "selected")?.set;
    scrollIntoView(s);
    focusEl(s);
    for (const o of opts) {
      const on = picked.includes(o);
      if (s.multiple || on) {
        if (set) set.call(o, on);
        else o.selected = on;
      }
    }
    s.dispatchEvent(new win.Event("input", { bubbles: true, composed: true }));
    s.dispatchEvent(new win.Event("change", { bubbles: true }));
    await sleep(0);
    return { selected: picked.map((o) => o.value) };
  }
  // ARIA widgets: click the matching option.
  const root = rootOf(ctx);
  const role = roleOf(el, root);
  if (role === "option" || role === "menuitem") {
    clickEl(el);
    await sleep(0);
    return { selected: [nameOf(el, "option")] };
  }
  let scope: Element | null = role === "listbox" ? el : null;
  if (!scope) {
    if (el.getAttribute("aria-expanded") !== "true") {
      scrollIntoView(el);
      clickEl(el);
    }
    const until = Date.now() + 2000;
    for (;;) {
      await sleep(30);
      const p = popupOf(el);
      if (p && visibleOptions(p).length) {
        scope = p;
        break;
      }
      if (visibleOptions(root).length) {
        scope = root;
        break;
      }
      if (Date.now() > until) throw new Error(`${what} didn't show any options after it was clicked`);
    }
  }
  const multi = scope.getAttribute("aria-multiselectable") === "true";
  const chosen: string[] = [];
  for (const v of multi ? values : values.slice(0, 1)) {
    const opts = visibleOptions(scope);
    const o = matchBy(opts, v, (o) => [nameOf(o, "option"), o.getAttribute("data-value") ?? "", collapse(o.textContent ?? "")]);
    if (!o) throw new Error(`${what} has no option ${JSON.stringify(v)}; it has: ${opts.map((o) => JSON.stringify(cut(nameOf(o, "option"), 60))).join(", ") || "none shown"}`);
    if (isDisabled(o)) throw new Error(`option ${JSON.stringify(nameOf(o, "option"))} is disabled`);
    scrollIntoView(o);
    clickEl(o);
    chosen.push(nameOf(o, "option"));
    await sleep(0);
  }
  return { selected: chosen };
}

async function select(args: Args, ctx: PageOpContext) {
  const el = target(args, ctx);
  const raw = args.values ?? args.value;
  const values = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map(str);
  if (!values.length) throw new Error("pass values: the options to choose (their values or labels)");
  return doSelect(el, values, ctx);
}

// ---------- wait_for ----------

async function waitFor(args: Args, ctx: PageOpContext): Promise<string> {
  const root = rootOf(ctx);
  const want = collapse(str(args.text));
  const gone = collapse(str(args.textGone));
  const sel = str(args.selector).trim();
  const ms = Number(args.ms ?? args.time) || 0;
  if (ms > 0) await sleep(Math.min(ms, 30_000));
  if (!want && !gone && !sel) {
    if (ms > 0) return `waited ${Math.min(ms, 30_000)} ms`;
    throw new Error("pass text, textGone, selector or ms");
  }
  const timeout = clamp(Number(args.timeout) || 10_000, 50, 30_000);
  const what = [want && `text ${JSON.stringify(want)} to appear`, gone && `text ${JSON.stringify(gone)} to go`, sel && `selector ${JSON.stringify(sel)} to match`].filter(Boolean).join(" and ");
  const done = [want && `text ${JSON.stringify(want)} appeared`, gone && `text ${JSON.stringify(gone)} went`, sel && `selector ${JSON.stringify(sel)} matched`].filter(Boolean).join(" and ");
  const check = () => {
    if (sel && !query(root, sel)) return false;
    if (!want && !gone) return true;
    const t = collapse(visibleText(root));
    return (!want || t.includes(want)) && (!gone || !t.includes(gone));
  };
  const t0 = now();
  let wake: (() => void) | null = null;
  const win = winOf(root);
  const mo = typeof win.MutationObserver === "function" ? new win.MutationObserver(() => wake?.()) : null;
  mo?.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
  for (const d of sameOriginFrames(root)) mo?.observe(d.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  try {
    for (;;) {
      if (check()) return `${done} after ${Math.round(now() - t0 + ms)} ms`;
      if (now() - t0 > timeout) throw new Error(`timed out after ${timeout} ms waiting for ${what}`);
      await sleep(30);
      await new Promise<void>((r) => {
        const t = setTimeout(() => ((wake = null), r()), 100);
        wake = () => {
          clearTimeout(t);
          wake = null;
          r();
        };
      });
    }
  } finally {
    mo?.disconnect();
  }
}

// ---------- screenshot ----------

type DomToCanvas = (node: Node, options?: Record<string, unknown>) => Promise<HTMLCanvasElement>;

function allCanvases(el: Element): HTMLCanvasElement[] {
  const out = Array.from(el.querySelectorAll("canvas"));
  for (const d of sameOriginFrames(el)) if (d.body) out.push(...allCanvases(d.body));
  return out;
}

const blankCache = new Map<string, string[]>();
/** PNGs of an all-transparent and an all-black canvas of this size (what a cleared WebGL buffer reads as). */
function blanks(c: HTMLCanvasElement): string[] {
  const key = `${c.width}x${c.height}`;
  let b = blankCache.get(key);
  if (!b) {
    b = [];
    try {
      const t = c.ownerDocument.createElement("canvas");
      t.width = c.width;
      t.height = c.height;
      b.push(t.toDataURL("image/png"));
      const g = t.getContext("2d");
      if (g) {
        g.fillStyle = "#000";
        g.fillRect(0, 0, t.width, t.height);
        b.push(t.toDataURL("image/png"));
      }
    } catch {
      /* no canvas support */
    }
    if (blankCache.size > 16) blankCache.clear();
    blankCache.set(key, b);
  }
  return b;
}

/**
 * Read each canvas inside a requestAnimationFrame callback of its own window (so after the
 * page's render loop, before compositing clears a WebGL buffer). If it reads blank (an idle
 * render-on-demand viewer), dispatch `omega:render` on it (pages may listen and redraw), then
 * nudge its container's width by a pixel for a frame so a ResizeObserver-driven renderer draws.
 * What's read becomes the canvas's own `toDataURL` until the shot is done (modern-screenshot
 * calls it when cloning). Returns the undo.
 */
async function freezeCanvases(el: Element): Promise<() => void> {
  const pending = new Set(allCanvases(el).filter((c) => c.width > 0 && c.height > 0 && visibility(c)[0] === "show"));
  const grabbed = new Map<HTMLCanvasElement, string>();
  const nudged: [HTMLElement, string][] = [];
  const grab = (win: Win) => {
    for (const c of pending) {
      if (winOf(c) !== win) continue;
      let url: string;
      try {
        url = c.toDataURL("image/png");
      } catch {
        pending.delete(c); // tainted
        continue;
      }
      if (url.length > 32 && !blanks(c).includes(url)) {
        grabbed.set(c, url);
        pending.delete(c);
      }
    }
  };
  const unNudge = () => {
    for (const [host, w] of nudged.splice(0)) host.style.width = w;
  };
  try {
    for (let step = 0; step < 6 && pending.size; step++) {
      if (step === 1) for (const c of pending) c.dispatchEvent(new (winOf(c).CustomEvent)("omega:render", { bubbles: true }));
      if (step === 3)
        for (const c of pending) {
          const host = c.parentElement;
          if (host && host.clientWidth > 2) {
            nudged.push([host, host.style.width]);
            host.style.width = `${host.clientWidth - 1}px`;
          }
        }
      if (step === 5) unNudge();
      const wins = new Set([...pending].map(winOf));
      await Promise.all([...wins].map((w) => nextFrame(w, () => grab(w))));
    }
  } finally {
    if (nudged.length) {
      unNudge();
      await nextFrame(winOf(el));
    }
  }
  for (const [c, url] of grabbed) {
    try {
      Object.defineProperty(c, "toDataURL", { configurable: true, writable: true, value: () => url });
    } catch {
      grabbed.delete(c);
    }
  }
  return () => {
    for (const c of grabbed.keys()) delete (c as unknown as Record<string, unknown>).toDataURL;
  };
}

function backgroundOf(el: Element): string | null {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const bg = styleOf(e)?.backgroundColor;
    if (bg && bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  const doc = el.ownerDocument;
  for (const e of [doc.body, doc.documentElement]) {
    const bg = e ? styleOf(e)?.backgroundColor : null;
    if (bg && bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  return null;
}

/** Draw each same-origin iframe in `el` over its box in `out` (modern-screenshot doesn't lay them out). */
async function drawFrames(shoot: DomToCanvas, out: HTMLCanvasElement, el: Element, scale: number) {
  const frames = Array.from(el.querySelectorAll("iframe")).filter((f) => frameDoc(f)?.body && visibility(f)[0] === "show");
  if (!frames.length) return;
  const g = out.getContext("2d");
  if (!g) return;
  const base = el.getBoundingClientRect();
  for (const f of frames) {
    const d = frameDoc(f)!;
    const w = f.clientWidth;
    const h = f.clientHeight;
    if (!w || !h) continue;
    try {
      const body = d.body;
      const shot = await shoot(body, { scale, backgroundColor: backgroundOf(body), width: w, height: Math.max(h, body.scrollHeight), timeout: 10_000 });
      await drawFrames(shoot, shot, body, scale);
      const r = f.getBoundingClientRect();
      const sx = (d.defaultView?.scrollX ?? 0) * scale;
      const sy = (d.defaultView?.scrollY ?? 0) * scale;
      const dx = (r.left - base.left + f.clientLeft) * scale;
      const dy = (r.top - base.top + f.clientTop) * scale;
      g.drawImage(shot, sx, sy, w * scale, h * scale, dx, dy, w * scale, h * scale);
    } catch {
      /* leave what the main shot drew there */
    }
  }
}

async function screenshot(args: Args, ctx: PageOpContext) {
  const root = rootOf(ctx);
  const sel = str(args.selector).trim();
  const el = sel ? query(root, sel) : root;
  if (!el) throw new Error(`nothing on the page matches the selector ${JSON.stringify(sel)}`);
  const scale = clamp(Number(args.scale) || 1, 0.25, 3);
  const { domToCanvas } = await import("modern-screenshot");
  const shoot = domToCanvas as unknown as DomToCanvas;
  const settled = settleTransitions(el.ownerDocument);
  const undo = await freezeCanvases(el);
  try {
    const canvas = await shoot(el, { scale, backgroundColor: backgroundOf(el), timeout: 10_000 });
    await drawFrames(shoot, canvas, el, scale);
    const url = canvas.toDataURL("image/png");
    return { png: url.slice(url.indexOf(",") + 1), width: canvas.width, height: canvas.height };
  } finally {
    undo();
    settled();
  }
}

/**
 * Finish every CSS transition for the picture. A window that isn't drawing (covered, minimized,
 * the screen locked: when agents take screenshots) never advances them, so computed styles stay
 * where a change started: the site picked a minute ago still looks unpicked. With transitions
 * off, styles compute to their end values; turning them back on changes nothing visible.
 */
export function settleTransitions(doc: Document): () => void {
  const style = doc.createElement("style");
  style.setAttribute("data-omega-screenshot", "");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  (doc.head ?? doc.documentElement).appendChild(style);
  void doc.documentElement.getBoundingClientRect(); // restyle now
  return () => style.remove();
}

// ---------- register ----------

export function registerDomOps(register: typeof registerPageOp) {
  register("snapshot", snapshot);
  register("text", text);
  register("click", click);
  register("type", type);
  register("press", press);
  register("scroll", scroll);
  register("select", select);
  register("wait_for", waitFor);
  register("screenshot", screenshot);
}

/** For tests. */
export const _internal = { visibleText, parseKey, roleOf, nameOf };
