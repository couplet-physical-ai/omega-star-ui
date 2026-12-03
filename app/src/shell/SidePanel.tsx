import { Suspense, useRef, useState } from "react";
import { useNarrow } from "./narrow";
import { extensions, type ShellContext } from "./extensions";

/** The pane beside the stage (the agent's, ⌘E). Drag its left edge to resize. */
export function SidePanel({ id, ctx, onClose }: { id: string; ctx: ShellContext; onClose(): void }) {
  const narrow = useNarrow();
  const def = extensions.panels.find((p) => p.id === id);
  const [width, setWidth] = useState(def?.width ?? 380);
  const start = useRef<{ x: number; w: number } | null>(null);
  if (!def) return null;
  const Panel = def.component;
  return (
    <aside className="side-panel" role={narrow ? "dialog" : undefined} aria-modal={narrow || undefined} aria-label={id === "agent" ? "Agent" : "Side panel"} style={{ width }}>
      <div
        className="side-panel-edge"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, w: width };
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const w = start.current.w + (start.current.x - e.clientX);
          setWidth(Math.max(def.minWidth ?? 300, Math.min(innerWidth * 0.6, w)));
        }}
        onPointerUp={() => (start.current = null)}
      />
      <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
        <Panel ctx={ctx} onClose={onClose} />
      </Suspense>
    </aside>
  );
}
