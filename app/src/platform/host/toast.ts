// Plugin toasts, drawn with the shell's `.toast` look (shell/palette.css): bottom centre, a tone dot, one
// optional action. Imperative like shell/share/toast.ts, so any code can call it without a React root.
import type { ToastOptions } from "@exowatt/omegastar-sdk";

export const TOAST_MS = 4000;
/** Toasts with an action, or bad news, stay long enough to act on (like the Undo note). */
export const TOAST_LONG_MS = 6000;
const DOT: Record<string, string> = { good: "var(--ok)", bad: "var(--bad)" };

let current: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;

export function dismissToast() {
  if (!current) return;
  clearTimeout(current.timer);
  current.el.remove();
  current = null;
}

function button(label: string, run: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.addEventListener("click", () => {
    dismissToast();
    run();
  });
  return b;
}

export function showToast(text: string, opts: ToastOptions = {}) {
  if (typeof document === "undefined") return;
  dismissToast();
  const el = document.createElement("div");
  el.className = "toast platform-toast";
  el.setAttribute("role", opts.tone === "bad" ? "alert" : "status");
  el.dataset.tone = opts.tone ?? "neutral";
  const dot = DOT[opts.tone ?? ""];
  if (dot) {
    const d = document.createElement("span");
    d.className = "toast-dot";
    d.setAttribute("aria-hidden", "true");
    d.style.background = dot;
    el.append(d);
  }
  const t = document.createElement("span");
  t.className = "toast-text";
  t.textContent = text;
  el.append(t);
  if (opts.action) el.append(button(opts.action.label, opts.action.run));
  document.body.append(el);
  const timer = setTimeout(() => current?.el === el && dismissToast(), opts.action || opts.tone === "bad" ? TOAST_LONG_MS : TOAST_MS);
  current = { el, timer };
}
