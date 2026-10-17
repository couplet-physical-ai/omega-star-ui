// Opening a change's record lands on the change: the entity tab gets `focus: "audit:<seq>"`, which its
// "What happened" section scrolls to and marks. A tab of that record already in the space is reused.

import { omega, type PageRef } from "../../omega";
import { entityPage, findEntityTab } from "../entity/open";
import type { EntityType } from "../entity/kinds";

export const focusOf = (seq: number) => `audit:${seq}`;

/** The PageRef a change opens: the record, focused on this change. */
export function focusedPage(type: EntityType, id: string, seq: number): PageRef {
  const p = entityPage(type, id);
  return { ...p, params: { ...(p.params ?? {}), focus: focusOf(seq) } };
}

/** Show the record's tab in `spaceId` focused on change `seq` (reusing an open one), else `open` a child tab. */
export async function openChange(spaceId: string, type: EntityType, id: string, seq: number, open: (p: PageRef) => void) {
  try {
    const existing = findEntityTab(await omega.session(), spaceId, type, id);
    if (existing) {
      await omega.call("tab_update", { id: existing, params: { focus: focusOf(seq) } });
      return void (await omega.call("tab_select", { id: existing }));
    }
  } catch {
    // fall through: a new tab is always fine
  }
  open(focusedPage(type, id, seq));
}
