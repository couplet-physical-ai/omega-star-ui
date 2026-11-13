// First paint: a static render of content_json with the same DOM and CSS as the live editor (no Tiptap).
import { memo, useMemo, useRef } from "react";
import { renderBlocks, type JNode, type RenderOpts } from "./static/render";
import { staticKit, ViewKitContext } from "./views/kit";
import { widthClass } from "./dom";
import type { DocStaticProps, OutlineItem } from "./types";
import "./styles/doc.css";
import { addPrintStyles } from "./styles/printLink";

addPrintStyles();

const EMPTY: JNode = { type: "doc", content: [{ type: "paragraph" }] };

export function asDoc(doc: unknown): JNode {
  if (!doc || typeof doc !== "object" || (doc as JNode).type !== "doc" || !Array.isArray((doc as JNode).content) || !(doc as JNode).content!.length) return EMPTY;
  return doc as JNode;
}

export function staticOutline(doc: JNode): OutlineItem[] {
  const out: OutlineItem[] = [];
  const walk = (n: JNode) => {
    if (n.type === "heading") {
      const id = n.attrs?.blockId;
      if (typeof id === "string") out.push({ id, level: Number(n.attrs?.level ?? 1), text: (n.content ?? []).map((c) => c.text ?? "").join("") });
      return;
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return out;
}

function pick(doc: JNode, blockId: string | null): JNode {
  if (!blockId) return doc;
  const hit = (doc.content ?? []).find((b) => b.attrs?.blockId === blockId);
  return hit ? { type: "doc", content: [hit] } : doc;
}

const sameOutline = (a: OutlineItem[], b: OutlineItem[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i].id && x.level === b[i].level && x.text === b[i].text);

/** The headings, as the same array while their ids, levels and texts are unchanged. */
function useOutline(json: JNode): OutlineItem[] {
  const last = useRef<OutlineItem[]>([]);
  return useMemo(() => {
    const next = staticOutline(json);
    if (!sameOutline(last.current, next)) last.current = next;
    return last.current;
  }, [json]);
}

/** A reader of a live doc passes a new `doc` per change but keeps the JSON object of every unchanged top-level
 * block: those render as the identical element (render.tsx caches per node and options), so React skips them, and
 * keys by blockId mean nothing below an insert remounts. The kit stays the same object unless headings change. */
export const DocStatic = memo(function DocStatic({ doc, width, services, pageId, className }: DocStaticProps) {
  const json = useMemo(() => asDoc(doc), [doc]);
  const outline = useOutline(json);
  const kit = useMemo(() => staticKit({ services: services ?? {}, pageId, outline: () => outline }), [services, pageId, outline]);
  const opts = useMemo<RenderOpts>(
    () => ({ includeDoc: (d, b) => <DocStatic doc={pick(asDoc(d), b)} width="full" services={services} className="os-doc--embedded" /> }),
    [services],
  );
  const body = useMemo(() => renderBlocks(json, opts), [json, opts]);
  return (
    <ViewKitContext.Provider value={kit}>
      <div className={`os-doc ${widthClass(width)}${className ? ` ${className}` : ""}`} data-static="true">
        <div>
          <div className="tiptap ProseMirror os-doc-body" translate="no">
            {body}
          </div>
        </div>
      </div>
    </ViewKitContext.Provider>
  );
});
