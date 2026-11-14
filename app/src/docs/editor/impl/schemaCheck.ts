// Does the shared content fit this client's schema? The names a newer client wrote that this one does not know,
// and their count, for the host's notice; null = it fits (the editor can take over again).
import type * as Y from "yjs";
import { pmSchema } from "../../schema/pm";
import { yFragmentToJSON } from "../../schema/yjson";
import type { SchemaMismatchInfo } from "../types";

type Tally = Map<string, number>;
const bump = (t: Tally, name: string) => t.set(name, (t.get(name) ?? 0) + 1);
const isText = (c: unknown): c is Y.XmlText => typeof (c as Y.XmlText).toDelta === "function";
const isElement = (c: unknown): c is Y.XmlElement => typeof (c as Y.XmlElement).nodeName === "string";

function markKeys(t: Y.XmlText, known: (m: string) => boolean, marks: Tally) {
  for (const d of t.toDelta() as { attributes?: Record<string, unknown> }[]) {
    for (const key of Object.keys(d.attributes ?? {})) {
      const name = key.split("--")[0];
      if (name !== "ychange" && !known(name)) bump(marks, name);
    }
  }
}

function walk(el: Y.XmlFragment | Y.XmlElement, nodes: Tally, marks: Tally) {
  const schema = pmSchema();
  for (const c of el.toArray()) {
    if (isText(c)) markKeys(c, (m) => !!schema.marks[m], marks);
    else if (isElement(c)) {
      if (!schema.nodes[c.nodeName]) bump(nodes, c.nodeName);
      walk(c, nodes, marks);
    }
  }
}

function fits(frag: Y.XmlFragment): boolean {
  try {
    pmSchema().nodeFromJSON(yFragmentToJSON(frag)).check();
    return true;
  } catch {
    return false;
  }
}

const sum = (t: Tally) => [...t.values()].reduce((a, b) => a + b, 0);

export function fragmentProblem(frag: Y.XmlFragment): SchemaMismatchInfo | null {
  const nodes: Tally = new Map();
  const marks: Tally = new Map();
  walk(frag, nodes, marks);
  if (!nodes.size && !marks.size && fits(frag)) return null;
  return { nodes: [...nodes.keys()].sort(), marks: [...marks.keys()].sort(), count: sum(nodes) + sum(marks) };
}
