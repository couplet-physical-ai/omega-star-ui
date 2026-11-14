// Edits in this window that the room never took: the local Y.Doc minus what the server is known to hold.
// Stand-in until docs-editor's Yjs-only `unsentChanges(doc, serverStateVector)` ships on the light path.

import * as Y from "yjs";

export interface Unsent {
  /** Runs of inserted content the server lacks (deletions are not counted: a state vector cannot see them). */
  count: number;
  /** Their text, in document order as far as the update keeps it, for Copy. */
  text: string;
}

export function unsentChanges(doc: Y.Doc, serverStateVector: Uint8Array): Unsent {
  const update = Y.encodeStateAsUpdate(doc, serverStateVector);
  const { structs } = Y.decodeUpdate(update);
  let count = 0;
  let text = "";
  for (const s of structs) {
    if (!(s instanceof Y.Item) || s.deleted) continue;
    count++;
    const c = s.content as { str?: string };
    if (typeof c.str === "string") text += c.str;
  }
  return { count, text };
}
