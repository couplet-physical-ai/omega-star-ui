import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { pages } from "../pages/registry";
import type { PageProps } from "../pages/types";
import { activeSpace } from "./session";
import type { Actions } from "./actions";
import "./stage.css";

/** Pages stay mounted for this many recently used tabs, like Copper keeping pages loaded. */
const AWAKE = 8;

class Boundary extends Component<{ children: ReactNode; title: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty">
        <div>
          <h2>{this.props.title} stopped</h2>
          <p className="mono muted">{this.state.error.message}</p>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}

function PageHost({ tab, space, visible, actions }: { tab: Tab; space: Space; visible: boolean; actions: Actions }) {
  const Page = pages[tab.page.kind];
  const props: PageProps = useMemo(
    () => ({
      tab,
      space,
      visible,
      setParams: (params) => actions.call("tab_update", { id: tab.id, params }),
      setTitle: (title) => title !== tab.title && actions.call("tab_update", { id: tab.id, title }),
      open: (page, opts) => actions.call("tab_open", { page, parent: tab.id, space: space.id, pinned: opts?.pinned }),
    }),
    [tab, space, visible, actions],
  );
  if (!Page)
    return (
      <div className="empty">
        <div>
          <h2>Can't open “{tab.title}”</h2>
          <p className="muted">
            This tab is a <span className="mono">{tab.page.kind}</span> page, which this build of Omega Star doesn't have.
          </p>
        </div>
      </div>
    );
  return (
    <Boundary title={tab.title}>
      <Suspense fallback={<div className="page-loading" />}>
        <Page {...props} />
      </Suspense>
    </Boundary>
  );
}

export function Stage({ session, actions }: { session: Session; actions: Actions }) {
  const sp = activeSpace(session);
  const split = sp.split && (sp.activeTab === sp.split.left || sp.activeTab === sp.split.right) ? sp.split : null;
  const shown = split ? [split.left, split.right] : sp.activeTab ? [sp.activeTab] : [];

  // Most recently shown first; anything closed drops out.
  const [awake, setAwake] = useState<string[]>([]);
  useEffect(() => {
    setAwake((prev) => {
      const next = [...shown, ...prev.filter((id) => !shown.includes(id))].filter((id) => session.tabsById[id]);
      return next.slice(0, AWAKE);
    });
  }, [shown.join(), session.tabsById]);

  const [ratio, setRatio] = useState(0.5);
  const box = useRef<HTMLDivElement>(null);
  const dragDivider = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => setRatio(Math.min(0.8, Math.max(0.2, (ev.clientX - r.left) / r.width)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const spaceOf = (id: string) => session.spaces.find((s) => s.pinned.includes(id) || s.tabs.includes(id)) ?? sp;

  if (!shown.length)
    return (
      <main className="stage">
        <div className="empty">
          <div>
            <h2>No tab open in {sp.name}</h2>
            <p className="muted">Open a page with the field in the sidebar.</p>
            <button className="btn primary" onClick={() => actions.palette("open")}>
              Open a page
            </button>
          </div>
        </div>
      </main>
    );

  return (
    <main className={`stage ${split ? "is-split" : ""}`} ref={box}>
      {awake.map((id) => {
        const tab = session.tabsById[id];
        const slot = split ? (id === split.left ? "left" : id === split.right ? "right" : null) : shown[0] === id ? "full" : null;
        const style =
          slot === "left"
            ? { left: 0, width: `calc(${ratio * 100}% - 3px)` }
            : slot === "right"
              ? { left: `calc(${ratio * 100}% + 3px)`, right: 0 }
              : undefined;
        return (
          <section
            key={id}
            className={`pane ${slot ? "shown" : ""} ${split && sp.activeTab === id ? "focus" : ""}`}
            style={style}
            aria-hidden={!slot}
            onPointerDown={() => split && sp.activeTab !== id && actions.call("tab_select", { id })}
          >
            {split && slot && (
              <div className="pane-head">
                <span>{tab.title}</span>
                <button
                  className="btn ghost icon"
                  title="Close split"
                  onClick={() => actions.call("split_set", { space: sp.id })}
                >
                  <X />
                </button>
              </div>
            )}
            <div className="pane-body">
              <PageHost tab={tab} space={spaceOf(id)} visible={!!slot} actions={actions} />
            </div>
          </section>
        );
      })}
      {split && <div className="divider" style={{ left: `calc(${ratio * 100}% - 3px)` }} onPointerDown={dragDivider} />}
    </main>
  );
}
