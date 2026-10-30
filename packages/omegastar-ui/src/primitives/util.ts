// Small helpers shared by the primitives: class joining, stable ids, and the focus trap behind Drawer/Dialog.
import { createContext, useEffect, useRef, type RefObject } from "react";

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(" ");

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute("inert") && el.getAttribute("aria-hidden") !== "true");
}

/** Tab / Shift+Tab wrap inside `root`. */
function wrapTab(e: KeyboardEvent, root: HTMLElement) {
  const els = focusables(root);
  if (!els.length) return void e.preventDefault();
  const first = els[0];
  const last = els[els.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !root.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !root.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

/** Open traps, innermost last. */
const traps: HTMLElement[] = [];
const isStray = () => !document.activeElement || document.activeElement === document.body;
const isShown = (el: HTMLElement) => (el as { checkVisibility?: () => boolean }).checkVisibility?.() !== false;

/** Where modals portal: undefined = document.body; null = a PortalHost not mounted yet (render nothing). */
export const PortalTarget = createContext<HTMLElement | null | undefined>(undefined);

/**
 * While mounted: focus moves into `root` (its `[data-autofocus]`, else its first control, else itself), Tab is
 * trapped inside, Escape calls `onEscape`, and on unmount focus returns to what had it before.
 */
export function useFocusTrap(root: RefObject<HTMLElement | null>, onEscape: () => void): void {
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    const target = el.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(el)[0] ?? el;
    target.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        esc.current();
      } else if (e.key === "Tab") wrapTab(e, el);
    };
    // A control that disables or unmounts drops focus to <body>; the topmost trap still answers its keys.
    const stray = (e: KeyboardEvent) => isStray() && traps[traps.length - 1] === el && isShown(el) && onKey(e);
    traps.push(el);
    el.addEventListener("keydown", onKey);
    document.addEventListener("keydown", stray);
    return () => {
      traps.splice(traps.indexOf(el), 1);
      document.removeEventListener("keydown", stray);
      el.removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, [root]);
}
