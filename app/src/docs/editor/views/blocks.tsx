// Block views with content or derived output: panel, expand, decision, code, math, diagram, toc, child pages, include.
import { lazy, Suspense, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Copy, FileText, Info, Lightbulb, Lock, NotebookPen, WrapText, XCircle } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { reservedHeight, sourceKey } from "./reserve";
import { useLookup } from "./cache";
import type { NodeAttrsMap, PanelKind } from "../../schema/types";
import type { ChildPage } from "../types";

type P<K extends keyof NodeAttrsMap> = ViewProps<NodeAttrsMap[K]> & { children?: ReactNode };
const cls = (...xs: (string | false | undefined | null)[]) => xs.filter(Boolean).join(" ");

export const PANEL_META: Record<PanelKind, { label: string; Icon: typeof Info }> = {
  info: { label: "Info", Icon: Info },
  note: { label: "Note", Icon: NotebookPen },
  tip: { label: "Tip", Icon: Lightbulb },
  warning: { label: "Warning", Icon: AlertTriangle },
  error: { label: "Error", Icon: XCircle },
  success: { label: "Success", Icon: CheckCircle2 },
};

export function PanelView({ attrs, children }: P<"panel">) {
  const { Wrapper, Content } = useKit();
  const meta = PANEL_META[attrs.kind] ?? PANEL_META.info;
  return (
    <Wrapper className="os-panel" data-kind={attrs.kind} data-block-id={attrs.blockId ?? undefined} role="note" aria-label={meta.label}>
      <div className="os-panel-head" contentEditable={false} suppressContentEditableWarning>
        <span className="os-panel-glyph" aria-hidden="true">{attrs.emoji ? attrs.emoji : <meta.Icon size={15} />}</span>
        <span className="os-panel-label">{meta.label}</span>
      </div>
      <Content className="os-panel-body">{children}</Content>
    </Wrapper>
  );
}

export function ExpandView({ attrs, update, children }: P<"expand">) {
  const { Wrapper, Content, editable } = useKit();
  const [open, setOpen] = useState(false);
  return (
    <Wrapper className={cls("os-expand", open && "is-open")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-expand-head" contentEditable={false} suppressContentEditableWarning>
        <button type="button" className="os-expand-toggle" aria-expanded={open} aria-label={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)}>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <input
          className="os-expand-title"
          value={attrs.title}
          placeholder={editable ? "Click to add a title" : "Details"}
          aria-label="Expand title"
          readOnly={!(editable && update)}
          onChange={(e) => update?.({ title: e.target.value })}
          onClick={editable && update ? undefined : () => setOpen(!open)}
          onKeyDown={(e) => e.key === "Enter" && setOpen(true)}
        />
      </div>
      <Content className="os-expand-body" style={open ? undefined : { display: "none" }}>{children}</Content>
    </Wrapper>
  );
}

export function DecisionItemView({ attrs, children }: P<"decisionItem">) {
  const { Wrapper, Content } = useKit();
  return (
    <Wrapper className="os-decision" data-state={attrs.state} data-block-id={attrs.blockId ?? undefined}>
      <span className="os-decision-glyph" contentEditable={false} suppressContentEditableWarning aria-label={attrs.state === "decided" ? "Decided" : "Undecided"}>
        <Check size={14} aria-hidden="true" />
      </span>
      <Content className="os-decision-body">{children}</Content>
    </Wrapper>
  );
}

export function CodeBlockView({ attrs, update, text, children }: P<"codeBlock">) {
  const { Wrapper, Content, editable } = useKit();
  const [copied, setCopied] = useState(false);
  const [localWrap, setLocalWrap] = useState<boolean | null>(null);
  const wrap = localWrap ?? attrs.wrap;
  const toggleWrap = () => (editable && update ? update({ wrap: !attrs.wrap }) : setLocalWrap(!wrap));
  const copy = () => {
    void navigator.clipboard?.writeText(text ?? "").then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <Wrapper className={cls("os-code", wrap && "is-wrap", attrs.lineNumbers && "has-lines")} data-language={attrs.language ?? undefined} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-code-head" contentEditable={false} suppressContentEditableWarning>
        <span className="os-code-title">{attrs.title || attrs.language || "Plain text"}</span>
        <span className="os-code-actions">
          <button type="button" aria-pressed={wrap} aria-label="Wrap lines" title="Wrap lines" onClick={toggleWrap}>
            <WrapText size={14} />
          </button>
          <button type="button" aria-label="Copy code" title="Copy" onClick={copy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </span>
      </div>
      <pre spellCheck={false}>
        <Content as="code" className={attrs.language ? `language-${attrs.language}` : undefined}>{children}</Content>
      </pre>
    </Wrapper>
  );
}

const Katex = lazy(() => import("./katex"));
const Mermaid = lazy(() => import("./mermaid"));

export function MathBlockView({ attrs, selected, text, children }: P<"mathBlock">) {
  const { Wrapper, Content, editable } = useKit();
  const editing = editable && selected;
  const key = text ? sourceKey("math", text) : undefined;
  const h = key ? reservedHeight(key) : undefined;
  return (
    <Wrapper className={cls("os-mathblock", editing && "is-editing")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-mathblock-out" contentEditable={false} suppressContentEditableWarning style={h ? { minHeight: `${h}px` } : undefined}>
        <Suspense fallback={<span className="os-math-src">{text}</span>}>
          {text ? <Katex tex={text} display reserveKey={key} /> : <span className="os-placeholder">Empty equation</span>}
        </Suspense>
      </div>
      <pre className="os-source" spellCheck={false} style={editing ? undefined : { display: "none" }}>
        <Content as="code">{children}</Content>
      </pre>
    </Wrapper>
  );
}

export function DiagramView({ attrs, selected, text, children }: P<"diagram">) {
  const { Wrapper, Content, editable } = useKit();
  const editing = editable && selected;
  const key = text ? sourceKey("mermaid", text) : undefined;
  const h = key ? reservedHeight(key) : undefined;
  return (
    <Wrapper className={cls("os-diagram", editing && "is-editing")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-diagram-out" contentEditable={false} suppressContentEditableWarning style={h ? { minHeight: `${h}px` } : undefined}>
        {text ? (
          <Suspense fallback={<pre className="os-math-src">{text}</pre>}>
            <Mermaid source={text} reserveKey={key} />
          </Suspense>
        ) : (
          <span className="os-placeholder">Empty diagram</span>
        )}
      </div>
      <pre className="os-source" spellCheck={false} style={editing ? undefined : { display: "none" }}>
        <Content as="code">{children}</Content>
      </pre>
    </Wrapper>
  );
}

export function TocView({ attrs }: P<"toc">) {
  const { Wrapper, outline, services } = useKit();
  const items = outline().filter((h) => h.level >= attrs.minLevel && h.level <= attrs.maxLevel);
  const base = items.length ? Math.min(...items.map((h) => h.level)) : 1;
  return (
    <Wrapper as="nav" className="os-toc" aria-label="Table of contents" data-block-id={attrs.blockId ?? undefined}>
      {items.length ? (
        <ol>
          {items.map((h) => (
            <li key={h.id} style={{ paddingLeft: `${(h.level - base) * 16}px` }}>
              <a
                href={`#h-${h.id}`}
                draggable={false}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(`h-${h.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
                  void services;
                }}
              >
                {h.text || "Untitled heading"}
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <span className="os-placeholder">Headings you add appear here</span>
      )}
    </Wrapper>
  );
}

function ChildList({ pages, open }: { pages: ChildPage[]; open: (id: string, e: React.MouseEvent) => void }) {
  return (
    <ul>
      {pages.map((p) => (
        <li key={p.id}>
          <a href={`#pg-${p.id}`} onClick={(e) => open(p.id, e)} draggable={false}>
            <span className="os-pagelink-icon" aria-hidden="true">{p.icon || <FileText size={13} />}</span>
            {p.title || "Untitled"}
          </a>
          {p.children?.length ? <ChildList pages={p.children} open={open} /> : null}
        </li>
      ))}
    </ul>
  );
}

export function ChildPagesView({ attrs }: P<"childPages">) {
  const { Wrapper, services, pageId } = useKit();
  const parent = attrs.pageId ?? pageId ?? null;
  const key = parent && services.childPages ? `children:${parent}:${attrs.depth}` : null;
  const entry = useLookup(key, key ? () => services.childPages!(parent!, attrs.depth) : null);
  const pages = entry?.state === "done" ? entry.value : [];
  const open = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    services.openPage?.(id, undefined, { newTab: e.metaKey || e.ctrlKey });
  };
  return (
    <Wrapper as="nav" className="os-children" aria-label="Child pages" data-block-id={attrs.blockId ?? undefined}>
      {pages.length ? <ChildList pages={pages} open={open} /> : <span className="os-placeholder">{entry?.state === "pending" ? "Loading child pages…" : "No child pages yet"}</span>}
    </Wrapper>
  );
}

export function IncludeView({ attrs, renderDoc }: P<"include"> & { renderDoc?: (doc: unknown, blockId: string | null) => ReactNode }) {
  const { Wrapper, services, pageId } = useKit();
  const id = attrs.pageId;
  const self = !!id && id === pageId;
  const key = id && !self && services.getPage ? `pagedoc:${id}` : null;
  const entry = useLookup(key, key ? () => services.getPage!(id!) : null);
  const v = entry?.state === "done" ? entry.value : null;
  const denied = !!v && "noAccess" in v;
  return (
    <Wrapper className="os-include" data-block-id={attrs.blockId ?? undefined}>
      <div className="os-include-head" contentEditable={false} suppressContentEditableWarning>
        {denied ? <Lock size={12} aria-hidden="true" /> : <FileText size={12} aria-hidden="true" />}
        <span>{self ? "A page cannot include itself" : denied ? "No access" : v && "title" in v ? v.title || "Untitled" : "Excerpt"}</span>
      </div>
      <div className="os-include-body" contentEditable={false} suppressContentEditableWarning>
        {v && "doc" in v && renderDoc ? renderDoc(v.doc, attrs.targetBlockId) : null}
      </div>
    </Wrapper>
  );
}
