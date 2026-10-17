// The one identity the shell shows: whoever is signed in to Omegastar (its Exowatt Google SSO,
// the app's gate). Omegastar has no pictures (its people rows are copied from Bingo without
// them), so Bingo's is used: Rust connects Bingo from the Omegastar sign-in on its own (no window,
// no second sign-in) and reads that same email's person; until then (or offline the first time)
// the avatar is initials on one fixed colour. "Open Bingo profile" goes to the person's Bingo
// page: from the connected Bingo profile, else the mirrored people row's bingo_id, else Bingo's
// directory searched by email.

import { useMemo } from "react";
import { useOsStatus, useRow, type OsStatus, type Person } from "../../omega/data";
import { BINGO_URL, type AccountStatus } from "./api";
import { useAccount } from "./state";

export interface Identity {
  /** Signed in to Omegastar. */
  signedIn: boolean;
  name: string | null;
  email: string | null;
  /** From Bingo, only when it is connected for this same email. */
  picture: string | null;
  /** The person's Bingo page (or Bingo's directory searched by their email). */
  profileUrl: string | null;
  /** Bingo is connected on this computer for this same person. */
  bingoLinked: boolean;
  /** The name is a real one (Omegastar's or the people row's), not the email's first half. */
  named: boolean;
  status: OsStatus;
}

const norm = (e: string | null | undefined) => (e ?? "").trim().toLowerCase();

export const sameEmail = (a: string | null | undefined, b: string | null | undefined) => !!norm(a) && norm(a) === norm(b);

/** The identity from Omegastar's status, its mirrored people row and Bingo's (optional) profile. */
export function identityOf(status: OsStatus, person: Person | null, bingo: AccountStatus): Identity {
  const acct = status.signedIn ? status.account : null;
  if (!acct) return { signedIn: false, name: null, email: null, picture: null, profileUrl: null, bingoLinked: false, named: false, status };
  const email = acct.email || person?.email || null;
  const name = person?.name || acct.name || (email ? email.split("@")[0] : null);
  const bingoLinked = bingo.signedIn && sameEmail(bingo.email, email);
  const base = (bingo.bingoUrl || BINGO_URL).replace(/\/+$/, "");
  const profileUrl =
    (bingoLinked && bingo.profileUrl) ||
    (person?.bingo_id ? `${base}/people/${encodeURIComponent(person.bingo_id)}` : email ? `${base}/?q=${encodeURIComponent(email)}` : null);
  return { signedIn: true, name, email, picture: bingoLinked ? bingo.picture : null, profileUrl, bingoLinked, named: !!(person?.name || acct.name), status };
}

export function useIdentity(): Identity {
  const status = useOsStatus();
  const bingo = useAccount();
  const person = useRow("people", status.signedIn ? status.account?.personId : null);
  return useMemo(() => identityOf(status, person, bingo), [status, person, bingo]);
}
