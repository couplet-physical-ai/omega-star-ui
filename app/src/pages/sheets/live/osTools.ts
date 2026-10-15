// What the live sheet page tools share: wait for the mirror (signed in or a clear error) and
// write to the server with the same optimistic local rows the pages use.

import { data, mirror, OsError, toOsError, type LocalChange } from "../../../omega/data";
import type { Step } from "./steps";

/** The mirror, loaded; throws when not signed in to Omegastar. */
export async function liveMirror(what: string) {
  const s = await data.status().catch(() => null);
  if (!s?.signedIn) throw new Error(`${what} shows Omegastar data: sign in to Omegastar first (the page has a Sign in button).`);
  await mirror.ready();
  return mirror;
}

const asList = (o: LocalChange | LocalChange[] | undefined) => (o ? (Array.isArray(o) ? o : [o]) : []);

/** Run writes in order, optimistically; stops at the first failure and says which step it was. */
export async function runSteps(steps: Step[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const [i, s] of steps.entries()) {
    const list = asList(s.optimistic);
    const local = list.length ? mirror.local(list) : null;
    try {
      out.push(await data.write(s.method, s.path, s.body, { idempotencyKey: s.idempotencyKey }));
      local?.done();
    } catch (e) {
      local?.undo();
      const err = toOsError(e);
      if (steps.length === 1) throw err;
      throw new OsError(`Step ${i + 1} of ${steps.length} (${s.method} ${s.path}) failed: ${err.message}`, err.status, err.code, err.hint);
    }
  }
  return out;
}
