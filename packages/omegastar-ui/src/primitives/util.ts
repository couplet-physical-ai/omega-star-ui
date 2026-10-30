// Small helpers shared by the primitives: class joining, stable ids, and the focus trap behind Drawer/Dialog.
import { useEffect, useRef, type RefObject } from "react";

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
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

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
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, [root]);
}
