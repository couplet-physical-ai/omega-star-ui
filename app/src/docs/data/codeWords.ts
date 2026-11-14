// Server refusals that need our words wherever they come back (API.md §15): one table, Object.hasOwn so a code can
// never pick up an Object.prototype member. Everything else keeps the caller's fallback.

import { asConnectError } from "../../omega/connect";

/** Why a page over the server's read limits (Page.cut, 409 docs_page_cut) can't be copied, versioned or templated. */
export const CUT_WHY = "This page is larger than Docs can read whole";

const CODE_WORDS: Readonly<Record<string, string>> = {
  docs_page_cut: `${CUT_WHY}, so that can't be done with it. Nothing was changed.`,
  docs_tree_too_deep: "That would put pages deeper than Docs allows. Choose a place higher up. Nothing was changed.",
  docs_move_cycle: "A page can't go inside one of its own pages.",
  docs_not_author: "Only the person who wrote this can change it.",
  docs_person_required: "This needs a person's sign-in; an agent's key can't do it.",
};

/** Our words for a known refusal code, else null. */
export function codeWords(e: unknown): string | null {
  const code = asConnectError(e).code;
  return Object.hasOwn(CODE_WORDS, code) ? CODE_WORDS[code] : null;
}

/** Our words for a known code, else the server's message (or `fallback`). */
export const sayError = (e: unknown, fallback: string): string => codeWords(e) ?? (asConnectError(e).message || fallback);
