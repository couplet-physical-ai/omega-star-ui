// DOM side of replay / present: tag each card with a stable data-present-card (so a recorder can
// crop it), show only the focused cards in present mode, and pulse what an instant change touched.
// The serial page's own cards carry data-present-card themselves (pages/entity/serial/PresentCard,
// LifecycleRail, SerialTimeline, ReplayLots); only the frame's header and status pill are found here,
// by the data-present hooks the frame stamps on them (pages/entity/frame/Header).

/** Frame-owned cards: [hook, name]. Never keyed on copy or aria-label text. */
const FRAME_CARDS: [hook: string, name: string][] = [
  ['[data-present="header"]', "header"],
  ['[data-present="status"]', "pill"],
];

/** Old names a recorder may still ask for, and the card they mean now. */
const ALIASES: Readonly<Record<string, string>> = { lifecycle: "rail", built: "builtfrom", tree: "builtfrom", trail: "timeline" };
/** A focus list in today's card names. */
export const focusNames = (focus: readonly string[]) => focus.map((f) => ALIASES[f] ?? f);

const setAttr = (el: Element, k: string, v: string | null) => {
  if (el.getAttribute(k) === v) return;
  if (v === null) el.removeAttribute(k);
  else el.setAttribute(k, v);
};

/** Stamp data-present-card on the frame's cards under `root` (the page's own cards carry theirs). */
export function tagCards(root: ParentNode) {
  for (const [hook, name] of FRAME_CARDS) root.querySelectorAll(hook).forEach((el) => setAttr(el, "data-present-card", name));
}

/** The card a top-level child of the page's main column is: its own name, else the one card it wraps. */
function cardOf(el: Element): string | null {
  const own = el.getAttribute("data-present-card");
  if (own) return own;
  const inner = el.querySelectorAll(":scope > [data-present-card]");
  return inner.length === 1 ? inner[0].getAttribute("data-present-card") : null;
}

/** Present mode: mark the focused cards (all named ones when `focus` is empty) and order them as listed. */
export function applyFocus(root: ParentNode, focus: readonly string[]) {
  const want = focusNames(focus);
  root.querySelectorAll(".ent-main > *").forEach((el) => {
    const card = cardOf(el);
    const at = card ? want.indexOf(card) : -1;
    const on = !!card && (!want.length || at >= 0);
    setAttr(el, "data-present-on", on ? "" : null);
    const order = on && at >= 0 ? String(at) : "";
    if ((el as HTMLElement).style.order !== order) (el as HTMLElement).style.order = order;
  });
}

/** What a change pulses: the nearest of these around a changed text or attribute. */
const PULSE = "[data-pulse], .pill, .ent-count, .h-count, .sr-g, td, .ent-event-title, .ent-tl-n, .ent-stat-v";
/** Elements that slide in when they appear. */
const ENTER = "tr, li.ent-event, section.ent-section, section.h-section, [data-present-card], .pill, .ent-ems-on";

/** Restart a CSS animation class on `el`. */
export function flash(el: Element, cls: string) {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
}

const ignored = (n: Node | null) => !!(n instanceof Element ? n : n?.parentElement)?.closest("[data-replay-ignore]");

/** The element an added node flashes, and how (null: nothing to show). */
function onAdded(n: Node): Element | null {
  if (n instanceof Element && (n.matches(ENTER) || n.querySelector(ENTER))) return flash(n, "omega-enter"), n;
  const host = (n instanceof Element ? n : n.parentElement)?.closest(PULSE);
  return host ? (flash(host, "omega-pulse"), host) : null;
}

/** Pulse / slide in whatever one batch of mutations changed; returns the elements flashed. */
export function pulseMutations(list: readonly MutationRecord[]): Element[] {
  const done = new Set<Node>();
  const out: Element[] = [];
  const add = (el: Element | null) => void (el && out.push(el));
  for (const m of list) {
    if (ignored(m.target)) continue;
    if (m.type === "childList") {
      m.addedNodes.forEach((n) => !done.has(n) && n.isConnected && (done.add(n), add(onAdded(n))));
      continue;
    }
    const el = (m.target instanceof Element ? m.target : m.target.parentElement)?.closest(PULSE);
    if (el && !done.has(el)) done.add(el), flash(el, "omega-pulse"), out.push(el);
  }
  return out;
}

/** The present-card names around flashed elements (the nearest card each). */
export function cardsOf(els: readonly Element[]): string[] {
  return els.map((el) => el.closest("[data-present-card]")?.getAttribute("data-present-card")).filter((c): c is string => !!c);
}

export interface Watch {
  /** Pulse changes for the next `ms` (called when the instant moves); clears `changed`. */
  arm(ms: number): void;
  /** Card names pulsed since the last arm, in order. */
  changed(): string[];
  stop(): void;
}

const OURS = /\bomega-(?:pulse|enter)\b/g;
const bare = (v: string | null) => (v ?? "").replace(OURS, "").replace(/\s+/g, " ").trim();

/** Drops the class flips our own flashes make (else a pulse would pulse itself forever). */
export function relevant(m: MutationRecord): boolean {
  if (m.type !== "attributes" || m.attributeName !== "class") return true;
  const el = m.target as Element;
  return el.matches(".pill") && bare(m.oldValue) !== bare(el.getAttribute("class"));
}

/** Keep cards tagged (and focused in present mode); pulse changes while armed. */
export function watch(root: HTMLElement, opts: { present: boolean; focus: readonly string[] }): Watch {
  let until = 0;
  const changed = new Set<string>();
  const sync = () => {
    tagCards(root);
    if (opts.present) applyFocus(root, opts.focus);
  };
  sync();
  const obs = new MutationObserver((list) => {
    sync();
    if (performance.now() <= until) cardsOf(pulseMutations(list.filter(relevant))).forEach((c) => changed.add(c));
  });
  obs.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ["class", "data-state", "data-current"] });
  const arm = (ms: number) => {
    changed.clear();
    until = performance.now() + ms;
  };
  return { arm, changed: () => [...changed], stop: () => obs.disconnect() };
}
