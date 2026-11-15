// This person's last Docs view (survives restarts): what picking Docs goes back to. ./docsMode.ts loads it on use and
// passes the person's storage key; it imports nothing, so it shares no chunk with the first load.

import type { PageRef } from "../omega";

let last: { key: string; view: PageRef | null } | undefined;
const isDocs = (kind: string) => kind.startsWith("docs.");

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const strings = (o: unknown): Record<string, string> | undefined => {
  if (!o || typeof o !== "object") return undefined;
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;
  return Object.keys(out).length ? out : undefined;
};

export const sameParams = (a: Record<string, string> | undefined, b: Record<string, string> | undefined) =>
  JSON.stringify(strings(a) ?? {}) === JSON.stringify(strings(b) ?? {});

/** The person's Docs view in front most recently; null before Docs or while nobody is known (`key` null). */
export function lastDocsView(key: string | null): PageRef | null {
  if (!key) return null;
  if (last?.key === key) return last.view;
  let view: PageRef | null = null;
  try {
    const raw = JSON.parse(store()?.getItem(key) ?? "null") as { kind?: unknown; params?: unknown } | null;
    view = raw && typeof raw.kind === "string" && isDocs(raw.kind) ? { kind: raw.kind, ...(strings(raw.params) ? { params: strings(raw.params) } : {}) } : null;
  } catch {
    view = null;
  }
  last = { key, view };
  return view;
}

/** Remember the Docs view in front (called whenever one is); nothing while nobody is known. */
export function rememberDocsView(key: string | null, page: PageRef) {
  if (!isDocs(page.kind) || !key) return;
  const params = strings(page.params);
  const next: PageRef = params ? { kind: page.kind, params } : { kind: page.kind };
  const prev = lastDocsView(key);
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  last = { key, view: next };
  try {
    store()?.setItem(key, JSON.stringify(next));
  } catch {
    /* storage off: memory only */
  }
}

/** Tests: forget the remembered view. */
export function resetDocsMode(key: string | null) {
  const k = last?.key ?? key;
  last = undefined;
  try {
    if (k) store()?.removeItem(k);
  } catch {
    /* nothing to forget */
  }
}
