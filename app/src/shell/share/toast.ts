// A quiet toast for "Link copied" and the link itself: bottom centre, never takes focus, fades on its own.

import "./share.css";

export const TOAST_MS = 2400;
let current: { el: HTMLElement; timer: number } | null = null;

export function showLinkToast(title: string, detail?: string) {
  if (typeof document === "undefined") return;
  if (current) {
    clearTimeout(current.timer);
    current.el.remove();
  }
  const el = document.createElement("div");
  el.className = "link-toast";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  const b = document.createElement("b");
  b.textContent = title;
  el.append(b);
  if (detail) {
    const s = document.createElement("span");
    s.textContent = detail;
    el.append(s);
  }
  document.body.append(el);
  const timer = window.setTimeout(() => {
    el.classList.add("out");
    window.setTimeout(() => el.remove(), 260);
    if (current?.el === el) current = null;
  }, TOAST_MS);
  current = { el, timer };
}
