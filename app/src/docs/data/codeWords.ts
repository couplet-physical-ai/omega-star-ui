// Server refusals that need our words wherever they come back (API.md §15): one table, Object.hasOwn so a code can
// never pick up an Object.prototype member. Everything else keeps the caller's fallback.

import { asConnectError } from "../../omega/connect";

/** Why a page over the server's read limits (Page.cut, 409 docs_page_cut) can't be copied, versioned or templated. */
export const CUT_WHY = "This page is larger than Docs can read whole";

const CODE_WORDS: Readonly<Record<string, string>> = {
  docs_page_cut: `${CUT_WHY}, so that can't be done with it. Nothing was changed.`,
  docs_tree_too_deep: "That would put pages deeper than Docs allows. Choose a place higher up. Nothing was changed.",
  docs_move_cycle: "A page can't go inside one of its own pages.",
  docs_move_widens: "Moving it there would let more people see it, and only an admin of the page can do that. Nothing was changed.",
  docs_not_author: "Only the person who wrote this can change it.",
  docs_person_required: "This needs a person's sign-in; an agent's key can't do it.",
  // The editor's own words for its cap (docs-editor f07386b1), for a client older than the cap reaching the server's.
  table_too_large: "Tables can have up to 20,000 cells, so nothing was changed.",
};

/** Our words for a known refusal code, else null. */
export function codeWords(e: unknown): string | null {
  const code = asConnectError(e).code;
  return Object.hasOwn(CODE_WORDS, code) ? CODE_WORDS[code] : null;
}

/** Our words for a known code, else the server's message (or `fallback`). */
export const sayError = (e: unknown, fallback: string): string => codeWords(e) ?? (asConnectError(e).message || fallback);

/** A move refused for widening (403/409 docs_move_widens): whether you may go ahead (page admin) and the count. */
export interface MoveRefusal {
  canWiden: boolean;
  more?: number;
}

export function moveRefusal(e: unknown): MoveRefusal | null {
  const x = asConnectError(e);
  if (x.code !== "docs_move_widens") return null;
  const b = (x.body ?? {}) as { can_widen?: unknown; more?: unknown; error?: { can_widen?: unknown; more?: unknown } };
  const more = b.more ?? b.error?.more;
  return { canWiden: x.status === 409 || (b.can_widen ?? b.error?.can_widen) === true, ...(typeof more === "number" ? { more } : {}) };
}

/** "Moving here lets 3 more people see this page." (no count: "more people"). */
export const movesMore = (more?: number) =>
  `Moving here lets ${more === undefined ? "more people" : more === 1 ? "1 more person" : `${more.toLocaleString("en-US")} more people`} see this page.`;

/** Said to someone who isn't a page admin, with no move offered. */
export const ONLY_ADMIN_MOVES = "Moving it there would let more people see it, so only an admin of the page can move it there. Pick a place whose readers can already see it, or ask an admin of the page.";
