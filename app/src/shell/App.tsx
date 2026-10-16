import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { Bookmark, Space, SpaceColor, Tab } from "../omega";
import { newId } from "../omega/ops";
import { Palette, sessionCommands, type Command } from "./Palette";
import { bookmarkMenu, Menu, RenameDialog, SpaceDialog, spaceMenu, tabMenu, type MenuEntry } from "./Menus";
import { useArchiveSweep } from "./archive";
import { usePrefetchFavicons } from "./favicons";
import { Sidebar } from "./Sidebar";
import { Stage } from "./Stage";
import { TopBar } from "./TopBar";
import { PanelLeft } from "lucide-react";
import { activeSpace, isMac, modKey, orderedTabs, useSession } from "./session";
import type { Actions, PaletteMode } from "./actions";
import { useExtensions, type ShellContext } from "./extensions";
import { SidePanel } from "./SidePanel";
import { setAppearance, useAppearance } from "./appearance";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { prefetchPage } from "../pages/registry";
import { loadFeatures } from "./features";
import { isWebDeploy } from "../omega/platform";
import { isDesktop } from "../omega";
import { listenDeepLinks, openDeepLink, webEntityLink } from "./deepLink";
import { UpdateCorner } from "./updates/UpdatePill";
import { GalaxySky } from "./GalaxySky";
import { demoRoute } from "../pages/p3demo/presentation";

// Dialogs nobody needs for the first paint load on first use.
const Settings = lazy(() => import("./SettingsHost").then((m) => ({ default: m.Settings })));
import "./app-shell.css";

type Dialog =
  | { kind: "space"; space: Space }
  | { kind: "rename"; tab: Tab }
  | { kind: "settings"; section?: string }
  | null;

export function App() {
  const { session, call, error, clearError } = useSession();
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [mru, setMru] = useState<string[]>([]); // tabs most recently active, for ⌘\ split
  const [panel, setPanel] = useState<string | null>(null);
  const ext = useExtensions();
  const ctx: ShellContext | null = useMemo(() => (session ? { session, panel, setPanel } : null), [session, panel]);
  const appearance = useAppearance(); // applies theme, density, motion and sidebar width to <html>
  useArchiveSweep(session, call); // Copper's Today archive: at launch, every half hour, on space switch
  usePrefetchFavicons(session); // every space's sites' icons, at idle after launch

  const actions: Actions = useMemo(
    () => ({
      call,
      palette: setPalette,
      // Copper's New Easel: a fresh canvas document of its own (params.doc), under the line.
      newEasel: () => void call("tab_open", { page: { kind: "canvas", params: { doc: newId("c") } }, title: "Untitled easel" }),
      openWeb: (url: string) => void call("tab_open", { page: { kind: "web", params: { url } } }),
      settings: () => setDialog({ kind: "settings" }),
    }),
    [call],
  );

  const sp = session ? activeSpace(session) : null;

  // Startup timing: "omega:shell" is when the shell first commits with a session (read it with
  // performance.getEntriesByName("omega:shell")).
  const shellMarked = useRef(false);
  useLayoutEffect(() => {
    if (session && !shellMarked.current) {
      shellMarked.current = true;
      performance.mark?.("omega:shell");
      // After this frame paints: the agent pane, Jev, settings sections and the rest.
      requestAnimationFrame(() => setTimeout(loadFeatures, 0));
    }
  }, [session]);

  // Features (the agent pane's setup buttons) open Settings at a section with this event.
  useEffect(() => {
    const open = (e: Event) => {
      e.preventDefault();
      setDialog({ kind: "settings", section: (e as CustomEvent<{ section?: string }>).detail?.section });
    };
    addEventListener("omega:open-settings", open);
    return () => removeEventListener("omega:open-settings", open);
  }, []);

  // omegastar://open/{type}/{id} and omegastar://canvas/…: open (or select) the tab in the current space.
  const linkState = useRef({ session, call });
  linkState.current = { session, call };
  const hasSession = !!session;
  const demoOpened = useRef(false);
  useEffect(() => {
    if (isDesktop || !hasSession || demoOpened.current) return;
    const route = demoRoute(window.location.search);
    if (!route) return;
    demoOpened.current = true;
    const params = { view: route.view, ...(route.session ? { session: route.session } : {}) };
    void (async () => {
      await call("space_select", { id: "deployment" });
      if (route.view === "controller") await call("layout_set", { sidebarHidden: true });
      await call("tab_open", { page: { kind: "deploy.demo", params }, space: "deployment" });
    })();
  }, [hasSession, call]);
  useEffect(() => {
    if (!isDesktop || !hasSession) return;
    return listenDeepLinks((l) => {
      const { session, call } = linkState.current;
      if (session) void openDeepLink(session, call, l);
    });
  }, [hasSession]);

  // The web app opened at /app/e/{type}/{id}[#timeline]: open that record, then settle the URL back on /app/.
  useEffect(() => {
    if (!isWebDeploy || !hasSession) return;
    const l = webEntityLink(window.location);
    const { session, call } = linkState.current;
    if (!l || !session) return;
    void openDeepLink(session, call, l);
    history.replaceState(history.state, "", import.meta.env.BASE_URL);
  }, [hasSession]);

  // The whole window wears the space's colour.
  useEffect(() => {
    if (sp) document.documentElement.dataset.color = sp.color;
  }, [sp?.color]);

  // Once the shell is up and idle, fetch the code for this space's pinned pages, so the first
  // switch to each is instant.
  const pinnedKinds = session && sp ? sp.pinned.map((id) => session.tabsById[id]?.page.kind).join() : "";
  useEffect(() => {
    if (!pinnedKinds) return;
    const idle = (window as { requestIdleCallback?: (f: () => void, o?: object) => number }).requestIdleCallback;
    const go = () => pinnedKinds.split(",").forEach((k) => k && prefetchPage(k));
    const h = idle ? idle(go, { timeout: 3000 }) : window.setTimeout(go, 1200);
    return () => (idle ? (window as unknown as { cancelIdleCallback(h: number): void }).cancelIdleCallback(h) : clearTimeout(h));
  }, [pinnedKinds]);

  useEffect(() => {
    if (sp?.activeTab) setMru((m) => [sp.activeTab!, ...m.filter((x) => x !== sp.activeTab)].slice(0, 20));
  }, [sp?.activeTab]);

  // Keys: bound once; the handler reads the latest state through a ref, so a session event
  // doesn't re-bind window listeners.
  const keyState = useRef({ session, sp, call, mru, ctx, ext });
  keyState.current = { session, sp, call, mru, ctx, ext };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { session, sp, call, mru, ctx, ext } = keyState.current;
      if (!session || !sp) return;
      const tabs = orderedTabs(session, sp).map((t) => t.id);
      const cur = sp.activeTab;
      const spaces = session.spaces;
      const si = spaces.findIndex((s) => s.id === sp.id);

      const claimed = ctx && ext.commands.find((c) => c.match?.(e));
      if (claimed && ctx) {
        e.preventDefault();
        e.stopPropagation();
        claimed.run(ctx);
        return;
      }
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      let handled = true;
      if (mod && !e.shiftKey && !e.altKey && k === "t") setPalette("open");
      else if (mod && !e.shiftKey && k === "l") setPalette("open");
      else if (mod && !e.shiftKey && k === "k") setPalette("switch");
      else if (mod && e.shiftKey && k === "t") call("tab_reopen", {});
      else if (mod && !e.shiftKey && k === "w") cur && call("tab_close", { id: cur });
      else if (mod && !e.shiftKey && k === "d") cur && call("tab_pin", { id: cur, pinned: !sp.pinned.includes(cur) });
      else if (mod && e.shiftKey && k === "s") call("layout_set", { layout: session.layout === "column" ? "row" : "column" });
      else if (mod && !e.shiftKey && k === "s") call("layout_set", { sidebarHidden: !session.sidebarHidden });
      else if (mod && k === ",") setDialog({ kind: "settings" });
      else if (mod && k === "\\") {
        if (sp.split) call("split_set", { space: sp.id });
        else {
          const other = mru.find((id) => id !== cur && tabs.includes(id)) ?? tabs.find((id) => id !== cur);
          if (cur && other) call("split_set", { space: sp.id, left: cur, right: other });
        }
      } else if (mod && !e.altKey && /^[1-9]$/.test(e.key)) {
        const n = Number(e.key);
        const id = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
        if (id) call("tab_select", { id });
      } else if (e.ctrlKey && e.altKey && /^Digit[1-9]$/.test(e.code)) {
        const s = spaces[Number(e.code.slice(5)) - 1];
        if (s) call("space_select", { id: s.id });
      } else if (e.ctrlKey && e.key === "Tab" && tabs.length) {
        const i = cur ? tabs.indexOf(cur) : -1;
        call("tab_select", { id: tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length] });
      } else if (e.ctrlKey && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        call("space_select", { id: spaces[(si + (e.key === "ArrowLeft" ? -1 : 1) + spaces.length) % spaces.length].id });
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  // Stable for the shell's life (rows are memoised on them); they read the latest session.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const onTabMenu = useCallback(
    (tab: Tab, e: MouseEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: tabMenu(session, tab, actions, (t) => setDialog({ kind: "rename", tab: t })) });
    },
    [actions],
  );
  const onSpaceMenu = useCallback(
    (space: Space, e: MouseEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: spaceMenu(session, space, actions, (s) => setDialog({ kind: "space", space: s })) });
    },
    [actions],
  );
  const onBookmarkMenu = useCallback(
    (bookmark: Bookmark, spaceId: string, e: MouseEvent) => {
      const session = sessionRef.current;
      const space = session?.spaces.find((s) => s.id === spaceId);
      if (!session || !space) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: bookmarkMenu(session, bookmark, space, actions) });
    },
    [actions],
  );

  // Built only while the palette is open: with hundreds of tabs this is the costliest thing a
  // session event could trigger, and nobody sees it with the palette closed.
  const commands: Command[] = useMemo(() => {
    if (!palette || !session || !sp) return [];
    const cur = sp.activeTab;
    return [
      ...sessionCommands(session, call),
      { id: "cmd:new-easel", title: "New easel", hint: "A fresh canvas of its own", icon: "pen-tool", group: "Commands", run: () => actions.newEasel() },
      { id: "cmd:edit-space", title: `Edit ${sp.name}`, icon: "pen-tool", group: "Commands", run: () => setDialog({ kind: "space", space: sp }) },
      { id: "cmd:reopen", title: "Reopen closed tab", keys: `${modKey}⇧T`, icon: "circle", group: "Commands", run: () => call("tab_reopen", {}) },
      { id: "cmd:layout", title: session.layout === "column" ? "Tabs across the top" : "Tabs down the side", keys: `${modKey}⇧S`, icon: "layout-dashboard", group: "Commands", run: () => call("layout_set", { layout: session.layout === "column" ? "row" : "column" }) },
      { id: "cmd:sidebar", title: session.sidebarHidden ? "Show the sidebar" : "Hide the sidebar", keys: `${modKey}S`, icon: "layout-dashboard", group: "Commands", run: () => call("layout_set", { sidebarHidden: !session.sidebarHidden }) },
      ...(sp.split
        ? [{ id: "cmd:unsplit", title: "Close the split", keys: `${modKey}\\`, icon: "layout-dashboard", group: "Commands", run: () => call("split_set", { space: sp.id }) } as Command]
        : orderedTabs(session, sp)
            .filter((t) => t.id !== cur)
            .map((t): Command => ({ id: `cmd:split:${t.id}`, title: `Split with ${t.title}`, icon: "layout-dashboard", group: "Commands", run: () => cur && call("split_set", { space: sp.id, left: cur, right: t.id }) }))),
      ...(cur ? [{ id: "cmd:pin", title: sp.pinned.includes(cur) ? "Unpin tab" : "Pin tab", keys: `${modKey}D`, icon: "star", group: "Commands", run: () => call("tab_pin", { id: cur, pinned: !sp.pinned.includes(cur) }) } as Command] : []),
      { id: "cmd:settings", title: "Settings", keys: `${modKey},`, icon: "wrench", group: "Commands", run: () => setDialog({ kind: "settings" }) },
      ...(["system", "light", "dark"] as const)
        .filter((t) => t !== appearance.theme)
        .map((t): Command => ({ id: `cmd:theme:${t}`, title: t === "system" ? "Match the system theme" : t === "dark" ? "Dark theme" : "Light theme", hint: "Appearance", icon: t === "dark" ? "moon" : t === "light" ? "sun" : "monitor", group: "Commands", run: () => setAppearance({ theme: t }) })),
      { id: "cmd:density", title: appearance.density === "compact" ? "Comfortable density" : "Compact density", hint: "Appearance", icon: "rows", group: "Commands", run: () => setAppearance({ density: appearance.density === "compact" ? "comfortable" : "compact" }) },
      ...ext.commands
        .filter((c) => !c.hidden)
        .map((c): Command => ({ id: `ext:${c.id}`, title: c.title, keys: c.keys, icon: c.icon, group: "Commands", run: () => ctx && c.run(ctx) })),
    ];
  }, [palette, session, sp, call, actions, ext, ctx, appearance]);

  if (!session || !sp)
    return (
      <div className="boot" data-tauri-drag-region>
        {error ?? ""}
      </div>
    );

  const column = session.layout === "column";
  return (
    <div className={`shell ${column ? "is-column" : "is-row"}`}>
      {sp && appearance.chrome === "galactic" && <GalaxySky space={sp} index={session!.spaces.findIndex((x) => x.id === sp.id)} />}
      {column && !session.sidebarHidden && (
        <Sidebar session={session} actions={actions} onContextMenu={onTabMenu} onSpaceMenu={onSpaceMenu} onBookmarkMenu={onBookmarkMenu} />
      )}
      <div className="main">
        {!column && <TopBar session={session} actions={actions} onContextMenu={onTabMenu} onSpaceMenu={onSpaceMenu} />}
        {column && session.sidebarHidden && (
          <div className={`drag-strip${isMac ? " mac" : ""}${hasOwnWindowControls() ? " own-controls" : ""}`} data-tauri-drag-region="deep">
            <button className="side-icon-btn" title={`Show the sidebar (${modKey}S)`} aria-label="Show the sidebar" onClick={() => call("layout_set", { sidebarHidden: false })}>
              <PanelLeft size={15} />
            </button>
            <span className="spacer" />
            {hasOwnWindowControls() && <WindowControls />}
          </div>
        )}
        <div className="stage-row">
          <div className="stage-wrap">
            <Stage session={session} actions={actions} />
            {ctx && ext.overlays.length > 0 && (
              <div className="overlays">
                <Suspense fallback={null}>
                  {ext.overlays.map((o) => (
                    <o.component key={o.id} ctx={ctx} />
                  ))}
                </Suspense>
              </div>
            )}
          </div>
          {ctx && panel && <SidePanel id={panel} ctx={ctx} onClose={() => setPanel(null)} />}
        </div>
      </div>

      {column && session.sidebarHidden && !isWebDeploy && <UpdateCorner color={sp.color} />}
      {palette && <Palette mode={palette} session={session} commands={commands} openWeb={actions.openWeb} onClose={() => setPalette(null)} />}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {dialog?.kind === "space" && (
        <SpaceDialog
          space={dialog.space}
          onCancel={() => setDialog(null)}
          onDone={(v: { name: string; icon: string; color: SpaceColor }) => {
            setDialog(null);
            call("space_update", { id: dialog.space.id, ...v });
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <RenameDialog
          tab={dialog.tab}
          onCancel={() => setDialog(null)}
          onDone={(title) => {
            setDialog(null);
            call("tab_update", { id: dialog.tab.id, title });
          }}
        />
      )}
      {dialog?.kind === "settings" && (
        <Suspense fallback={null}>
          <Settings session={session} actions={actions} section={dialog.section} onClose={() => setDialog(null)} />
        </Suspense>
      )}
      {error && (
        <div className="toast" role="status">
          <span className="toast-dot" aria-hidden />
          <span className="toast-text">{error}</span>
          <button onClick={clearError}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
