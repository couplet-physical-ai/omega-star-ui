// One view component per rich node, rendered by DocStatic and by the live editor's node views alike.
import { createContext, createElement, forwardRef, useContext, useEffect, type CSSProperties, type ElementType, type ReactNode } from "react";
import type { DocServices } from "../types";
import { refresh } from "./cache";
import type { DocStaticProps, OutlineItem } from "../types";

export type WrapperProps = React.HTMLAttributes<HTMLElement> & {
  as?: ElementType;
  [attr: `data-${string}`]: string | undefined;
};

export interface ContentProps {
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export interface ViewKit {
  live: boolean;
  editable: boolean;
  services: Partial<DocServices>;
  pageId?: string;
  Wrapper: React.ComponentType<WrapperProps & { ref?: React.Ref<HTMLElement> }>;
  Content: React.ComponentType<ContentProps>;
  /** Headings of the current doc (toc). */
  outline: () => OutlineItem[];
  /** The live editor's nested read-only page for an include (DocStatic, lazy); static views pass renderDoc instead. */
  Static?: React.ComponentType<DocStaticProps>;
}

/** Static twin of Tiptap's NodeViewWrapper: same element, attribute and inline style. */
export const StaticWrapper = forwardRef<HTMLElement, WrapperProps>(function StaticWrapper({ as, style, ...rest }, ref) {
  const own = as ? { as: String(as) } : {};
  return createElement(as ?? "div", { ...own, ...rest, ref, "data-node-view-wrapper": "", style: { whiteSpace: "normal", ...style } });
});

/** Static twin of NodeViewContent + the contentDOM element ProseMirror puts inside it. */
export function StaticContent({ as = "div", style, children, ...rest }: ContentProps) {
  const inner = createElement("div", { "data-node-view-content-react": "", "data-node-view-wrapper": "", style: { whiteSpace: "inherit" } }, children);
  return createElement(as, { ...rest, "data-node-view-content": "", style: { whiteSpace: "pre-wrap", ...style } }, inner);
}

const STATIC_KIT: ViewKit = {
  live: false,
  editable: false,
  services: {},
  Wrapper: StaticWrapper,
  Content: StaticContent,
  outline: () => [],
};

export const ViewKitContext = createContext<ViewKit>(STATIC_KIT);
export const useKit = (): ViewKit => useContext(ViewKitContext);

/** While shown, a view of page `pageId` reloads `key` whenever the host says that page changed. */
export function usePageEvents(pageId: string | null | undefined, key: string | null): void {
  const { services } = useKit();
  useEffect(() => (pageId && key && services.subscribePage ? services.subscribePage(pageId, () => refresh(key)) : undefined), [pageId, key, services]);
}
/** Class names joined, falsy parts dropped (every static view uses this one). */
export const cls = (...xs: (string | false | undefined | null)[]) => xs.filter(Boolean).join(" ");
export const staticKit = (patch: Partial<ViewKit>): ViewKit => ({ ...STATIC_KIT, ...patch });

/** Props every node view gets, from Tiptap (live) or from the JSON walker (static). */
export interface ViewProps<A = Record<string, unknown>> {
  attrs: A;
  selected: boolean;
  /** Live and editable only. */
  update?: (attrs: Partial<A>) => void;
  remove?: () => void;
  /** Plain text of the node (code-like nodes: codeBlock, mathBlock, diagram). */
  text?: string;
  getPos?: () => number | undefined;
}
