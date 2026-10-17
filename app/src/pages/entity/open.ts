// Opening a record: show its tab when this space already has one (back at its top), else open a new os.entity tab.

import { omega, type PageRef, type Session } from "../../omega";
import { mirroredTitle } from "./frame/title";
import type { EntityType } from "./kinds";
import { askTop } from "./pinTop";

export const entityPage = (type: EntityType, id: string): PageRef => ({ kind: "os.entity", params: { type, id } });

/** The id of a tab in `spaceId` showing this record, if any. */
export function findEntityTab(s: Session, spaceId: string, type: string, id: string): string | null {
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp) return null;
  for (const t of [...sp.pinned, ...sp.tabs]) {
    const p = s.tabsById[t]?.page;
    if (p?.kind === "os.entity" && p.params?.type === type && p.params?.id === id) return t;
  }
  return null;
}

/**
 * From the palette (no parent): reuse a tab of this record in the active space, or open one titled by
 * its human name when the mirror has it (else `title`, which the page replaces once the record loads).
 */
export async function openRecord(s: Session, type: EntityType, id: string, title?: string) {
  const existing = findEntityTab(s, s.activeSpace, type, id);
  if (existing) {
    askTop(existing);
    return omega.call("tab_select", { id: existing });
  }
  return omega.call("tab_open", { page: entityPage(type, id), space: s.activeSpace, title: mirroredTitle(type, id) || title || undefined });
}

/** From a page: reuse a tab of this record in the page's space, else `open` (a child tab). */
export async function openFromPage(spaceId: string, type: EntityType, id: string, open: (p: PageRef) => void) {
  try {
    const existing = findEntityTab(await omega.session(), spaceId, type, id);
    if (existing) {
      askTop(existing);
      return void (await omega.call("tab_select", { id: existing }));
    }
  } catch {
    // fall through: a new tab is always fine
  }
  open(entityPage(type, id));
}
