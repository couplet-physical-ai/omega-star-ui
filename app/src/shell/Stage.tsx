import { Component, Suspense, memo, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Bot, Check, ChevronLeft, ChevronRight, Copy, Link2, RotateCcw, X } from "lucide-react";
import { currentCatalog, type PageRef, type Session, type Space, type Tab } from "../omega";
import { landingKind, navHome } from "../omega/ops";
import { pages } from "../pages/registry";
import { asset, isHiddenKind } from "../omega/platform";
import type { PageProps } from "../pages/types";
import { PlatformPageHost, isPlatformKind } from "../platform/pageHost";
import { TabGlyph } from "./Favicon";
import { activeSpace } from "./session";
import { keys as shortcut } from "../ui/human";
import { Icon } from "./Icon";
import { TabLabel } from "./TabLabel";
import { tabTip, tabTitleFor, useTabTitle } from "./tabTitle";
import { DesktopOnly } from "./DesktopOnly";
import { PortalHost } from "../../../packages/omegastar-ui/src/primitives/Dialog";
import { copyViewLink } from "./share/copy";
import { linkFor } from "./share/linkFor";
import { COPY_LINK_KEYS } from "./share/keys";
import { isGlobalKind, navLabel, navTabs, openNav, originKind, spaceNavItems } from "./nav";
import type { Actions } from "./actions";
import { isDocsKind } from "./docsMode";
import { noteDocsView, takeDocsStep, useDocsHistory, useDocsTrail, type DocsCrumb } from "./docsTrail";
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

/** A page that throws: the rest of Omega Star is fine; try again, close the page, or copy the details for a bug report. */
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
          <p className="muted">The rest of Omega Star is fine. Try again, or close this page.</p>
          <div className="stage-actions">
            <button className="btn primary" onClick={() => this.setState({ error: null })}>
              <RotateCcw size={14} aria-hidden /> Try again
            </button>
            <button className="btn" onClick={this.props.onClose}>Close page</button>
            <CopyDetails text={details(this.props.tab, this.state.error)} />
          </div>
        </div>
      </div>
    );
  }
}

/** A page this copy of Omega Star can't show: a desktop-only page in the browser, or one an update removed. */
function CantOpen({ tab, actions }: { tab: Tab; actions: Actions }) {
  const title = tabTitleFor(tab).title;
  if (isHiddenKind(tab.page.kind)) return <DesktopOnly title={title} page={tab.page} tabId={tab.id} />;
  return (
    <div className="empty stage-problem">
      <div>
        <h2>This page isn't available here</h2>
        <p className="muted">“{title}” was removed in an update.</p>
        <div className="stage-actions">
          <button className="btn primary" onClick={() => actions.call("tab_close", { id: tab.id })}>Close page</button>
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
  /** The live session (a stable ref, so it never re-renders the page). */
  live: MutableRefObject<Session>;
}

/**
 * A page's `open()`: a nav page (Work orders, a Dashboard, with or without a view such as a stage)
 * goes to its one tab in the space whose nav lists it (openNav); a record (a lot, a canvas doc)
 * opens under this page.
 */
function openFrom(live: Session, actions: Actions, from: Tab, space: Space, page: PageRef) {
  const target = navHome(currentCatalog(), space.id, page);
  if (target) return void openNav(live, actions.call, page.kind, target, page.params);
  void actions.call("tab_open", { page, parent: from.id, space: space.id });
}

/**
 * One mounted page. Memoised so an op on another tab doesn't re-render it: it renders again only
 * when its own tab object changes (useSession keeps unchanged tabs identical), when it is shown or
 * hidden, or when its space is renamed or recoloured. (So `space.tabs` / `activeTab` in a page's
 * props can be stale; pages that need the live lists read the session.)
 */
const PageHost = memo(
  function PageHost({ tab, space, visible, actions, live }: HostProps) {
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
        // (A page may still pass { pinned }: nothing is pinned any more, so it is ignored.)
        open: (page: PageRef) => openFrom(live.current, latest.current.actions, latest.current.tab, latest.current.space, page),
      }),
      [], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const props: PageProps = useMemo(() => ({ tab, space, visible, ...cbs }), [tab, space, visible, cbs]);
    const platform = !Page && isPlatformKind(tab.page.kind);
    if (!Page && !platform) return <CantOpen tab={tab} actions={actions} />;
    const close = () => void latest.current.actions.call("tab_close", { id: latest.current.tab.id });
    return (
      <Boundary tab={tab} onClose={close}>
        <Suspense fallback={<div className="page-loading" aria-busy="true" aria-label="Loading" />}>
          {Page ? <Page {...props} /> : <PlatformPageHost {...props} onClose={close} />}
        </Suspense>
      </Boundary>
    );
  },
  (a, b) => a.tab === b.tab && a.visible === b.visible && a.actions === b.actions && sameSpace(a.space, b.space),
);

function EmptyStage({ space, actions, session }: { space: Space; actions: Actions; session: Session }) {
  // The space's own pages, to start from (its Dashboard first).
  const picks = spaceNavItems(space.id).slice(0, 4);
  return (
    <div className="stage-empty">
      <div className="stage-empty-inner">
        <img className="stage-mark" src={asset("/brand/logo-mark.svg")} alt="" width={52} height={51} draggable={false} />
        <h2>Nothing open in {space.name}</h2>
        {picks.length > 0 && (
          <div className="stage-picks">
            {picks.map((p) => (
              <button key={p.kind} className="btn" onClick={() => void openNav(session, actions.call, p.kind, space.id)}>
                <Icon name={p.icon} size={14} /> {p.label}
              </button>
            ))}
          </div>
        )}
        <button className="btn primary" onClick={() => actions.palette("switch")}>
          Search <kbd className="on-accent">{shortcut("mod+k")}</kbd>
        </button>
      </div>
    </div>
  );
}

/** One step of the stage bar's trail: a nav page it links to (`kind`), or the page in front (no `kind`). */
export interface Crumb {
  label: string;
  kind?: string;
}

/**
 * Where the page in front sits, for the stage bar: `Space › Page` for a nav page (a global one is
 * just "Home"); a record adds the page it came from and goes back (`‹ Back · Space › Origin ›`,
 * then its own title, which the bar draws from the tab).
 */
export function stageTrail(session: Session, sp: Space, tab: Tab | null): { back: boolean; trail: Crumb[] } {
  const spaceCrumb: Crumb = { label: sp.name, kind: "space.home" };
  if (!tab) return { back: false, trail: [{ label: sp.name }] };
  const kind = tab.page.kind;
  if (navTabs(session, sp).get(kind)?.id === tab.id) {
    if (isGlobalKind(kind)) return { back: false, trail: [{ label: navLabel(kind) }] };
    return { back: false, trail: [spaceCrumb, { label: navLabel(kind, sp.id) }] };
  }
  const origin = originKind(session, sp, tab);
  if (origin && isGlobalKind(origin)) return { back: true, trail: [{ label: navLabel(origin), kind: origin }] };
  const landing = landingKind(currentCatalog(), sp.id);
  const from = origin && origin !== landing ? [{ label: navLabel(origin, sp.id), kind: origin }] : [];
  return { back: true, trail: [spaceCrumb, ...from] };
}

/** The record in front, by its title in words (never its code); the code is in the tooltip. */
function RecordCrumb({ tab, space }: { tab: Tab; space: string }) {
  const t = useTabTitle(tab);
  return (
    <span className="crumb here" aria-current="page" title={tabTip(t, { space })}>
      <TabLabel t={t} className="crumb-tt" />
    </span>
  );
}

/** Docs' views say where they are themselves: Docs › space › parent pages › page (./docsTrail.ts). */
function DocsCrumbs({ session, space, tab, actions }: { session: Session; space: Space; tab: Tab; actions: Actions }) {
  const crumbs = useDocsTrail(tab.id);
  const nav = useDocsHistory(space.id);
  useEffect(() => noteDocsView(space.id, tab.page), [space.id, tab.page]);
  const step = (dir: -1 | 1) => {
    const ref = takeDocsStep(space.id, dir);
    if (ref) void openNav(session, actions.call, ref.kind, space.id, ref.params ?? {});
  };
  const trail: DocsCrumb[] = [{ label: "Docs", to: tab.page.kind === "docs.home" ? undefined : { kind: "docs.home" } }, ...(crumbs ?? [])];
  const last = trail.length - 1;
  return (
    <nav className="crumbs" aria-label="You are here">
      {(nav.back || nav.forward) && (
        <span className="docs-steps">
          <button className="side-icon-btn" aria-label="Back" title={`Back (${shortcut("mod+[")})`} disabled={!nav.back} onClick={() => step(-1)}>
            <ChevronLeft size={15} />
          </button>
          <button className="side-icon-btn" aria-label="Forward" title={`Forward (${shortcut("mod+]")})`} disabled={!nav.forward} onClick={() => step(1)}>
            <ChevronRight size={15} />
          </button>
        </span>
      )}
      {trail.map((c, i) => (
        <span key={`${i}:${c.label}`} className="crumb-step">
          {i > 0 && <ChevronRight size={12} className="crumb-sep" aria-hidden />}
          {c.to && i < last ? (
            <button className="crumb" onClick={() => void openNav(session, actions.call, c.to!.kind, space.id, c.to!.params ?? {})}>
              {c.icon && c.icon !== "lock" && <span className="crumb-icon" aria-hidden>{c.icon}</span>}
              {c.label || "Untitled"}
            </button>
          ) : (
            <span className="crumb here" aria-current={i === last ? "page" : undefined}>
              {c.icon && c.icon !== "lock" && <span className="crumb-icon" aria-hidden>{c.icon}</span>}
              {c.label || "Untitled"}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

/**
 * The slim bar over every page: where you are (`Space › Page`, a record adds `‹ Back` and the page
 * it came from; the space goes to its Dashboard), then Copy link and the agent pane. Never a
 * title: each page draws its own header under it.
 */
export function StageBar({
  session, space, tab, actions, agent,
}: { session: Session; space: Space; tab: Tab | null; actions: Actions; agent?: { open: boolean; toggle(): void } }) {
  const { back, trail } = stageTrail(session, space, tab);
  const goBack = () => {
    if (!tab) return;
    const parent = tab.parent ? session.tabsById[tab.parent] : undefined;
    if (parent) return void actions.call("tab_select", { id: parent.id });
    void openNav(session, actions.call, trail[trail.length - 1]?.kind ?? "space.home", space.id);
  };
  const link = tab && linkFor({ page: tab.page, space: space.id }) ? tab : null;
  const last = trail.length - 1;
  if (tab && isDocsKind(tab.page.kind))
    return (
      <div className="stage-bar">
        <DocsCrumbs session={session} space={space} tab={tab} actions={actions} />
        <StageTools link={link} space={space} agent={agent} />
      </div>
    );
  return (
    <div className="stage-bar">
      {back && (
        <button className="stage-back" onClick={goBack} title="Back to where you opened this">
          <ChevronLeft size={15} aria-hidden /> Back
        </button>
      )}
      <nav className="crumbs" aria-label="You are here">
        {trail.map((c, i) => (
          <span key={`${i}:${c.label}`} className="crumb-step">
            {i > 0 && <ChevronRight size={12} className="crumb-sep" aria-hidden />}
            {c.kind ? (
              <button className="crumb" onClick={() => void openNav(session, actions.call, c.kind!, space.id)}>
                {c.label}
              </button>
            ) : (
              <span className="crumb here" aria-current={!back && i === last ? "page" : undefined}>{c.label}</span>
            )}
          </span>
        ))}
        {back && tab && (
          <span className="crumb-step">
            <ChevronRight size={12} className="crumb-sep" aria-hidden />
            <RecordCrumb tab={tab} space={space.name} />
          </span>
        )}
      </nav>
      <StageTools link={link} space={space} agent={agent} />
    </div>
  );
}

/** Copy link and the agent pane, on the right of the bar. */
function StageTools({ link, space, agent }: { link: Tab | null; space: Space; agent?: { open: boolean; toggle(): void } }) {
  return (
    <span className="stage-bar-tools">
      {link && (
        <button
          className="side-icon-btn"
          aria-label="Copy link"
          title={`Copy link (${COPY_LINK_KEYS})`}
          onClick={() => void copyViewLink({ page: link.page, space: space.id })}
        >
          <Link2 size={15} />
        </button>
      )}
      {agent && (
        <button
          className="side-icon-btn"
          aria-label="Agent"
          aria-pressed={agent.open}
          title={`Agent (${shortcut("mod+e")})`}
          onClick={agent.toggle}
        >
          <Bot size={15} />
        </button>
      )}
    </span>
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

export function Stage({ session, actions, agent }: { session: Session; actions: Actions; agent?: { open: boolean; toggle(): void } }) {
  const sp = activeSpace(session);
  const live = useRef(session);
  live.current = session;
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
  const box = useRef<HTMLDivElement>(null);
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

  const front = sp.activeTab ? session.tabsById[sp.activeTab] ?? null : null;
  return (
    <main className={`stage${split ? " is-split" : ""}`}>
      <StageBar session={session} space={sp} tab={front} actions={actions} agent={agent} />
      <div
        className="stage-panes"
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
                <PortalHost>
                  <PageHost tab={tab} space={spaceOf(id)} visible={!!slot} actions={actions} live={live} />
                </PortalHost>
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
      </div>
    </main>
  );
}
