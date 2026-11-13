// The include body (lazy): notices, the excerpt, and the nested read-only DocStatic of the included page.
import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { useKit } from "./kit";
import { IncludeChain } from "./blocks";
import { DocStatic } from "../DocStatic";
import type { DocServices } from "../types";

type JDoc = { type: string; attrs?: Record<string, unknown>; content?: JDoc[] };
type RenderDoc = (doc: unknown, blockId: string | null) => ReactNode;
type PageResult = { title: string; doc: unknown } | { noAccess: true } | null;

function findBlock(n: JDoc, id: string): JDoc | null {
  for (const c of n.content ?? []) {
    if (c.attrs?.blockId === id) return c;
    const hit = findBlock(c, id);
    if (hit) return hit;
  }
  return null;
}

/** The doc to show: the whole page, or one block of it (null when that block is gone). */
export function excerpt(doc: unknown, blockId: string | null): JDoc | null {
  const d = doc as JDoc | null;
  if (!d || d.type !== "doc") return null;
  if (!blockId) return d;
  const hit = findBlock(d, blockId);
  return hit ? { type: "doc", content: [hit] } : null;
}

function IncludeNotice({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="os-include-notice">
      {icon}
      <span>{children}</span>
    </div>
  );
}

function IncludeDoc({ doc, chain, target, renderDoc, services }: { doc: JDoc; chain: readonly string[]; target: string; renderDoc?: RenderDoc; services: Partial<DocServices> }) {
  return (
    <IncludeChain.Provider value={[...chain, target]}>
      {renderDoc ? renderDoc(doc, null) : <DocStatic doc={doc} width="full" services={services} className="os-doc--embedded" />}
    </IncludeChain.Provider>
  );
}

export default function IncludeBody({ page, pageId, blockId, chain, renderDoc }: { page: PageResult; pageId: string; blockId: string | null; chain: readonly string[]; renderDoc?: RenderDoc }) {
  const { services } = useKit();
  if (!page) return <IncludeNotice>This page was deleted or moved out of reach</IncludeNotice>;
  if ("noAccess" in page) {
    return (
      <IncludeNotice icon={<Lock size={13} aria-hidden="true" />}>
        You do not have access to this page.{" "}
        {services.requestAccess ? (
          <button type="button" className="os-include-link" onClick={() => services.requestAccess?.(pageId)}>
            Request access
          </button>
        ) : null}
      </IncludeNotice>
    );
  }
  const doc = excerpt(page.doc, blockId);
  if (!doc) return <IncludeNotice>The included block is no longer on that page</IncludeNotice>;
  return <IncludeDoc doc={doc} chain={chain} target={pageId} renderDoc={renderDoc} services={services} />;
}
