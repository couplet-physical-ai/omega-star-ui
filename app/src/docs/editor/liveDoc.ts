// The page as ProseMirror JSON from a live Y.Doc, for DocStatic while the editor cannot take it (schema lock).
// Unchanged top-level blocks keep their JSON object, so DocStatic re-renders only what changed.
import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { yElementToJSON } from "../schema/yjson";
import type { DocJSON, NodeJSON } from "../schema/types";

const SETTLE_MS = 120;

/** The top-level child of `frag` that `target` sits in (null = the fragment's own list changed). */
function topOf(frag: Y.XmlFragment, target: Y.AbstractType<unknown>): unknown {
  let t: Y.AbstractType<unknown> | null = target;
  while (t && t.parent && t.parent !== frag) t = t.parent as Y.AbstractType<unknown>;
  return t && t !== frag ? t : null;
}

function build(frag: Y.XmlFragment, cache: WeakMap<object, NodeJSON>): DocJSON {
  const content: NodeJSON[] = [];
  for (const c of frag.toArray()) {
    if (typeof (c as Y.XmlElement).nodeName !== "string") continue;
    let json = cache.get(c);
    if (!json) cache.set(c, (json = yElementToJSON(c as Y.XmlElement)));
    content.push(json);
  }
  return { type: "doc", content } as DocJSON;
}

export function useLiveDoc(frag: Y.XmlFragment, on: boolean, onChange: () => void): DocJSON | null {
  const [doc, setDoc] = useState<DocJSON | null>(null);
  useEffect(() => {
    if (!on) return setDoc(null);
    const cache = new WeakMap<object, NodeJSON>();
    setDoc(build(frag, cache));
    let timer = 0;
    const observe = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      for (const e of events) {
        const top = topOf(frag, e.target);
        if (top) cache.delete(top as object);
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (setDoc(build(frag, cache)), onChange()), SETTLE_MS);
    };
    frag.observeDeep(observe);
    return () => {
      window.clearTimeout(timer);
      frag.unobserveDeep(observe);
    };
  }, [frag, on, onChange]);
  return doc;
}
