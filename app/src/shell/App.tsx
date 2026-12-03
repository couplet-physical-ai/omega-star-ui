import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { Session, Tab } from "../omega";
import { Palette, sessionCommands, tabKind, type Command } from "./Palette";
import { Menu, rowMenu, type MenuEntry } from "./Menus";
import { useArchiveSweep } from "./archive";
import { usePrefetchFavicons } from "./favicons";
import { Sidebar } from "./Sidebar";
import { Stage } from "./Stage";
import { DemoChip } from "../demo/DemoChip";
import { PanelLeft } from "lucide-react";
import { activeSpace, isMac, orderedTabs, useSession } from "./session";
import { keys as shortcut } from "../ui/human";
import { inBrowser, shownKeys, twinOf } from "./browserKeys";
import "./fullscreen"; // View › Enter Full Screen in a browser (⌘K, ⌃⌘F)
import { tabTitleFor, useTabTitle } from "./tabTitle";
import { TabGlyph } from "./Favicon";
import { openNav, spaceNav, visibleSpaces } from "./nav";
import { useLayout, useMe } from "../platform/layout/hooks";
import { AdminHost, adminCommands, closingAdmin, isAdminLink, requestAdmin, useAdminShown } from "../platform/admin";
import { rememberCode } from "./recordCodes";
import { useRecent } from "../pages/entity/recent";
import { useNarrow } from "./narrow";
import { HiddenSidebarBar, NarrowBar } from "./NarrowBar";
import { OnChrome } from "./Favicon";
import { UndoToast } from "./UndoToast";
import type { Actions, PaletteMode } from "./actions";
import { isDocsKind } from "./docsMode";
import { useExtensions, type ShellContext } from "./extensions";
import { SidePanel } from "./SidePanel";
import { setAppearance, useAppearance } from "./appearance";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { prefetchPage } from "../pages/registry";
import { loadFeatures } from "./features";
import { addLinkOrigin, drainLinks, openDeepLink, openWhenReady, type LinkShell } from "./deepLink";
import { showLinkToast } from "./share/toast";
import { currentMe, refreshLayout, subscribeMe } from "../platform/layout/store";
import { personOf, setDocsWho } from "./docsHost";
import { mirror } from "../omega/data";
import { currentLayout } from "../platform/layout/hooks";
import { copyViewLink, interceptLinkClicks, setShareServer, setShareSession, startPresence, useAddressSync, withOurLinks } from "./share";
import { agentApi } from "./agent/api";
import { currentCatalog, isDesktop, omega } from "../omega";
import { isMobileApp, isWebDeploy } from "../omega/platform";

import { UpdateCorner } from "./updates/UpdatePill";
import { GalaxySky } from "./GalaxySky";
import { TabSwitcherSheet } from "./phone/TabSwitcherSheet";

// Dialogs nobody needs for the first paint load on first use.
const Settings = lazy(() => import("./SettingsHost").then((m) => ({ default: m.Settings })));
import "./app-shell.css";
import "./phone/phone.css";

/** Home: the glance over every space (the first row of the sidebar). */
const HOME_KIND = "exodyne.glance";

/** The browser tab, its history entry and bookmark name what the tab in front shows ("P3 #0088 · Omega Star"). */
function DocumentTitle({ session }: { session: Session }) {
  const sp = activeSpace(session);
  const tab = sp.activeTab ? session.tabsById[sp.activeTab] : undefined;
  return tab ? <TabDocumentTitle tab={tab} /> : <SetTitle title="Omega Star" />;
}
function TabDocumentTitle({ tab }: { tab: Tab }) {
  const t = useTabTitle(tab);
  return <SetTitle title={t.title ? `${t.title} · Omega Star` : "Omega Star"} />;
}
function SetTitle({ title }: { title: string }) {
  useEffect(() => void (document.title = title), [title]);
  return null;
}

/** Records shown on screen (the finder's recent list) teach their codes to the tab titles and ⌘K. */
function LearnRecordCodes() {
  const recent = useRecent();
  useEffect(() => recent.forEach((r) => rememberCode(r.type, r.id, r.code)), [recent]);
  return null;
}

type Dialog = { kind: "settings"; section?: string } | null;

setDocsWho({
  // The web build keeps the last verified person id too (omega/data/webDisk.ts), so Docs knows them offline.
  person: () => personOf(currentMe()?.person.id, mirror.status, isDesktop || isWebDeploy),
  signedIn: () => (mirror.meta.statusKnown ? mirror.status.signedIn : null),
  watch: (fn) => {
    const offMe = subscribeMe(fn);
    const offStatus = mirror.subscribeStatus(fn);
    return () => (offMe(), offStatus());
  },
});

/** ⌘[ / ⌘] (Ctrl off the Mac), or Alt+←/→ off the Mac: Back and Forward in Docs. */
const docsStepKey = (e: KeyboardEvent, mod: boolean) =>
  (mod && !e.shiftKey && !e.altKey && (e.key === "[" || e.key === "]")) || (!isMac && e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"));

// Docs' history lives with Docs (./docsTrail.ts, loaded by any Docs view): nothing here until Docs is in front.
function stepDocs(session: Session, space: string, call: Actions["call"], dir: -1 | 1) {
  void import("./docsTrail").then(({ takeDocsStep }) => {
    const ref = takeDocsStep(space, dir);
    if (ref) void openNav(session, call, ref.kind, space, ref.params ?? {});
  });
}

/** A key typed in a Docs page's editor (text the editor owns), where app shortcuts wait for the editor. */
export const inDocsEditor = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest(".dx-page [contenteditable='true']");

export function App() {
  const { session, call: sessionCall, error, clearError } = useSession();
  // Bringing a page to the front (a row, ⌘K, a key, a link) closes the admin portal.
  const call = useMemo(() => closingAdmin(sessionCall), [sessionCall]);
  const me = useMe();
  const adminShown = useAdminShown();
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label?: string } | null>(null);
  const narrow = useNarrow();
  const [drawer, setDrawer] = useState(false); // narrow windows: the sidebar as a drawer over the page
  const [tabSheet, setTabSheet] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [mru, setMru] = useState<string[]>([]); // pages most recently in front, for ⌘\ split
  const [panel, setPanel] = useState<string | null>(null);
  const ext = useExtensions();
  const ctx: ShellContext | null = useMemo(() => (session ? { session, panel, setPanel } : null), [session, panel]);
  const appearance = useAppearance(); // applies theme, density, motion and sidebar width to <html>
  useArchiveSweep(session, call); // Copper's Today archive: at launch, every half hour, on space switch
  usePrefetchFavicons(session); // every space's sites' icons, at idle after launch

  // An Omega Star link a page opens as a site opens as our own page instead.
  const liveSession = useRef(session);
  liveSession.current = session;
  const linkCall = useMemo(() => withOurLinks(call, () => liveSession.current), [call]);
  const actions: Actions = useMemo(
    () => ({
      call: linkCall,
      palette: setPalette,
      settings: () => {
        setDrawer(false);
        setTabSheet(false);
        setDialog({ kind: "settings" });
      },
    }),
    [linkCall],
  );

  const sp = session ? activeSpace(session) : null;
  // The layout (./nav.ts) orders, renames and hides spaces and pages; a new one redraws the shell.
  useLayout();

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

  // omegastar://… links (desktop) and /app/e/{type}/{id} (web) wait in deepLink.ts from boot; the shell
  // only mounts signed in, so here each opens (or selects, at its top) its tab in the current space.
  const linkState = useRef({ session, call });
  linkState.current = { session, call };
  const hasSession = !!session;
  useEffect(() => {
    if (!hasSession) return;
    // A plugin's page or space may join the catalog only with the next layout fetch (a cold start): the link waits.
    const shell: LinkShell = {
      catalog: currentCatalog,
      layout: currentLayout,
      refresh: refreshLayout,
      session: () => linkState.current.session,
      latest: omega.session,
      call: (op, args) => linkState.current.call(op, args),
      toast: showLinkToast,
    };
    const stop = drainLinks((l) => (isAdminLink(l) ? requestAdmin() : openWhenReady(shell, l)));
    // Our links clicked anywhere in the shell (agent replies, notes) open here, not in a browser.
    const unclick = interceptLinkClicks((l) => {
      if (isAdminLink(l)) return requestAdmin();
      const { session, call } = linkState.current;
      if (session) void openDeepLink(session, call, l);
    }, { desktop: isDesktop });
    return () => (stop(), unclick());
  }, [hasSession]);

  // In a browser the address bar names what the focused tab shows, so a reload or a pasted
  // address comes back to it (replaceState: no reload, no history entries).
  useAddressSync(session, { enabled: !isDesktop && !adminShown, base: import.meta.env.BASE_URL });

  // ⌘⇧C (./share): the focused tab, and the server links start with (Settings › Omegastar).
  setShareSession(() => liveSession.current);
  useEffect(() => {
    const apply = (s: { omegastar: { url: string } }) => (setShareServer(s.omegastar.url), addLinkOrigin(s.omegastar.url));
    agentApi.settings().then(apply, () => {});
    return agentApi.onSettings(apply);
  }, []);

  // Desktop: Edit › Copy Link to This View asks through an event; the signed-in app reports itself
  // (POST /me/desktop-apps) so the web app knows to hand links over.
  useEffect(() => {
    if (!isDesktop) return;
    void startPresence();
    let dead = false;
    let unlisten: (() => void) | null = null;
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen("copy_view_link", () => void copyViewLink()))
      .then((u) => (dead ? u() : (unlisten = u)));
    return () => {
      dead = true;
      unlisten?.();
    };
  }, []);

  // The whole window wears the space's colour.
  useEffect(() => {
    if (sp) document.documentElement.dataset.color = sp.color;
  }, [sp?.color]);

  // Once the shell is up and idle, fetch the code for this space's pages, so the first switch to
  // each is instant.
  const navKinds = sp ? spaceNav(sp.id).join() : "";
  useEffect(() => {
    if (!navKinds) return;
    const idle = (window as { requestIdleCallback?: (f: () => void, o?: object) => number }).requestIdleCallback;
    const go = () => navKinds.split(",").forEach((k) => k && prefetchPage(k));
    const h = idle ? idle(go, { timeout: 3000 }) : window.setTimeout(go, 1200);
    return () => (idle ? (window as unknown as { cancelIdleCallback(h: number): void }).cancelIdleCallback(h) : clearTimeout(h));
  }, [navKinds]);

  // The phone app always starts on Home: a cold launch (or a relaunch after iOS/Android killed it) never
  // drops you back on the last page you had open. Tabs from before stay in the tab switcher; desktop keeps
  // restoring where you were.
  const landedHome = useRef(false);
  useEffect(() => {
    if (!isMobileApp || landedHome.current || !session) return;
    landedHome.current = true;
    void openNav(session, call, HOME_KIND);
  }, [session, call]);

  // The drawer closes when the window widens. Picking a row decides for itself (Sidebar): a leaf closes it,
  // a row with children (a space, a Docs page with sub-pages) opens it in place and leaves the drawer up.
  useEffect(() => setDrawer(false), [narrow]);
  useEffect(() => {
    if (!narrow || drawer || palette || dialog) setTabSheet(false);
  }, [narrow, drawer, palette, dialog]);
  // …and when the palette or a dialog takes over (⌘T from the drawer's field).
  useEffect(() => {
    if (palette) setDrawer(false);
  }, [palette]);

  useEffect(() => {
    if (sp?.activeTab) setMru((m) => [sp.activeTab!, ...m.filter((x) => x !== sp.activeTab)].slice(0, 20));
  }, [sp?.activeTab]);

  // Keys: bound once; the handler reads the latest state through a ref, so a session event
  // doesn't re-bind window listeners.
  const keyState = useRef({ session, sp, call, mru, ctx, ext, narrow });
  keyState.current = { session, sp, call, mru, ctx, ext, narrow };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { session, sp, call, mru, ctx, ext, narrow } = keyState.current;
      if (!session || !sp) return;
      // In the Docs editor the editor goes first (⌘K makes a link over a selection); the shell takes what it leaves.
      if (e.eventPhase === Event.CAPTURING_PHASE && inDocsEditor(e.target)) return;
      if (e.defaultPrevented) return;
      const tabs = orderedTabs(session, sp).map((t) => t.id);
      const cur = sp.activeTab;
      const spaces = visibleSpaces(session); // ⌃⌥1…9 and ⌃⌥←→ skip hidden spaces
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
      // In a browser, ⌥ + the key stands in for the chords the browser keeps (./browserKeys.ts).
      const twin = inBrowser ? twinOf(e) : null;
      const stepTab = (dir: 1 | -1) => {
        const i = cur ? tabs.indexOf(cur) : -1;
        if (tabs.length) call("tab_select", { id: tabs[(i + dir + tabs.length) % tabs.length] });
      };
      let handled = true;
      if (twin === "palette") setPalette("open");
      else if (twin === "reopen") call("tab_reopen", {});
      else if (twin === "close") cur && call("tab_close", { id: cur });
      else if (twin) stepTab(twin === "next" ? 1 : -1);
      else if (mod && !e.shiftKey && !e.altKey && k === "t") setPalette("open");
      else if (mod && !e.shiftKey && k === "l") setPalette("open");
      else if (mod && !e.shiftKey && k === "k") setPalette("switch");
      else if (mod && e.shiftKey && k === "t") call("tab_reopen", {});
      else if (mod && !e.shiftKey && k === "w") cur && call("tab_close", { id: cur });
      else if (mod && !e.shiftKey && k === "s") narrow ? setDrawer((d) => !d) : call("layout_set", { sidebarHidden: !session.sidebarHidden });
      else if (mod && k === ",") setDialog({ kind: "settings" });
      else if (docsStepKey(e, mod) && isDocsKind(cur ? session.tabsById[cur]?.page.kind : undefined)) stepDocs(session, sp.id, call, e.key === "[" || e.key === "ArrowLeft" ? -1 : 1);
      else if (mod && k === "\\") {
        if (!narrow) {
          if (sp.split) call("split_set", { space: sp.id });
          else {
            const other = mru.find((id) => id !== cur && tabs.includes(id)) ?? tabs.find((id) => id !== cur);
            if (cur && other) call("split_set", { space: sp.id, left: cur, right: other });
          }
        } else handled = false;
      } else if (mod && !e.altKey && /^[1-9]$/.test(e.key)) {
        // ⌘1 … the space's pages in sidebar order (⌘1 its Dashboard).
        const kind = spaceNav(sp.id)[Number(e.key) - 1];
        if (kind) openNav(session, call, kind, sp.id);
      } else if (e.ctrlKey && e.altKey && /^Digit[1-9]$/.test(e.code)) {
        const s = spaces[Number(e.code.slice(5)) - 1];
        if (s) openNav(session, call, "space.home", s.id);
      } else if (e.ctrlKey && e.key === "Tab" && tabs.length) stepTab(e.shiftKey ? -1 : 1);
      else if (e.ctrlKey && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        // From a hidden space (not in the cycle) → the first, ← the last.
        const step = e.key === "ArrowLeft" ? -1 : 1;
        const at = si < 0 ? (step > 0 ? 0 : spaces.length - 1) : (si + step + spaces.length) % spaces.length;
        openNav(session, call, "space.home", spaces[at].id);
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onBubble = (e: KeyboardEvent) => inDocsEditor(e.target) && onKey(e);
    // A mouse's back and forward buttons step through Docs like a browser.
    const onMouse = (e: globalThis.MouseEvent) => {
      const { session, sp, call } = keyState.current;
      const front = sp?.activeTab ? session?.tabsById[sp.activeTab]?.page.kind : undefined;
      if ((e.button !== 3 && e.button !== 4) || !session || !sp || !isDocsKind(front)) return;
      e.preventDefault();
      stepDocs(session, sp.id, call, e.button === 3 ? -1 : 1);
    };
    addEventListener("keydown", onKey, true);
    addEventListener("keydown", onBubble);
    addEventListener("mouseup", onMouse);
    return () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("keydown", onBubble);
      removeEventListener("mouseup", onMouse);
    };
  }, []);

  // Stable for the shell's life (rows are memoised on them); they read the latest session.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const showRowMenu = useCallback(
    (tab: Tab, x: number, y: number, closable: boolean) => {
      const session = sessionRef.current;
      if (!session) return;
      const items = rowMenu(session, tab, actions, closable);
      if (items.length) setMenu({ x, y, items, label: tabTitleFor(tab).title });
    },
    [actions],
  );
  const onRowMenu = useCallback(
    (tab: Tab, e: Pick<MouseEvent, "clientX" | "clientY" | "preventDefault">, closable: boolean) => {
      e.preventDefault();
      showRowMenu(tab, e.clientX, e.clientY, closable);
    },
    [showRowMenu],
  );

  // Built only while the palette is open: with hundreds of tabs this is the costliest thing a
  // session event could trigger, and nobody sees it with the palette closed.
  const commands: Command[] = useMemo(() => {
    if (!palette || !session || !sp) return [];
    const cur = sp.activeTab;
    // "Split view…": one command, then a second step listing this space's open pages.
    if (palette === "split") {
      if (narrow) return [];
      return orderedTabs(session, sp)
        .filter((t) => t.id !== cur)
        .map((t): Command => ({
          id: `cmd:split:${t.id}`, title: tabTitleFor(t).title, hint: tabKind(t), icon: "circle", iconNode: <TabGlyph tab={t} size={15} className="" />,
          group: "Recent", run: () => cur && call("split_set", { space: sp.id, left: cur, right: t.id }),
        }));
    }
    const K = shortcut;
    return [
      ...sessionCommands(session, call),
      { id: "cmd:reopen", title: "Reopen what you just closed", keys: shownKeys("mod+shift+t"), icon: "rotate-ccw", group: "Commands", run: () => call("tab_reopen", {}) },
      // Narrow windows have no sidebar column to hide (the drawer opens from the bar).
      ...(narrow ? [] : [{ id: "cmd:sidebar", title: session.sidebarHidden ? "Show the sidebar" : "Hide the sidebar", keys: K("mod+s"), icon: "panel-left", group: "Commands", run: () => call("layout_set", { sidebarHidden: !session.sidebarHidden }) } as Command]),
      ...(!narrow && sp.split
        ? [{ id: "cmd:unsplit", title: "Close the split", keys: K("mod+\\"), icon: "columns-2", group: "Commands", run: () => call("split_set", { space: sp.id }) } as Command]
        : !narrow && cur && orderedTabs(session, sp).length > 1
          ? [{ id: "cmd:split", title: "Split view…", hint: "Two pages side by side", keys: K("mod+\\"), icon: "columns-2", group: "Commands", run: () => setTimeout(() => setPalette("split"), 0) } as Command]
          : []),
      { id: "cmd:settings", title: "Settings", keys: K("mod+,"), icon: "settings", group: "Commands", run: () => setDialog({ kind: "settings" }) },
      ...adminCommands(me),
      ...(["system", "light", "dark"] as const)
        .filter((t) => t !== appearance.theme)
        .map((t): Command => ({ id: `cmd:theme:${t}`, title: t === "system" ? "Match the system theme" : t === "dark" ? "Dark theme" : "Light theme", hint: "Appearance", icon: t === "dark" ? "moon" : t === "light" ? "sun" : "monitor", group: "Commands", run: () => setAppearance({ theme: t }) })),
      { id: "cmd:density", title: appearance.density === "compact" ? "Comfortable density" : "Compact density", hint: "Appearance", icon: "rows", group: "Commands", run: () => setAppearance({ density: appearance.density === "compact" ? "comfortable" : "compact" }) },
      ...ext.commands
        .filter((c) => !c.hidden)
        .map((c): Command => ({ id: `ext:${c.id}`, title: c.title, keys: c.keys, icon: c.icon, group: "Commands", run: () => ctx && c.run(ctx) })),
    ];
  }, [palette, session, sp, call, ext, ctx, appearance, me, narrow]);

  if (!session || !sp)
    return (
      <div className="boot" data-tauri-drag-region>
        {error ?? ""}
      </div>
    );

  // Narrow windows: the sidebar is a drawer, behind a slim bar with the menu button and Search.
  const sidebar = (
    <OnChrome>
      <Sidebar session={session} actions={actions} onRowMenu={onRowMenu} drawer={narrow} onCloseDrawer={() => setDrawer(false)} />
    </OnChrome>
  );
  const currentTab = sp.activeTab ? session.tabsById[sp.activeTab] : undefined;
  const currentTitle = currentTab ? tabTitleFor(currentTab).title : "Omega Star";
  const agent = ext.panels.some((p) => p.id === "agent") ? { open: panel === "agent", toggle: () => setPanel((p) => (p === "agent" ? null : "agent")) } : undefined;
  return (
    <div className={`shell is-column${narrow ? " is-narrow" : ""}`}>
      {sp && appearance.chrome === "galaxy" && <GalaxySky space={sp} index={session!.spaces.findIndex((x) => x.id === sp.id)} />}
      {!narrow && !session.sidebarHidden && sidebar}
      {narrow && drawer && (
        <div className="drawer-scrim" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
          {sidebar}
        </div>
      )}
      <div className="main" inert={narrow && (drawer || tabSheet || palette !== null || dialog !== null)}>
        {narrow && (
          <OnChrome>
            <NarrowBar
              open={drawer}
              title={currentTitle}
              onMenu={() => setDrawer((d) => !d)}
              onTabs={() => setTabSheet(true)}
              onSearch={() => setPalette("switch")}
            />
          </OnChrome>
        )}
        {!narrow && session.sidebarHidden && (
          <div className={`drag-strip${isMac ? " mac" : ""}${hasOwnWindowControls() ? " own-controls" : ""}`} data-tauri-drag-region="deep">
            <button className="side-icon-btn" title={`Show the sidebar (${shortcut("mod+s")})`} aria-label="Show the sidebar" onClick={() => call("layout_set", { sidebarHidden: false })}>
              <PanelLeft size={15} />
            </button>
            <OnChrome>
              <HiddenSidebarBar onSearch={() => setPalette("switch")} />
            </OnChrome>
            {hasOwnWindowControls() && <WindowControls />}
          </div>
        )}
        <div className="stage-row">
          <div className="stage-wrap" inert={narrow && panel !== null}>
            <div className="stage-hold" inert={adminShown}>
              <Stage session={session} actions={actions} agent={agent} />
            </div>
            <AdminHost web={!isDesktop} onHome={() => void openNav(session, call, "space.home")} />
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

      {!narrow && session.sidebarHidden && <UpdateCorner color={sp.color} />}
      {tabSheet && narrow && (
        <TabSwitcherSheet
          session={session}
          onClose={() => setTabSheet(false)}
          onSelect={(id) => {
            setTabSheet(false);
            void call("tab_select", { id });
          }}
          onCloseTab={(id) => void call("tab_close", { id })}
          onNewTab={() => {
            setTabSheet(false);
            setPalette("open");
          }}
        />
      )}
      {palette && (
        <Palette
          mode={palette}
          session={session}
          commands={commands}
          reopen={(c) => (session.closed[0] === c ? call("tab_reopen", {}) : call("tab_open", { page: c.tab.page, space: c.space, title: c.tab.title }))}
          onClose={() => setPalette(null)}
        />
      )}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {dialog?.kind === "settings" && (
        <Suspense fallback={null}>
          <Settings session={session} actions={actions} section={dialog.section} onClose={() => setDialog(null)} />
        </Suspense>
      )}
      <UndoToast />
      <DemoChip />
      {!isDesktop && <DocumentTitle session={session} />}
      <LearnRecordCodes />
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
