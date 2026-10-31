// owned by T-12
// Renders a node's children in layout order (CONTRACT §6.3): page-supplied renderers by id, anything else (os.*,
// plugin:*) through the component registry, so overlays and plugins can add sections to built-in pages.
import { Component, Fragment, Suspense, useMemo, type ReactNode } from "react";
import { AddSectionSlot, SectionChrome, useCustomizing } from "../customize";
import { childrenAt, listedWhenHidden, useLayout } from "../layout/hooks";
import type { Layout, LayoutNode } from "../layout/types";
import { lazyComponent, useComponent } from "../registry";

export interface SectionCtx {
  params?: Record<string, string>;
  record?: { kind: string; id: string };
  /** Extra facts `when` can test, e.g. `{ entity: "part" }`. */
  [key: string]: unknown;
}

/** One rendered child, handed to a band renderer with its node. */
export interface SectionSlotEl {
  node: LayoutNode;
  el: ReactNode;
}

export interface SectionListProps {
  /** The parent's address, e.g. `page:inventory.sheet`. */
  address: string;
  render: Record<string, (node: LayoutNode) => ReactNode>;
  ctx?: SectionCtx;
  /** The page's last word on the visible order (R&D's dashboard leads with its plan). */
  arrange?: (nodes: LayoutNode[]) => LayoutNode[];
  /** Neighbours whose `props.band` names a key here render together through it (two columns, a wrapper). */
  bands?: Record<string, (slots: SectionSlotEl[]) => ReactNode>;
}

/** Every `when` key must equal the ctx value (or be one of an array of allowed values). */
export function whenMatches(when: LayoutNode["when"], ctx: SectionCtx = {}): boolean {
  if (!when) return true;
  return Object.entries(when).every(([k, v]) => (Array.isArray(v) ? v.includes(ctx[k]) : ctx[k] === v));
}

/** The children SectionList shows: layout order, `when` met, hidden ones only while customizing (not locked ones). */
export function shownSections(layout: Layout, address: string, ctx: SectionCtx | undefined, customizing: boolean): LayoutNode[] {
  return (childrenAt(layout, address) ?? []).filter((n) => (!n.hidden || (customizing && listedWhenHidden(n))) && whenMatches(n.when, ctx));
}

/** The visible children at `address` for this ctx, as SectionList would show them. */
export function useShownSections(address: string, ctx?: SectionCtx): LayoutNode[] {
  const layout = useLayout();
  const customizing = useCustomizing();
  return useMemo(() => shownSections(layout, address, ctx, customizing), [layout, address, ctx, customizing]);
}

/** A section's heading: the layout's title override, else the page's own words. */
export const titleOf = (node: LayoutNode, fallback: string): string => node.title ?? fallback;

const bandOf = (node: LayoutNode): string | null => {
  const b = node.props?.band;
  return typeof b === "string" ? b : null;
};

/** Consecutive slots of one known band become one group; every other slot stands alone. */
export function groupBands(slots: SectionSlotEl[], bands: ReadonlySet<string>): (SectionSlotEl | { band: string; slots: SectionSlotEl[] })[] {
  const out: (SectionSlotEl | { band: string; slots: SectionSlotEl[] })[] = [];
  for (const s of slots) {
    const band = bandOf(s.node);
    const last = out[out.length - 1];
    if (band === null || !bands.has(band)) out.push(s);
    else if (last && "band" in last && last.band === band) last.slots.push(s);
    else out.push({ band, slots: [s] });
  }
  return out;
}

export function SectionList({ address, render, ctx, arrange, bands }: SectionListProps) {
  const shown = useShownSections(address, ctx);
  const nodes = arrange ? arrange(shown) : shown;
  const slots = nodes.map((node, i) => ({ node, el: <SectionSlot key={node.id} address={address} node={node} index={i} render={render} ctx={ctx} /> }));
  const groups = groupBands(slots, new Set(Object.keys(bands ?? {})));
  return (
    <>
      {groups.map((g) => ("band" in g ? <Fragment key={`band:${g.band}:${g.slots[0].node.id}`}>{bands![g.band](g.slots)}</Fragment> : g.el))}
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
        <C node={node} page={pageOf(page)} params={ctx?.params ?? {}} record={ctx?.record} />
      </Suspense>
    </SectionBoundary>
  );
}

/** The page id of an address (`page:os.entity/section:x` → `os.entity`), percent-decoded. */
function pageOf(address: string): string {
  const head = address.split("/")[0].replace(/^page:/, "");
  try {
    return decodeURIComponent(head);
  } catch {
    return head;
  }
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
