// The sidebar's two modes, Apps and Docs. The mode is never stored: it is Docs exactly when the page in
// front is one of Docs' views (a docs.* kind). Docs remembers its last view, so clicking Docs goes back there.

import type { Op, OpArgs, PageRef, Session, Tab } from "../omega";
import { activeSpace } from "./session";
import { personKey } from "./docsHost";

export type SidebarMode = "apps" | "docs";

/** The Docs row of the layout (catalog/spaces.json `global`): admins hide Docs per audience by hiding it. */
export const DOCS_ROW = "docs.home";

export const isDocsKind = (kind: string | undefined): boolean => !!kind && kind.startsWith("docs.");
/** A Docs view that is never a row of its own (only docs.home is, as the switch). */
export const isDocsView = (kind: string | undefined): boolean => isDocsKind(kind) && kind !== DOCS_ROW;

/** The tab in front of the active space, if any. */
export function frontTab(session: Session): Tab | null {
  const sp = activeSpace(session);
  return sp.activeTab ? session.tabsById[sp.activeTab] ?? null : null;
}

export const sidebarMode = (session: Session): SidebarMode => (isDocsKind(frontTab(session)?.page.kind) ? "docs" : "apps");

/** Per person: another person on this computer never learns which page the last one had in front. */
const LAST_KEY = "omega-star.docs.last.v2.";
/** v1 was one value for whoever used the computer: removed on first use. */
const SHARED_V1 = "omega-star.docs.last.v1";
let last: { key: string; view: PageRef | null } | undefined;

function store(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    localStorage.removeItem(SHARED_V1);
    return localStorage;
  } catch {
    return null;
  }
}

const strings = (o: unknown): Record<string, string> | undefined => {
  if (!o || typeof o !== "object") return undefined;
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;
  return Object.keys(out).length ? out : undefined;
};

/** This person's Docs view in front most recently (survives restarts); null before Docs or while nobody is known. */
export function lastDocsView(): PageRef | null {
  const key = personKey(LAST_KEY);
  if (!key) return null;
  if (last?.key === key) return last.view;
  let view: PageRef | null = null;
  try {
    const raw = JSON.parse(store()?.getItem(key) ?? "null") as { kind?: unknown; params?: unknown } | null;
    view = raw && typeof raw.kind === "string" && isDocsKind(raw.kind) ? { kind: raw.kind, ...(strings(raw.params) ? { params: strings(raw.params) } : {}) } : null;
  } catch {
    view = null;
  }
  last = { key, view };
  return view;
}

/** Remember the Docs view in front (called whenever one is); nothing while nobody is known. */
export function rememberDocsView(page: PageRef) {
  const key = personKey(LAST_KEY);
  if (!isDocsKind(page.kind) || !key) return;
  const params = strings(page.params);
  const next: PageRef = params ? { kind: page.kind, params } : { kind: page.kind };
  const prev = lastDocsView();
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  last = { key, view: next };
  try {
    store()?.setItem(key, JSON.stringify(next));
  } catch {
    /* storage off: memory only */
  }
}

/** Tests: forget the remembered view. */
export function resetDocsMode() {
  const key = last?.key ?? personKey(LAST_KEY);
  last = undefined;
  try {
    if (key) store()?.removeItem(key);
  } catch {
    /* nothing to forget */
  }
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

const sameParams = (a: Record<string, string> | undefined, b: Record<string, string> | undefined) =>
  JSON.stringify(strings(a) ?? {}) === JSON.stringify(strings(b) ?? {});

/** Docs: the view you left (that exact tab when this space has it), else Docs home. */
export function openDocs(session: Session, call: Call): Promise<unknown> {
  const sp = activeSpace(session);
  const view = lastDocsView() ?? { kind: DOCS_ROW };
  const exact = sp.tabs.find((id) => {
    const p = session.tabsById[id]?.page;
    return !!p && p.kind === view.kind && sameParams(p.params, view.params);
  });
  if (exact) return call("tab_select", { id: exact });
  return call("tab_open", { page: view, space: sp.id });
}

const seen = (t: Tab | undefined) => (t ? Date.parse(t.lastSeen) || 0 : 0);

/** Apps: the page you were on before Docs (the space's most recently seen other tab), else its Dashboard. */
export function openApps(session: Session, call: Call, dashboard: () => Promise<unknown>): Promise<unknown> {
  const sp = activeSpace(session);
  const back = [...sp.pinned, ...sp.tabs]
    .map((id) => session.tabsById[id])
    .filter((t) => t && !isDocsKind(t.page.kind))
    .sort((a, b) => seen(b) - seen(a))[0];
  return back ? call("tab_select", { id: back.id }) : dashboard();
}
