// The people picker: who can be invited to a canvas. The server only lists people who have signed in
// to Omegastar (an invite needs one); the picker drops whoever is already in or already invited.

import type { Invite, Member, Person } from "./api";

export interface PickerContext {
  meId: string | null;
  members: Member[];
  invites: Invite[];
}

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Whether a person is already on the canvas or has an invite waiting. */
export function alreadyIn(p: Person, c: PickerContext): boolean {
  const id = lower(p.person_id);
  const email = lower(p.email);
  if (id === lower(c.meId)) return true;
  if (c.members.some((m) => lower(m.user_id) === id || lower(m.email) === email)) return true;
  return c.invites.some((i) => i.status === "pending" && (lower(i.invitee?.id) === id || lower(i.email) === email));
}

/** Search results to offer: deduplicated by person, minus those already in, in the server's order. */
export function pickable(results: Person[], c: PickerContext): Person[] {
  const seen = new Set<string>();
  return results.filter((p) => {
    const id = lower(p.person_id);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return !alreadyIn(p, c);
  });
}

/** What to show under a name: title and department when Bingo knows them, else the email. */
export function subtitle(p: Person): string {
  const parts = [p.title, p.department].filter((x): x is string => !!x && !!x.trim());
  return parts.length ? parts.join(" · ") : p.email;
}

/** Initials for a missing photo. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

/** A query worth sending: at least two characters (the server matches names, emails and Bingo names). */
export const searchable = (q: string) => q.trim().length >= 2;
