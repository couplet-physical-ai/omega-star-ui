// owned by T-12
// Renders a node's children in layout order (CONTRACT §6.3): page-supplied renderers by id, anything else (os.*,
// plugin:*) through the component registry, so overlays and plugins can add sections to built-in pages.
import { Component, Suspense, type ReactNode } from "react";
import { AddSectionSlot, SectionChrome, useCustomizing } from "../customize";
import { childrenAt, useLayout } from "../layout/hooks";
import type { LayoutNode } from "../layout/types";
import { lazyComponent, useComponent } from "../registry";

export interface SectionCtx {
  params?: Record<string, string>;
  record?: { kind: string; id: string };
  /** Extra facts `when` can test, e.g. `{ entity: "part" }`. */
  [key: string]: unknown;
}

export interface SectionListProps {
  /** The parent's address, e.g. `page:inventory.sheet`. */
  address: string;
  render: Record<string, (node: LayoutNode) => ReactNode>;
  ctx?: SectionCtx;
}

/** Every `when` key must equal the ctx value (or be one of an array of allowed values). */
export function whenMatches(when: LayoutNode["when"], ctx: SectionCtx = {}): boolean {
  if (!when) return true;
  return Object.entries(when).every(([k, v]) => (Array.isArray(v) ? v.includes(ctx[k]) : ctx[k] === v));
}

export function SectionList({ address, render, ctx }: SectionListProps) {
  const layout = useLayout();
  const customizing = useCustomizing();
  const nodes = (childrenAt(layout, address) ?? []).filter((n) => (customizing || !n.hidden) && whenMatches(n.when, ctx));
  return (
    <>
      {nodes.map((node, i) => (
        <SectionSlot key={node.id} address={address} node={node} index={i} render={render} ctx={ctx} />
      ))}
      <AddSectionSlot parent={address} index={nodes.length} />
    </>
  );
}

function SectionSlot(p: { address: string; node: LayoutNode; index: number; render: SectionListProps["render"]; ctx?: SectionCtx }) {
  const own = p.render[p.node.id];
  const kind = p.node.kind ?? "section";
  return (
    <>
      <AddSectionSlot parent={p.address} index={p.index} />
      <SectionChrome address={`${p.address}/${kind}:${encodeURIComponent(p.node.id)}`} node={p.node}>
        {own ? own(p.node) : <Registered node={p.node} page={p.address} ctx={p.ctx} />}
      </SectionChrome>
    </>
  );
}

function Registered({ node, page, ctx }: { node: LayoutNode; page: string; ctx?: SectionCtx }) {
  const entry = useComponent(node.component ?? null);
  if (!entry) return null;
  const C = lazyComponent(entry);
  return (
    <SectionBoundary>
      <Suspense fallback={null}>
        <C node={node} page={page.replace(/^page:/, "")} params={ctx?.params ?? {}} record={ctx?.record} />
      </Suspense>
    </SectionBoundary>
  );
}

/** One broken added section never takes its page down (T-09's PluginBoundary wraps plugin renders further). */
class SectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p role="alert">This section couldn't load.</p> : this.props.children;
  }
}
