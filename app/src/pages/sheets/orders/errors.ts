// A failed Omegastar call in people's words (what happened, what to do), with the technical
// detail (status · code · message) kept for a "Details" disclosure.

import { toOsError } from "../../../omega/data";

export interface ErrorWords {
  /** One sentence for people. */
  text: string;
  /** "409 · conflict · purchase order po-3 is closed" */
  detail: string;
  /** Signing in again would help (401 / 403). */
  auth: boolean;
}

const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function errorWords(e: unknown): ErrorWords {
  const x = toOsError(e);
  const detail = [x.status ? String(x.status) : "", x.code ?? "", x.message].filter(Boolean).join(" · ");
  const msg = x.message && !/^\{/.test(x.message) ? end(cap(x.message)) : "";
  const auth = x.status === 401 || x.status === 403;
  let text: string;
  if (x.status === 401) text = "Your Omega Star sign-in has expired. Sign in again and retry.";
  else if (x.status === 403) text = "Your Omega Star account isn't allowed to do this.";
  else if (x.status === 404) text = "Omega Star doesn't have this record any more. It may have been deleted.";
  else if (x.status === 409) text = msg ? `Someone changed it first: ${msg}` : "Someone changed it first. Refresh and try again.";
  else if (x.status === 400 || x.status === 422) text = msg || "Omega Star didn't accept that.";
  else if (x.status >= 500) text = "Omega Star had a problem answering. Try again in a minute.";
  else if (x.status === 0 && /fetch|network|timed? ?out|offline/i.test(x.message)) text = "Omega Star didn't answer. Check your connection and try again.";
  else text = msg || "Something went wrong.";
  return { text, detail, auth };
}
