import { Component, Suspense, memo, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { pages } from "../pages/registry";
import { asset } from "../omega/platform";
import type { PageProps } from "../pages/types";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, modKey } from "./session";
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

/** The page's own space fields; the tab lists and active tab don't concern a page. */
const sameSpace = (a: Space, b: Space) =>
  a === b || (a.id === b.id && a.name === b.name && a.icon === b.icon && a.color === b.color && a.lifecycle === b.lifecycle);

interface HostProps {
  tab: Tab;
  space: Space;
  visible: boolean;
  actions: Actions;
}

/**
 * One mounted page. Memoised so an op on another tab doesn't re-render it: it renders again only
 * when its own tab object changes (useSession keeps unchanged tabs identical), when it is shown or
 * hidden, or when its space is renamed or recoloured. (So `space.tabs` / `activeTab` in a page's
 * props can be stale; pages that need the live lists read the session.)
 */
const PageHost = memo(
  function PageHost({ tab, space, visible, actions }: HostProps) {
    const Page = pages[tab.page.kind];
    // The callbacks read the latest tab through a ref, so they are stable for the page's life.
    const latest = useRef({ tab, space, actions });
    latest.current = { tab, space, actions };
    const cbs = useMemo(
      () => ({
        setParams: (params: Record<string, string>) => latest.current.actions.call("tab_update", { id: latest.current.tab.id, params }),
        setTitle: (title: string) =>
          title !== latest.current.tab.title && latest.current.actions.call("tab_update", { id: latest.current.tab.id, title }),
        open: (page: PageProps["tab"]["page"], opts?: { pinned?: boolean }) =>
          latest.current.actions.call("tab_open", { page, parent: latest.current.tab.id, space: latest.current.space.id, pinned: opts?.pinned }),
      }),
      [],
    );
    const props: PageProps = useMemo(() => ({ tab, space, visible, ...cbs }), [tab, space, visible, cbs]);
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
        <Suspense fallback={<div className="page-loading" aria-busy="true" aria-label="Loading" />}>
          <Page {...props} />
        </Suspense>
      </Boundary>
    );
  },
  (a, b) => a.tab === b.tab && a.visible === b.visible && a.actions === b.actions && sameSpace(a.space, b.space),
);

function EmptyStage({ space, actions }: { space: Space; actions: Actions }) {
  return (
    <div className="stage-empty">
      <div className="stage-empty-inner">
        <img className="stage-mark" src={asset("/brand/logo-mark.svg")} alt="" width={52} height={51} draggable={false} />
        <h2>Nothing open in {space.name}</h2>
        <p>Open one of our pages or an internal app as a tab in this space.</p>
        <button className="btn primary" onClick={() => actions.palette("open")}>
          Open a page <kbd className="on-accent">{modKey}T</kbd>
        </button>
        <button className="btn ghost" onClick={() => actions.palette("switch")}>
          Jump to a tab <kbd>{modKey}K</kbd>
        </button>
      </div>
    </div>
  );
}

export function Stage({ session, actions }: { session: Session; actions: Actions }) {
  const sp = activeSpace(session);
  const split = sp.split && (sp.activeTab === sp.split.left || sp.activeTab === sp.split.right) ? sp.split : null;
  const shown = split ? [split.left, split.right] : sp.activeTab ? [sp.activeTab] : [];
  const shownKey = shown.join();

  // Most recently shown first; anything closed drops out. Derived during render (not in an
  // effect), so a newly selected tab mounts in the same commit instead of one frame later.
  const prevAwake = useRef<string[]>([]);
  const awake = useMemo(() => {
    const next = [...shown, ...prevAwake.current.filter((id) => !shown.includes(id))]
      .filter((id) => session.tabsById[id])
      .slice(0, AWAKE);
    prevAwake.current = next;
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey, session.tabsById]);

  // The split ratio: live through a CSS variable while dragging, kept in state on release.
  const [ratio, setRatio] = useState(0.5);
  const box = useRef<HTMLElement>(null);
  const dragDivider = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    let v = ratio;
    el.classList.add("is-dragging");
    const move = (ev: PointerEvent) => {
      v = Math.min(0.8, Math.max(0.2, (ev.clientX - r.left) / r.width));
      el.style.setProperty("--split", `${v * 100}%`);
    };
    const up = () => {
      el.classList.remove("is-dragging");
      setRatio(v);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const spaceOf = (id: string) => session.spaces.find((s) => s.pinned.includes(id) || s.tabs.includes(id)) ?? sp;

  return (
    <main
      className={`stage${split ? " is-split" : ""}`}
      ref={box}
      style={split ? ({ "--split": `${ratio * 100}%` } as React.CSSProperties) : undefined}
    >
      {awake.map((id) => {
        const tab = session.tabsById[id];
        const slot = split ? (id === split.left ? "left" : id === split.right ? "right" : null) : shown[0] === id ? "full" : null;
        const focus = !!split && sp.activeTab === id;
        return (
          <section
            key={id}
            data-tab-id={id}
            className={`pane${slot ? ` shown ${slot}` : ""}${focus ? " focus" : ""}`}
            aria-hidden={!slot}
            onPointerDown={() => split && sp.activeTab !== id && actions.call("tab_select", { id })}
          >
            {split && slot && (
              <div className="pane-head">
                <Icon name={iconForTab(tab)} size={13} />
                <span className="pane-title">{tab.title}</span>
                <button className="pane-x" title={`Close the split (${modKey}\\)`} aria-label="Close the split" onClick={() => actions.call("split_set", { space: sp.id })}>
                  <X size={13} />
                </button>
              </div>
            )}
            <div className="pane-body">
              <PageHost tab={tab} space={spaceOf(id)} visible={!!slot} actions={actions} />
            </div>
          </section>
        );
      })}
      {split && <div className="divider" role="separator" aria-orientation="vertical" aria-label="Resize the split" onPointerDown={dragDivider} onDoubleClick={() => (box.current?.style.setProperty("--split", "50%"), setRatio(0.5))} />}
      {!shown.length && <EmptyStage space={sp} actions={actions} />}
    </main>
  );
}
