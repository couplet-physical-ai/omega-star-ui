// The words on a row: who its hidden state is for ("Hidden for Manufacturing & Supply Chain", "Shown for everyone",
// "Hidden for Collin"), or that the person changed it themselves. Plain words; "overlay" only in tooltips.
import type { Overlay } from "../../types";
import type { AdminAudience, DirectoryPerson } from "../types";
import { sourceStep, type Step } from "./model";

export type Tone = "hidden" | "shown" | "own" | "default";

export interface Badge {
  text: string;
  tone: Tone;
  /** People can't show it again themselves (a locked overlay hid it). */
  locked: boolean;
  /** The tooltip: which overlay, for admins who want the detail. */
  title: string;
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

/** Who an overlay is for, as a badge ends: "everyone", a department, a first name, or the overlay's own name. */
export function audienceName(o: Overlay, entries: readonly AdminAudience[], people: readonly DirectoryPerson[]): string {
  if (o.scope === "org") return "everyone";
  const e = entries.find((x) => x.overlay.slug === o.slug);
  if (e?.kind === "department") return e.key;
  if (e?.kind === "person") {
    const p = people.find((x) => x.email.toLowerCase() === e.key.toLowerCase());
    return firstName(p?.name ?? o.name ?? e.key);
  }
  return o.name || o.slug;
}

export interface BadgeContext {
  steps: readonly Step[];
  entries: readonly AdminAudience[];
  people: readonly DirectoryPerson[];
}

/** The badge for the address that decides a row, or null when nothing changed it (shown by default). */
export function badgeFor(ctx: BadgeContext, address: string, hidden: boolean): Badge | null {
  const at = sourceStep(ctx.steps, address);
  const o = ctx.steps[at]?.overlay ?? null;
  if (!o) return hidden ? { text: "Hidden by default", tone: "default", locked: false, title: "Hidden in Omega Star's built-in layout" } : null;
  const who = audienceName(o, ctx.entries, ctx.people);
  const text = `${hidden ? "Hidden" : "Shown"} for ${who}`;
  const locked = hidden && o.locked === true;
  return { text, tone: hidden ? "hidden" : "shown", locked, title: `From the “${o.name || o.slug}” layout (${o.slug})` };
}

/** A person's own Customize change, found where their real layout differs from the admin layers. */
export function ownBadge(name: string, hidden: boolean): Badge {
  const who = firstName(name);
  return { text: `${who} ${hidden ? "hid" : "showed"} this`, tone: "own", locked: false, title: `${who}'s own layout (Customize)` };
}
