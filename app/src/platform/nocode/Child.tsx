// Renders a child node (an os.tabs tab, an os.grid cell) through the component registry, like SectionList
// does for sections: lazy, suspended, and one broken child never takes its parent down.
import { Component, Suspense, type ReactNode } from "react";
import { ErrorLine } from "../../ui/flow";
import type { LayoutNode } from "../layout/types";
import { lazyComponent, useComponent } from "../registry";
import type { SectionProps } from "./types";

class ChildBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <ErrorLine>This part couldn't load.</ErrorLine> : this.props.children;
  }
}

export function ChildNode({ node, from }: { node: LayoutNode; from: SectionProps }) {
  const entry = useComponent(node.component ?? null);
  if (!entry) return node.component ? <ErrorLine>{`Unknown component ${node.component}`}</ErrorLine> : null;
  const C = lazyComponent(entry);
  return (
    <ChildBoundary>
      <Suspense fallback={<p className="muted" role="status">Loading…</p>}>
        <C node={node} page={from.page} params={from.params} record={from.record} />
      </Suspense>
    </ChildBoundary>
  );
}

export const visibleChildren = (node: LayoutNode): LayoutNode[] => (node.children ?? []).filter((c) => !c.hidden);
