// DOM side of replay / present: tag each card with a stable data-present-card (so a recorder can
// crop it), show only the focused cards in present mode, and pulse what an instant change touched.
// Tagging by the sections' own aria-labels keeps the entity components untouched.

const CARDS: [selector: string, name: string][] = [
  [".ent-head", "header"],
  [".ent-eyebrow .pill", "pill"],
  ['section[aria-label="Lifecycle"]', "rail"],
  ['section[aria-label="Built from"]', "builtfrom"],
  ['section[aria-label="Installed"]', "installed"],
  ['section[aria-label="Commissioning"]', "commissioning"],
  ['section[aria-label="Timeline"]', "timeline"],
  ['section[aria-label="Lots"]', "lots"],
];

const setAttr = (el: Element, k: string, v: string | null) => {
  if (el.getAttribute(k) === v) return;
  if (v === null) el.removeAttribute(k);
  else el.setAttribute(k, v);
};

/** Stamp data-present-card on every known card under `root`. */
export function tagCards(root: ParentNode) {
  for (const [sel, name] of CARDS) root.querySelectorAll(sel).forEach((el) => setAttr(el, "data-present-card", name));
}

/** Present mode: mark the focused cards (all tagged ones when `focus` is empty) and order them as listed. */
export function applyFocus(root: ParentNode, focus: readonly string[]) {
  root.querySelectorAll(".ent-main > *").forEach((el) => {
    const card = el.getAttribute("data-present-card");
    const at = card ? focus.indexOf(card) : -1;
    const on = !!card && (!focus.length || at >= 0);
    setAttr(el, "data-present-on", on ? "" : null);
    const order = on && at >= 0 ? String(at) : "";
    if ((el as HTMLElement).style.order !== order) (el as HTMLElement).style.order = order;
  });
}

/** What a change pulses: the nearest of these around a changed text or attribute. */
const PULSE = ".pill, .ent-count, .ent-stage, td, .ent-event-title, .ent-tl-n, .ent-stat-v";
/** Elements that slide in when they appear. */
const ENTER = "tr, li.ent-event, section.ent-section, .pill, .ent-ems-on";

/** Restart a CSS animation class on `el`. */
export function flash(el: Element, cls: string) {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
}

const ignored = (n: Node | null) => !!(n instanceof Element ? n : n?.parentElement)?.closest("[data-replay-ignore]");

function onAdded(n: Node) {
  if (n instanceof Element) {
    if (n.matches(ENTER)) return flash(n, "omega-enter");
    const inner = n.querySelector(ENTER);
    if (inner) return flash(n, "omega-enter");
  }
  const host = (n instanceof Element ? n : n.parentElement)?.closest(PULSE);
  if (host) flash(host, "omega-pulse");
}

/** Pulse / slide in whatever one batch of mutations changed. */
export function pulseMutations(list: readonly MutationRecord[]) {
  const done = new Set<Node>();
  for (const m of list) {
    if (ignored(m.target)) continue;
    if (m.type === "childList") {
      m.addedNodes.forEach((n) => !done.has(n) && (done.add(n), onAdded(n)));
      continue;
    }
    const el = (m.target instanceof Element ? m.target : m.target.parentElement)?.closest(PULSE);
    if (el && !done.has(el)) done.add(el), flash(el, "omega-pulse");
  }
}

export interface Watch {
  /** Pulse changes for the next `ms` (called when the instant moves). */
  arm(ms: number): void;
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
  const sync = () => {
    tagCards(root);
    if (opts.present) applyFocus(root, opts.focus);
  };
  sync();
  const obs = new MutationObserver((list) => {
    sync();
    if (performance.now() <= until) pulseMutations(list.filter(relevant));
  });
  obs.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ["class", "data-state", "data-current"] });
  return { arm: (ms) => void (until = performance.now() + ms), stop: () => obs.disconnect() };
}
