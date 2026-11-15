// A web sign-out's Docs part (docs/data/signOut.ts, loaded only when asked): what the dialog says, then what goes.
// Nothing on desktop, nothing while nobody is known.

import { docsOwner } from "./docsHost";

export type DocsLeaving = typeof import("../docs/data/signOut");
export interface Leaving {
  owner: string;
  mod: Promise<DocsLeaving | null>;
}

/** Said when the check can't run: nothing is removed then. */
export const DOCS_UNCHECKED = "Docs couldn't check for unsaved changes, so it keeps its copies on this computer.";

/** The person leaving and Docs' module (null when it failed or took past 2 s); null on desktop or nobody known. */
export function docsLeaving(desktop: boolean, load: () => Promise<DocsLeaving> = () => import("../docs/data/signOut")): Leaving | null {
  const owner = docsOwner();
  if (desktop || !owner) return null;
  let t: ReturnType<typeof setTimeout> | undefined;
  const mod = Promise.race([load(), new Promise<null>((r) => (t = setTimeout(r, 2e3, null)))]).catch(() => null);
  void mod.finally(() => clearTimeout(t));
  return { owner, mod };
}

/** Before an explicit sign-out: Docs removes what it may (never throws; bounded by the module's own waits). */
export const docsForget = async (l: Leaving | null) => (await l?.mod)?.forgetPerson(l!.owner).catch(() => {});
