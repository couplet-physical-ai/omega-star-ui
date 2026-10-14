import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import type { Space, SpaceColor, Tab } from "../omega";
import { Palette, sessionCommands, type Command } from "./Palette";
import { Menu, RenameDialog, SpaceDialog, spaceMenu, tabMenu, type MenuEntry } from "./Menus";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import { Stage } from "./Stage";
import { TopBar } from "./TopBar";
import { activeSpace, isMac, modKey, orderedTabs, useSession } from "./session";
import type { Actions, PaletteMode } from "./actions";
import { useExtensions, type ShellContext } from "./extensions";
import { SidePanel } from "./SidePanel";
import "./features";
import "./app-shell.css";

type Dialog =
  | { kind: "space"; space: Space | null }
  | { kind: "rename"; tab: Tab }
  | { kind: "settings" }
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

  const actions: Actions = useMemo(
    () => ({
      call,
      palette: setPalette,
      newSpace: () => setDialog({ kind: "space", space: null }),
      settings: () => setDialog({ kind: "settings" }),
    }),
    [call],
  );

  const sp = session ? activeSpace(session) : null;

  // The whole window wears the space's colour.
  useEffect(() => {
    if (sp) document.documentElement.dataset.color = sp.color;
  }, [sp?.color]);

  useEffect(() => {
    if (sp?.activeTab) setMru((m) => [sp.activeTab!, ...m.filter((x) => x !== sp.activeTab)].slice(0, 20));
  }, [sp?.activeTab]);

  useEffect(() => {
    if (!session || !sp) return;
    const tabs = orderedTabs(session, sp).map((t) => t.id);
    const cur = sp.activeTab;
    const spaces = session.spaces;
    const si = spaces.findIndex((s) => s.id === sp.id);

    const onKey = (e: KeyboardEvent) => {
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
  }, [session, sp, call, mru, ctx, ext]);

  const onTabMenu = useCallback(
    (tab: Tab, e: MouseEvent) => {
      if (!session) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: tabMenu(session, tab, actions, (t) => setDialog({ kind: "rename", tab: t })) });
    },
    [session, actions],
  );
  const onSpaceMenu = useCallback(
    (space: Space, e: MouseEvent) => {
      if (!session) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: spaceMenu(session, space, actions, (s) => setDialog({ kind: "space", space: s })) });
    },
    [session, actions],
  );

  const commands: Command[] = useMemo(() => {
    if (!session || !sp) return [];
    const cur = sp.activeTab;
    return [
      ...sessionCommands(session, call),
      { id: "cmd:new-space", title: "New space", icon: "folder", group: "Commands", run: () => actions.newSpace() },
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
      ...ext.commands
        .filter((c) => !c.hidden)
        .map((c): Command => ({ id: `ext:${c.id}`, title: c.title, keys: c.keys, icon: c.icon, group: "Commands", run: () => ctx && c.run(ctx) })),
    ];
  }, [session, sp, call, actions, ext, ctx]);

  if (!session || !sp) return <div className="boot">{error ?? ""}</div>;

  const column = session.layout === "column";
  return (
    <div className={`shell ${column ? "is-column" : "is-row"}`}>
      {column && !session.sidebarHidden && <Sidebar session={session} actions={actions} onContextMenu={onTabMenu} onSpaceMenu={onSpaceMenu} />}
      <div className="main">
        {!column && <TopBar session={session} actions={actions} onContextMenu={onTabMenu} onSpaceMenu={onSpaceMenu} />}
        {column && session.sidebarHidden && <div className={`drag-strip ${isMac ? "mac" : ""}`} data-tauri-drag-region />}
        <div className="stage-row">
          <div className="stage-wrap">
            <Stage session={session} actions={actions} />
            {ctx && ext.overlays.length > 0 && (
              <div className="overlays">
                {ext.overlays.map((o) => (
                  <o.component key={o.id} ctx={ctx} />
                ))}
              </div>
            )}
          </div>
          {ctx && panel && <SidePanel id={panel} ctx={ctx} onClose={() => setPanel(null)} />}
        </div>
      </div>

      {palette && <Palette mode={palette} session={session} commands={commands} onClose={() => setPalette(null)} />}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {dialog?.kind === "space" && (
        <SpaceDialog
          space={dialog.space}
          onCancel={() => setDialog(null)}
          onDone={(v: { name: string; icon: string; color: SpaceColor }) => {
            setDialog(null);
            if (dialog.space) call("space_update", { id: dialog.space.id, ...v });
            else call("space_create", v);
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
      {dialog?.kind === "settings" && <Settings session={session} actions={actions} onClose={() => setDialog(null)} />}
      {error && (
        <div className="toast" role="status">
          {error}
          <button onClick={clearError}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
