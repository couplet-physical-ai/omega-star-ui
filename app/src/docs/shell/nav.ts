// Where Docs links go: the page refs of Docs' views (tab params `ds` space key, `pg` page id, `a` anchor), their
// web addresses, and opening them from the sidebar (session + ops) or from a page (PageProps.open).

import type { Op, OpArgs, PageRef, Session } from "../../omega";
import { openNav } from "../../shell/nav";
import { personKey } from "../../shell/docsHost";

export type DocsKind = "docs.home" | "docs.space" | "docs.page" | "docs.search" | "docs.trash" | "docs.templates";

/** An anchor in a page: a heading (`h-<blockId>`) or any block (`b-<blockId>`). */
export const ANCHOR = /^[hb]-[A-Za-z0-9_-]{1,64}$/;

const p = (kind: DocsKind, params: Record<string, string | undefined | null>): PageRef => {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;
  return Object.keys(clean).length ? { kind, params: clean } : { kind };
};

export const docsRef = {
  home: () => p("docs.home", {}),
  space: (ds: string) => p("docs.space", { ds }),
  page: (ds: string, pg: string, anchor?: string | null) => p("docs.page", { ds, pg, a: anchor && ANCHOR.test(anchor) ? anchor : null }),
  search: (q?: string, ds?: string | null) => p("docs.search", { q, ds }),
  trash: (ds?: string | null) => p("docs.trash", { ds }),
  templates: (ds?: string | null) => p("docs.templates", { ds }),
};

const enc = encodeURIComponent;

/** The web app's address for a Docs view (relative to the app base), used for hrefs so ⌘/middle-click opens a tab. */
export function docsPath(ref: PageRef): string {
  const ps = ref.params ?? {};
  if (ref.kind === "docs.page" && ps.pg) return `docs/${enc(ps.ds || "_")}/${enc(ps.pg)}${ps.t ? `?t=${enc(ps.t)}` : ""}${ps.a ? `#${ps.a}` : ""}`;
  if (ref.kind === "docs.space" && ps.ds) return `docs/${enc(ps.ds)}`;
  if (ref.kind === "docs.home") return "docs";
  const q = new URLSearchParams(Object.entries(ps)).toString();
  return `p/${ref.kind}${q ? `?${q}` : ""}`;
}

/** The href for a Docs view in this window: the web app's address (the desktop app intercepts clicks anyway). */
export function docsHref(ref: PageRef): string {
  const base = (import.meta.env?.BASE_URL ?? "/").replace(/\/?$/, "/");
  return `${base}${docsPath(ref)}`;
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/** Open a Docs view in place (the space's one tab of that view moves to it), from shell code. */
export function goDocs(session: Session, call: Call, ref: PageRef): Promise<unknown> {
  return openNav(session, call, ref.kind, session.activeSpace, ref.params ?? {});
}

/** A plain left click without modifiers: handled in the app; anything else is the browser's (new tab, copy). */
export const isPlainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

// ---------- the space Docs is in ----------

/** Per person (another person on this computer never learns the last one's space); v1 was shared and goes. */
const SPACE_KEY = "omega-star.docs.space.v2.";
const SHARED_V1 = "omega-star.docs.space.v1";
let lastSpace: { key: string; space: string | null } | undefined;

function local(): Storage | null {
  try {
    localStorage.removeItem(SHARED_V1);
    return localStorage;
  } catch {
    return null;
  }
}

/** The doc space the sidebar shows when the page in front names none: this person's last one (survives restarts). */
export function lastDocsSpace(): string | null {
  const k = personKey(SPACE_KEY);
  if (!k) return null;
  if (lastSpace?.key === k) return lastSpace.space;
  let space: string | null = null;
  try {
    space = local()?.getItem(k) ?? null;
  } catch {
    space = null;
  }
  lastSpace = { key: k, space };
  return space;
}

export function rememberDocsSpace(key: string) {
  const k = personKey(SPACE_KEY);
  if (!key || key === "_" || !k || lastDocsSpace() === key) return;
  lastSpace = { key: k, space: key };
  try {
    local()?.setItem(k, key);
  } catch {
    /* memory only */
  }
}

/** The doc space a Docs view is about (its `ds`), else null. */
export const spaceOfRef = (ref: PageRef | null | undefined): string | null => {
  const ds = ref?.params?.ds;
  return ds && ds !== "_" ? ds : null;
};
