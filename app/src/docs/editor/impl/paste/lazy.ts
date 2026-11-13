// The paste kit (clean.ts, marked, DOMPurify) loads on first editor focus, so paste and insertContent find it ready.
type Kit = typeof import("./kit");

let mod: Kit | null = null;
let pending: Promise<Kit> | null = null;

export const kitReady = (): Kit | null => mod;

export function loadKit(): Promise<Kit> {
  pending ??= import("./kit").then((m) => (mod = m));
  return pending;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Pasted/dropped HTML before the kit arrives: its text only (inert parse, nothing kept but characters). */
export function htmlAsText(html: string): string {
  const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  return text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("");
}
