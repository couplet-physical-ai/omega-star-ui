// Page tools for embeds: the EMU site twin (emu.twin), EMU Global (emu.global) and internal apps
// (app). An embed is another site in a frame (another origin), so its own pages can't be read
// from here; these are the toolbar's actions. To read or drive the site, open its address as a
// web tab (omega_web_open), where page_* and Jev work.

import { catalog, isDesktop, omega } from "../../omega";
import { shownPane } from "../../omega/bridge";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { normalizeUrl, openInWindow, resolveTarget } from "./embed";

const kinds = ["emu.twin", "emu.global", "app"];
const ACTIONS = ["url", "reload", "home", "popout"] as const;
type Action = (typeof ACTIONS)[number];

async function embedTab(ctx: ToolContext, tab: unknown) {
  if (tab !== undefined && typeof tab !== "string") throw new Error("tab must be a tab id");
  const t = await ctx.findTab(kinds, (tab as string) || undefined);
  if (!t) throw new Error("no embed (EMU twin, EMU Global or an internal app) is open; open one with omega_open_page {kind} or {app}");
  return t;
}

/** What the page says (phase: probing | down | loading | loaded | refused) while it is on screen; a read never switches tabs. */
async function live(ctx: ToolContext, id: string): Promise<{ phase?: string } | null> {
  if (typeof document === "undefined" || !shownPane(id)) return null;
  try {
    return (await Promise.race([ctx.call(id, "embed_state"), new Promise((r) => setTimeout(() => r(null), 3000))])) as { phase?: string } | null;
  } catch {
    return null;
  }
}

export const embedTools: PageTool[] = [
  {
    name: "embed_info",
    description:
      "An embed tab (EMU twin, EMU Global, an internal app): {tab, kind, app, title, url, defaultUrl, phase} where phase (while it is on screen; null otherwise) is probing, down (nothing answers at a local address), loading, loaded or refused (it won't show here: the site refuses frames, isn't answering, or answered with a bare error page; use popout, or omega_web_open to drive it). " +
      "The framed site is another origin: read or drive it as a web tab (omega_web_open {url}).",
    inputSchema: { type: "object", properties: { tab: TAB_ARG }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args, ctx) {
      const t = await embedTab(ctx, args.tab);
      const target = resolveTarget(t.page.kind, t.page.params, catalog);
      const st = await live(ctx, t.id);
      return { tab: t.id, kind: t.page.kind, app: target.app?.id ?? null, title: t.title, url: target.url, defaultUrl: target.defaultUrl || null, phase: st?.phase ?? null };
    },
  },
  {
    name: "embed_navigate",
    description:
      "An embed tab's toolbar: action url (load url in the frame), reload, home (back to the catalog's address) or popout (open it in a window of its own). Returns embed_info's answer.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        action: { type: "string", enum: [...ACTIONS], description: "url | reload | home | popout" },
        url: { type: "string", description: "action url: the address (a bare host gets https://)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const action = args.action as Action;
      if (!ACTIONS.includes(action)) throw new Error(`action must be one of ${ACTIONS.join(", ")}`);
      const t = await embedTab(ctx, args.tab);
      const target = resolveTarget(t.page.kind, t.page.params, catalog);
      if (action === "url" || action === "home") {
        const next = action === "home" ? target.defaultUrl : typeof args.url === "string" ? normalizeUrl(args.url) : null;
        if (!next) throw new Error(action === "home" ? "this embed has no default address" : "url must be an http(s) address");
        await omega.call("tab_update", { id: t.id, params: { url: next } });
      } else if (action === "reload") {
        await ctx.call(t.id, "embed_reload");
      } else {
        await openInWindow(target.url, t.title, isDesktop);
      }
      const after = (await ctx.session()).tabsById[t.id] ?? t;
      const now = resolveTarget(after.page.kind, after.page.params, catalog);
      const st = action === "popout" ? null : await live(ctx, t.id);
      return { tab: t.id, action, kind: after.page.kind, title: after.title, url: now.url, defaultUrl: now.defaultUrl || null, phase: st?.phase ?? null };
    },
  },
];
