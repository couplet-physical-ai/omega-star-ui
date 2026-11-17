// The sidebar's two modes, Apps and Docs. The mode is never stored: it is Docs exactly when the page in
// front is one of Docs' views (a docs.* kind). Picking Docs goes back to its latest tab, else your personal space.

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

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

// The remembered view (./docsLast.ts) loads when Docs is picked or in front, never on the first load.
const last = () => import("./docsLast");
/** Per person: another person on this computer never learns which page the last one had in front. */
export const lastKey = () => personKey("omega-star.docs.last.v2.");

/** How long picking Docs waits for /me to name your personal space before it opens Docs home instead. */
export const PERSONAL_WAIT_MS = 1_500;
// Docs' column chunk (about to show anyway) answers from its /me: in memory once read, else read now.
const readPersonal = () => import("../docs/shell/DocsSidebar").then((m) => m.personalSpaceKey(PERSONAL_WAIT_MS));

/** Docs: this space's most recent Docs tab (you keep your place), else your personal space, else Docs home. */
export async function openDocs(session: Session, call: Call, personal: () => Promise<string | null> = readPersonal): Promise<unknown> {
  const sp = activeSpace(session);
  const back = [...sp.pinned, ...sp.tabs]
    .map((id) => session.tabsById[id])
    .filter((t) => t && isDocsKind(t.page.kind))
    .sort((a, b) => seen(b) - seen(a))[0];
  if (back) return call("tab_select", { id: back.id });
  const key = await personal().catch(() => null);
  const page: PageRef = key ? { kind: "docs.space", params: { ds: key } } : { kind: DOCS_ROW };
  return call("tab_open", { page, space: sp.id });
}

/** Remember the Docs view in front (called whenever one is); nothing while nobody is known. */
export const rememberDocsView = (page: PageRef): void => void last().then((m) => m.rememberDocsView(lastKey(), page));

/** The kind of the Docs view a pick of Docs opens with no Docs tab: your personal space (to warm its code). */
export const lastDocsKind = (): Promise<string> => Promise.resolve("docs.space");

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
