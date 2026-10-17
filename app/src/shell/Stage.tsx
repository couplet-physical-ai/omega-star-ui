import { Component, Suspense, memo, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Copy, RotateCcw, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { pages } from "../pages/registry";
import { asset, isHiddenKind } from "../omega/platform";
import type { PageProps } from "../pages/types";
import { TabGlyph } from "./Favicon";
import { activeSpace, orderedTabs } from "./session";
import { keys as shortcut } from "../ui/human";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { TabLabel } from "./TabLabel";
import { tabTip, tabTitleFor, useTabTitle } from "./tabTitle";
import { DesktopOnly } from "./DesktopOnly";
import type { Actions } from "./actions";
import "./stage.css";

/** Pages stay mounted for this many recently used tabs, like Copper keeping pages loaded. */
const AWAKE = 8;

/** "Copy details" for a bug report: what broke, where, and the stack (never shown on the surface). */
function details(tab: Tab, error: Error | null): string {
  return [
    `Omega Star · ${tab.title}`,
    `Page: ${tab.page.kind}${tab.page.params ? ` ${JSON.stringify(tab.page.params)}` : ""}`,
    error ? `Error: ${error.message}` : "",
    error?.stack ? `\n${error.stack}` : "",
  ].filter(Boolean).join("\n");
}

function CopyDetails({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn ghost"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => setDone(true), () => {})}
    >
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {done ? "Copied" : "Copy details"}
    </button>
  );
}

/** A page that throws: the rest of Omega Star is fine; try again, close the tab, or copy the details for a bug report. */
class Boundary extends Component<{ children: ReactNode; tab: Tab; onClose(): void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty stage-problem" role="alert">
        <div>
          <h2>This page hit a problem</h2>
          <p className="muted">Your other tabs are fine. Try again, or close this tab.</p>
          <div className="stage-actions">
            <button className="btn primary" onClick={() => this.setState({ error: null })}>
              <RotateCcw size={14} aria-hidden /> Try again
            </button>
            <button className="btn" onClick={this.props.onClose}>Close tab</button>
            <CopyDetails text={details(this.props.tab, this.state.error)} />
          </div>
        </div>
      </div>
    );
  }
}

/** A tab whose page this copy of Omega Star can't show: a desktop-only page in the browser, or one an update removed. */
function CantOpen({ tab, actions }: { tab: Tab; actions: Actions }) {
  const title = tabTitleFor(tab).title;
  if (isHiddenKind(tab.page.kind)) return <DesktopOnly title={title} page={tab.page} tabId={tab.id} />;
  return (
    <div className="empty stage-problem">
      <div>
        <h2>This page isn't available here</h2>
        <p className="muted">“{title}” was removed in an update.</p>
        <div className="stage-actions">
          <button className="btn primary" onClick={() => actions.call("tab_close", { id: tab.id })}>Close tab</button>
        </div>
        <details className="stage-details">
          <summary>Details</summary>
          <p className="muted">
            Page type <code>{tab.page.kind}</code>
          </p>
        </details>
      </div>
    </div>
  );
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
        // Both return nothing, so `useEffect(() => setTitle(x))` never hands React a cleanup that isn't one.
        setParams: (params: Record<string, string>) => void latest.current.actions.call("tab_update", { id: latest.current.tab.id, params }),
        setTitle: (title: string) => {
          if (title !== latest.current.tab.title) void latest.current.actions.call("tab_update", { id: latest.current.tab.id, title });
        },
        open: (page: PageProps["tab"]["page"], opts?: { pinned?: boolean }) =>
          latest.current.actions.call("tab_open", { page, parent: latest.current.tab.id, space: latest.current.space.id, pinned: opts?.pinned }),
      }),
      [],
    );
    const props: PageProps = useMemo(() => ({ tab, space, visible, ...cbs }), [tab, space, visible, cbs]);
    if (!Page) return <CantOpen tab={tab} actions={actions} />;
    return (
      <Boundary tab={tab} onClose={() => latest.current.actions.call("tab_close", { id: latest.current.tab.id })}>
        <Suspense fallback={<div className="page-loading" aria-busy="true" aria-label="Loading" />}>
          <Page {...props} />
        </Suspense>
      </Boundary>
    );
  },
  (a, b) => a.tab === b.tab && a.visible === b.visible && a.actions === b.actions && sameSpace(a.space, b.space),
);

function EmptyStage({ space, actions, session }: { space: Space; actions: Actions; session: Session }) {
  // A few of the space's own bookmarks, to start from.
  const picks = space.bookmarks.filter((b) => b.page.kind !== "web").slice(0, 3);
  return (
    <div className="stage-empty">
      <div className="stage-empty-inner">
        <img className="stage-mark" src={asset("/brand/logo-mark.svg")} alt="" width={52} height={51} draggable={false} />
        <h2>Nothing open in {space.name}</h2>
        {picks.length > 0 && (
          <div className="stage-picks">
            {picks.map((b) => (
              <button key={b.id} className="btn" onClick={() => actions.call("bookmark_open", { id: b.id, space: space.id })}>
                <Icon name={b.icon ?? iconForTab({ page: b.page })} size={14} /> {b.title}
              </button>
            ))}
          </div>
        )}
        <button className="btn primary" onClick={() => actions.palette("open")}>
          Open a page <kbd className="on-accent">{shortcut("mod+t")}</kbd>
        </button>
        {orderedTabs(session, space).length > 0 || session.spaces.some((s) => s.tabs.length) ? (
          <button className="btn ghost" onClick={() => actions.palette("switch")}>
            Jump to a tab <kbd>{shortcut("mod+k")}</kbd>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Keyboard on the split's divider: ← → in 5% steps, Home back to half and half. */
const STEP = 0.05;

function PaneTitle({ tab }: { tab: Tab }) {
  const t = useTabTitle(tab);
  return (
    <span className="pane-title" title={tabTip(t)}>
      <TabLabel t={t} className="pane-tt" />
    </span>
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

  const setSplit = (v: number) => {
    const x = Math.min(0.8, Math.max(0.2, Math.round(v * 100) / 100));
    box.current?.style.setProperty("--split", `${x * 100}%`);
    setRatio(x);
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
                <TabGlyph tab={tab} size={13} className="pane-icon" />
                <PaneTitle tab={tab} />
                <button className="pane-x" title={`Close the split (${shortcut("mod+\\")})`} aria-label="Close the split" onClick={() => actions.call("split_set", { space: sp.id })}>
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
      {split && (
        <div
          className="divider"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize the split"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(ratio * 100)}
          aria-valuetext={`Left ${Math.round(ratio * 100)}%`}
          title="Drag, or use ← → · double-click for half and half"
          onPointerDown={dragDivider}
          onDoubleClick={() => setSplit(0.5)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setSplit(ratio - STEP);
            else if (e.key === "ArrowRight") setSplit(ratio + STEP);
            else if (e.key === "Home") setSplit(0.5);
            else return;
            e.preventDefault();
          }}
        />
      )}
      {!shown.length && <EmptyStage space={sp} actions={actions} session={session} />}
    </main>
  );
}
