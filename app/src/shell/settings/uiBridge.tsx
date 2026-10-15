// Shell actions for agents (MCP omega_commands / omega_command_run, page ops "commands" and
// "command"): every feature command (../extensions registerCommand: the agent pane, the driver
// timeline, …) and the shell's own dialogs (Settings, the one field, ⌘K). Registered from here
// because the settings feature is imported by the shell; it needs the ShellContext, which an
// invisible overlay picks up. Also: "open_link" (omega_open_link: an omegastar:// link or a
// server /c/ link, routed as a clicked link is) and "connection_test" (omega_connection_test:
// Settings › Connections › Test).

import { isMac } from "../session";
import { extensions, registerOverlay, type ShellContext } from "../extensions";
import { registerPageOp } from "../../omega/bridge";
import { omega } from "../../omega";
import { asConnectError, request, resetSiteLogin } from "../../omega/connect";
import { openDeepLink, parseDeepLink } from "../deepLink";
import { webCanvasLink } from "../../pages/canvas/links";

let latest: ShellContext | null = null;

function ContextProbe({ ctx }: { ctx: ShellContext }) {
  latest = ctx;
  return null;
}
registerOverlay({ id: "omega.ui-bridge", component: ContextProbe });

/** The shell's own actions, run as the shortcut a person would press. */
const BUILTIN: { id: string; title: string; key: string; shift?: boolean }[] = [
  { id: "shell.settings", title: "Open Settings", key: "," },
  { id: "shell.open", title: "Open the one field (open a page, an app or a tab)", key: "t" },
  { id: "shell.switch", title: "Open ⌘K (jump to a tab, space or command)", key: "k" },
];

function press(key: string, shift = false) {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key, ctrlKey: !isMac, metaKey: isMac, shiftKey: shift, bubbles: true, cancelable: true }),
  );
}

registerPageOp(
  "commands",
  () => ({
    commands: [
      ...BUILTIN.map((b) => ({ id: b.id, title: b.title })),
      ...extensions.commands.map((c) => ({ id: c.id, title: c.title, keys: c.keys ?? null })),
    ],
    panel: latest?.panel ?? null,
  }),
  { pane: false },
);

registerPageOp(
  "command",
  (args) => {
    const id = String(args.id ?? "");
    if (id === "escape") {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return { ran: id };
    }
    const b = BUILTIN.find((x) => x.id === id);
    if (b) {
      press(b.key, b.shift);
      return { ran: id };
    }
    const c = extensions.commands.find((x) => x.id === id);
    if (!c) throw new Error(`no command ${id}; see omega_commands`);
    if (!latest) throw new Error("the shell isn't ready yet");
    c.run(latest);
    return { ran: id };
  },
  { pane: false },
);

/** omega_open_link: what a clicked omegastar:// link (or the server's /c/ canvas link) does. */
registerPageOp(
  "open_link",
  async (args) => {
    const url = String(args.url ?? "").trim();
    const server = (await omega.settings.get().catch(() => null))?.omegastar?.url;
    const link = parseDeepLink(url) ?? webCanvasLink(url, server);
    if (!link)
      throw new Error(
        `${JSON.stringify(url)} isn't one of our links: omegastar://open/{type}/{uuid}, omegastar://canvas/{uuid}, omegastar://canvas/join/{token}, or ${server ?? "<server>"}/c/{id}. For a website use omega_web_open.`,
      );
    const before = new Set(Object.keys((await omega.session()).tabsById));
    await openDeepLink(await omega.session(), (op, a) => omega.call(op, a), link);
    const s = await omega.session();
    const created = Object.keys(s.tabsById).filter((k) => !before.has(k));
    const sp = s.spaces.find((x) => x.id === s.activeSpace);
    return { opened: link.kind === "canvasJoin" ? "canvasJoin" : link.kind, tab: created[0] ?? sp?.activeTab ?? null, created: created.length > 0 };
  },
  { pane: false },
);

/** omega_connection_test: Settings › Connections › Test, for Omegastar or the site EMS. */
registerPageOp(
  "connection_test",
  async (args) => {
    const which = args.target === "siteEms" || args.target === "site" ? "site" : args.target === "omegastar" ? "omegastar" : null;
    if (!which) throw new Error("target is omegastar or siteEms");
    try {
      if (which === "site") await resetSiteLogin();
      const r =
        which === "omegastar"
          ? await request("omegastar", "GET", "/api/v1/sites?limit=1")
          : await request("site-ems", "GET", "/api/v1/enrollments/capabilities");
      const b = r.body as { ems_site_id?: string; plc_contract_versions?: string[] } | null;
      return { target: which === "site" ? "siteEms" : "omegastar", ok: true, ms: r.ms, emsSiteId: b?.ems_site_id ?? null, contracts: b?.plc_contract_versions ?? null };
    } catch (e) {
      const err = asConnectError(e);
      return { target: which === "site" ? "siteEms" : "omegastar", ok: false, status: err.status ?? null, error: err.message, hint: err.hint ?? null };
    }
  },
  { pane: false },
);
