// Block views with content or derived output: panel, expand, decision, code, math, diagram, toc, child pages, include.
// Editing chrome never adds DOM here (static and live must match): views emit `richAsk` and the rich overlay answers.
import { createContext, lazy, Suspense, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, CircleDashed, Copy, FileText, Info, Lightbulb, ListOrdered, Lock, NotebookPen, WrapText, XCircle } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { rememberHeight, reservedHeight, sourceKey } from "./reserve";
import { useLookup } from "./cache";
import { DocStatic } from "../DocStatic";
import type { NodeAttrsMap, PanelKind } from "../../schema/types";
import type { ChildPage, DocServices } from "../types";

type P<K extends keyof NodeAttrsMap> = ViewProps<NodeAttrsMap[K]> & { children?: ReactNode };
const cls = (...xs: (string | false | undefined | null)[]) => xs.filter(Boolean).join(" ");

/* ---------- Channels between the shared views and the live editor's rich overlay ---------- */

export type RichAskKind = "panel" | "code" | "include" | "expandBody" | "expandAfter" | "editSource";
export interface RichAsk {
  kind: RichAskKind;
  el: HTMLElement;
  getPos?: () => number | undefined;
}

const askers = new Set<(a: RichAsk) => boolean>();
/** Views ask for editing UI; the editor that owns the element answers (true = handled). */
export const richAsk = {
  listen(fn: (a: RichAsk) => boolean): () => void {
    askers.add(fn);
    return () => void askers.delete(fn);
  },
  emit(a: RichAsk): boolean {
    for (const fn of askers) if (fn(a)) return true;
    return false;
  },
};

/** Click handlers that open editing UI without moving the editor selection (editable only). */
function askProps(kind: RichAskKind, getPos: ViewProps["getPos"], on: boolean) {
  if (!on || !getPos) return undefined;
  return {
    onMouseDownCapture: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    },
    onClick: (e: MouseEvent<HTMLElement>) => void richAsk.emit({ kind, el: e.currentTarget, getPos }),
  };
}

function signal() {
  let version = 0;
  const subs = new Set<() => void>();
  return {
    get: () => version,
    bump() {
      version += 1;
      subs.forEach((fn) => fn());
    },
    watched: () => subs.size > 0,
    subscribe(fn: () => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

/** Bumped by the live editor when its headings change (debounced); tables of contents re-read the outline. */
export const outlineSignal = signal();

const openExpands = new Set<string>();
const expandSignal = signal();
/** Expand open state: per viewer, in memory, keyed by blockId (survives the static → live swap; never stored). */
export const expandState = {
  isOpen: (id: string) => openExpands.has(id),
  set(id: string, open: boolean) {
    if (openExpands.has(id) === open) return;
    if (open) openExpands.add(id);
    else openExpands.delete(id);
    expandSignal.bump();
  },
};

function useExpandOpen(id: string | null): [boolean, (open: boolean) => void] {
  const [local, setLocal] = useState(false);
  const read = () => (id ? openExpands.has(id) : false);
  const shared = useSyncExternalStore(expandSignal.subscribe, read, read);
  return id ? [shared, (open) => expandState.set(id, open)] : [local, setLocal];
}

/* ---------- Panel ---------- */

export const PANEL_META: Record<PanelKind, { label: string; Icon: typeof Info }> = {
  info: { label: "Info", Icon: Info },
  note: { label: "Note", Icon: NotebookPen },
  tip: { label: "Tip", Icon: Lightbulb },
  warning: { label: "Warning", Icon: AlertTriangle },
  error: { label: "Error", Icon: XCircle },
  success: { label: "Success", Icon: CheckCircle2 },
};

export function PanelView({ attrs, getPos, children }: P<"panel">) {
  const { Wrapper, Content, editable } = useKit();
  const meta = PANEL_META[attrs.kind] ?? PANEL_META.info;
  return (
    <Wrapper className="os-panel" data-kind={attrs.kind} data-block-id={attrs.blockId ?? undefined} role="note" aria-label={meta.label}>
      <div className="os-panel-head" contentEditable={false} suppressContentEditableWarning {...askProps("panel", getPos, editable)}>
        <span className="os-panel-glyph" aria-hidden="true">{attrs.emoji ? attrs.emoji : <meta.Icon size={15} />}</span>
        <span className="os-panel-label">{meta.label}</span>
      </div>
      <Content className="os-panel-body">{children}</Content>
    </Wrapper>
  );
}

/* ---------- Expand ---------- */

export function ExpandView({ attrs, update, getPos, children }: P<"expand">) {
  const { Wrapper, Content, editable } = useKit();
  const [open, setOpen] = useExpandOpen(attrs.blockId);
  const canEdit = editable && !!update;
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const into = e.key === "Enter" || (e.key === "ArrowDown" && canEdit);
    if (!into) return;
    e.preventDefault();
    const next = e.key === "Enter" || open;
    if (next) setOpen(true);
    if (canEdit && getPos) richAsk.emit({ kind: next ? "expandBody" : "expandAfter", el: e.currentTarget, getPos });
  };
  return (
    <Wrapper className={cls("os-expand", open && "is-open")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-expand-head" contentEditable={false} suppressContentEditableWarning>
        <button type="button" className="os-expand-toggle" aria-expanded={open} aria-label={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)}>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <input
          className="os-expand-title"
          value={attrs.title}
          maxLength={500}
          placeholder={editable ? "Click to add a title" : "Details"}
          aria-label="Expand title"
          readOnly={!canEdit}
          onChange={(e) => update?.({ title: e.target.value })}
          onClick={canEdit ? undefined : () => setOpen(!open)}
          onKeyDown={onKey}
        />
      </div>
      <Content className="os-expand-body" style={open ? undefined : { display: "none" }}>{children}</Content>
    </Wrapper>
  );
}

/* ---------- Decision ---------- */

export function DecisionItemView({ attrs, update, children }: P<"decisionItem">) {
  const { Wrapper, Content, editable } = useKit();
  const decided = attrs.state !== "undecided";
  const toggle =
    editable && update
      ? { onMouseDownCapture: (e: MouseEvent) => (e.preventDefault(), e.stopPropagation()), onClick: () => update({ state: decided ? "undecided" : "decided" }) }
      : undefined;
  return (
    <Wrapper className="os-decision" data-state={attrs.state} data-block-id={attrs.blockId ?? undefined}>
      <span className="os-decision-glyph" role="img" contentEditable={false} suppressContentEditableWarning aria-label={decided ? "Decided" : "Undecided"} {...toggle}>
        {decided ? <Check size={14} aria-hidden="true" /> : <CircleDashed size={14} aria-hidden="true" />}
      </span>
      <Content className="os-decision-body">{children}</Content>
    </Wrapper>
  );
}

/* ---------- Code ---------- */

/** Display names that are not the id capitalised (the picker's full list lives with the editor). */
const LANG_NAMES: Record<string, string> = {
  cpp: "C++", csharp: "C#", cmake: "CMake", graphql: "GraphQL", javascript: "JavaScript", latex: "LaTeX", matlab: "MATLAB",
  objectivec: "Objective-C", ocaml: "OCaml", powershell: "PowerShell", protobuf: "Protocol Buffers", shell: "Shell session",
  typescript: "TypeScript", x86asm: "x86 Assembly",
};
const UPPER = new Set(["css", "html", "ini", "json", "php", "scss", "sql", "toml", "vhdl", "xml", "yaml"]);

export function languageLabel(id: string | null | undefined): string {
  if (!id) return "Plain text";
  return LANG_NAMES[id] ?? (UPPER.has(id) ? id.toUpperCase() : id.charAt(0).toUpperCase() + id.slice(1));
}

function LineNumbers({ text, wrap }: { text: string; wrap: boolean }) {
  const lines = text.split("\n");
  return (
    <div className="os-code-lines" aria-hidden="true" contentEditable={false} suppressContentEditableWarning>
      {lines.map((line, i) => (
        <span key={i}>{wrap && line ? line : " "}</span>
      ))}
    </div>
  );
}

function useCopied(text: string): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };
  return [copied, copy];
}

type CodeFlags = { wrap: boolean; lineNumbers: boolean };

/** Wrap and line numbers: stored when editable, a per-viewer toggle otherwise. */
function useCodeFlags(attrs: CodeFlags, update: ((a: Partial<CodeFlags>) => void) | undefined, canEdit: boolean) {
  const [local, setLocal] = useState<Partial<CodeFlags>>({});
  const flags: CodeFlags = { wrap: local.wrap ?? attrs.wrap, lineNumbers: local.lineNumbers ?? attrs.lineNumbers };
  const toggle = (k: keyof CodeFlags) => (canEdit && update ? update({ [k]: !attrs[k] }) : setLocal({ ...local, [k]: !flags[k] }));
  return { flags, toggle };
}

export function CodeBlockView({ attrs, update, getPos, text = "", children }: P<"codeBlock">) {
  const { Wrapper, Content, editable } = useKit();
  const canEdit = editable && !!update;
  const [copied, copy] = useCopied(text);
  const { flags, toggle } = useCodeFlags(attrs, update, canEdit);
  const digits = String(text.split("\n").length).length;
  const style = flags.lineNumbers ? ({ "--os-ln": Math.max(2, digits) } as CSSProperties) : undefined;
  return (
    <Wrapper className={cls("os-code", flags.wrap && "is-wrap", flags.lineNumbers && "has-lines")} style={style} data-language={attrs.language ?? undefined} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-code-head" contentEditable={false} suppressContentEditableWarning>
        <span className="os-code-title" {...askProps("code", getPos, canEdit)}>{attrs.title || languageLabel(attrs.language)}</span>
        {attrs.title ? <span className="os-code-lang">{languageLabel(attrs.language)}</span> : null}
        <span className="os-code-actions">
          <button type="button" aria-pressed={flags.lineNumbers} aria-label="Line numbers" title="Line numbers" onClick={() => toggle("lineNumbers")}>
            <ListOrdered size={14} />
          </button>
          <button type="button" aria-pressed={flags.wrap} aria-label="Wrap lines" title="Wrap lines" onClick={() => toggle("wrap")}>
            <WrapText size={14} />
          </button>
          <button type="button" aria-label="Copy code" title="Copy" onClick={copy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </span>
      </div>
      <div className="os-code-body">
        <pre spellCheck={false}>
          <Content as="code" className={attrs.language ? `language-${attrs.language}` : undefined} style={{ whiteSpace: flags.wrap ? "pre-wrap" : "pre" }}>
            {children}
          </Content>
        </pre>
        {flags.lineNumbers ? <LineNumbers text={text} wrap={flags.wrap} /> : null}
      </div>
    </Wrapper>
  );
}

/* ---------- Math and diagrams (lazy renderers; the source shows under the output while the caret is inside) ---------- */

const Katex = lazy(() => import("./katex"));
const Mermaid = lazy(() => import("./mermaid"));

function useReserve(kind: string, text: string | undefined) {
  const key = text ? sourceKey(kind, text) : undefined;
  const h = key ? reservedHeight(key) : undefined;
  return { key, style: h ? { minHeight: `${h}px` } : undefined };
}

export function MathBlockView({ attrs, selected, getPos, text, children }: P<"mathBlock">) {
  const { Wrapper, Content, editable } = useKit();
  const editing = editable && selected;
  const reserve = useReserve("math", text);
  return (
    <Wrapper className={cls("os-mathblock", editing && "is-editing")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-mathblock-out" contentEditable={false} suppressContentEditableWarning style={reserve.style} {...askProps("editSource", getPos, editable)}>
        <Suspense fallback={<span className="os-math-src">{text}</span>}>
          {text ? <Katex tex={text} display reserveKey={reserve.key} editing={editing} /> : <span className="os-placeholder">Empty equation</span>}
        </Suspense>
      </div>
      <pre className={cls("os-source", !editing && "is-collapsed")} spellCheck={false}>
        <Content as="code">{children}</Content>
      </pre>
    </Wrapper>
  );
}

export function DiagramView({ attrs, selected, getPos, text, children }: P<"diagram">) {
  const { Wrapper, Content, editable } = useKit();
  const editing = editable && selected;
  const reserve = useReserve("mermaid", text);
  return (
    <Wrapper className={cls("os-diagram", editing && "is-editing")} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-diagram-out" contentEditable={false} suppressContentEditableWarning style={reserve.style} {...askProps("editSource", getPos, editable)}>
        {text ? (
          <Suspense fallback={<pre className="os-diagram-src">{text}</pre>}>
            <Mermaid source={text} reserveKey={reserve.key} editing={editing} />
          </Suspense>
        ) : (
          <span className="os-placeholder">Empty diagram</span>
        )}
      </div>
      <pre className={cls("os-source", !editing && "is-collapsed")} spellCheck={false}>
        <Content as="code">{children}</Content>
      </pre>
    </Wrapper>
  );
}

/* ---------- Table of contents ---------- */

function scrollToHeading(e: MouseEvent<HTMLAnchorElement>, id: string) {
  e.preventDefault();
  const root = e.currentTarget.closest(".ProseMirror") ?? document;
  const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  root.querySelector(`[id="h-${id}"]`)?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
}

export function TocView({ attrs }: P<"toc">) {
  const { Wrapper, outline } = useKit();
  useSyncExternalStore(outlineSignal.subscribe, outlineSignal.get, outlineSignal.get);
  const items = outline().filter((h) => h.level >= attrs.minLevel && h.level <= attrs.maxLevel);
  const base = items.length ? Math.min(...items.map((h) => h.level)) : 1;
  return (
    <Wrapper as="nav" className="os-toc" aria-label="Table of contents" data-block-id={attrs.blockId ?? undefined}>
      {items.length ? (
        <ol>
          {items.map((h) => (
            <li key={h.id} style={{ paddingLeft: `${(h.level - base) * 16}px` }}>
              <a href={`#h-${h.id}`} draggable={false} onClick={(e) => scrollToHeading(e, h.id)}>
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

/* ---------- Child pages ---------- */

function ChildList({ pages, open }: { pages: ChildPage[]; open: (id: string, e: MouseEvent) => void }) {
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
  const open = (id: string, e: MouseEvent) => {
    e.preventDefault();
    services.openPage?.(id, undefined, { newTab: e.metaKey || e.ctrlKey });
  };
  return (
    <Wrapper as="nav" className="os-children" aria-label="Child pages" data-block-id={attrs.blockId ?? undefined}>
      {pages.length ? <ChildList pages={pages} open={open} /> : <span className="os-placeholder">{entry?.state === "pending" ? "Loading child pages…" : "No child pages yet"}</span>}
    </Wrapper>
  );
}

/* ---------- Include (live excerpt of another page, read-only, through DocStatic) ---------- */

type JDoc = { type: string; attrs?: Record<string, unknown>; content?: JDoc[] };
type RenderDoc = (doc: unknown, blockId: string | null) => ReactNode;
type PageResult = { title: string; doc: unknown } | { noAccess: true } | null;

/** Includes nest at most this deep (page → included → included). */
export const MAX_INCLUDE_DEPTH = 2;
const IncludeChain = createContext<readonly string[] | null>(null);

/** Why an include cannot render here (null = fine): no page, a page already on the chain, or too deep. */
export function includeGuard(chain: readonly string[], target: string | null): "missing" | "cycle" | "deep" | null {
  if (!target) return "missing";
  if (chain.includes(target)) return "cycle";
  return chain.length > MAX_INCLUDE_DEPTH ? "deep" : null;
}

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

const GUARD_TEXT = {
  missing: "No page chosen yet",
  cycle: "This page is already shown above, so it is not included again",
  deep: `Includes nest at most ${MAX_INCLUDE_DEPTH} levels deep`,
};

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

function IncludeBody({ page, pageId, blockId, chain, renderDoc }: { page: PageResult; pageId: string; blockId: string | null; chain: readonly string[]; renderDoc?: RenderDoc }) {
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

function usePage(pageId: string | null, on: boolean) {
  const { services } = useKit();
  const key = on && pageId && services.getPage ? `pagedoc:${pageId}` : null;
  const entry = useLookup<PageResult>(key, key ? () => services.getPage!(pageId!) : null);
  return entry?.state === "done" ? entry.value : entry?.state === "error" ? null : undefined;
}

function useIncludeReserve(pageId: string | null, blockId: string | null, ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const key = pageId ? sourceKey("include", `${pageId}#${blockId ?? ""}`) : null;
  useLayoutEffect(() => {
    if (ready && key && ref.current) rememberHeight(key, ref.current.getBoundingClientRect().height);
  });
  const h = key && !ready ? reservedHeight(key) : undefined;
  return { ref, style: h ? { minHeight: `${h}px` } : undefined };
}

export function IncludeView({ attrs, getPos, renderDoc }: P<"include"> & { renderDoc?: RenderDoc }) {
  const { Wrapper, services, pageId, editable } = useKit();
  const parent = useContext(IncludeChain);
  const chain = parent ?? (pageId ? [pageId] : []);
  const guard = includeGuard(chain, attrs.pageId);
  const page = usePage(attrs.pageId, !guard);
  const title = page && "title" in page ? page.title || "Untitled" : page && "noAccess" in page ? "Restricted page" : "Included page";
  const reserve = useIncludeReserve(attrs.pageId, attrs.targetBlockId, !!guard || page !== undefined || !services.getPage);
  const open = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (attrs.pageId) services.openPage?.(attrs.pageId, attrs.targetBlockId ? `b-${attrs.targetBlockId}` : undefined, { newTab: e.metaKey || e.ctrlKey });
  };
  return (
    <Wrapper className="os-include" data-block-id={attrs.blockId ?? undefined}>
      <div className="os-include-head" contentEditable={false} suppressContentEditableWarning {...askProps("include", getPos, editable)}>
        <FileText size={12} aria-hidden="true" />
        <a href={attrs.pageId ? `#pg-${attrs.pageId}` : undefined} draggable={false} onClick={open}>{title}</a>
        {attrs.targetBlockId ? <span className="os-include-part">one block</span> : null}
      </div>
      <div className="os-include-body" ref={reserve.ref} style={reserve.style} contentEditable={false} suppressContentEditableWarning>
        {guard ? <IncludeNotice>{GUARD_TEXT[guard]}</IncludeNotice> : page === undefined ? null : <IncludeBody page={page} pageId={attrs.pageId!} blockId={attrs.targetBlockId} chain={chain} renderDoc={renderDoc} />}
      </div>
    </Wrapper>
  );
}
