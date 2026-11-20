// Page tools for web tabs (kind "web"): where the tab is and what the toolbar does (back,
// forward, reload, stop, go to an address). Reading and driving the site itself is the page_*
// tools and Jev, which run inside the tab's webview (omega/bridge › webtab_op).

import { isDesktop, omega } from "../../omega";
import { normalizeUrl } from "../embed/embed";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { webtabs, type NavAction } from "./webtab";
import { tabTitleFor } from "../../shell/tabTitle";

const KIND = "web";
const kinds = [KIND];
const ACTIONS: NavAction[] = ["back", "forward", "reload", "stop", "url"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function webTab(ctx: ToolContext, tab: unknown) {
  if (tab !== undefined && typeof tab !== "string") throw new Error("tab must be a tab id");
  const t = await ctx.findTab(KIND, (tab as string) || undefined);
  if (!t) throw new Error("no web tab is open; open one with omega_web_open {url}");
  return t;
}

async function status(id: string) {
  if (!isDesktop) return { live: false, loading: false };
  try {
    return await webtabs.status(id);
  } catch {
    return { live: false, loading: false };
  }
}

/** Show the tab and wait (≤ 8 s) for its webview to be placed (it sleeps while hidden). */
async function wake(ctx: ToolContext, id: string) {
  await ctx.show(id);
  const until = Date.now() + 8000;
  for (;;) {
    const s = await status(id);
    if (s.live) return s;
    if (Date.now() > until) throw new Error(`the web tab ${id} didn't come alive (is the window showing it?)`);
    await sleep(100);
  }
}

export const webTools: PageTool[] = [
  {
    name: "web_info",
    description:
      "A web tab's state: {tab, url (the tab's address), title, live (its webview is awake; at most four are), liveUrl (where the page really is now, after in-page navigation), loading}. " +
      "Read the page itself with page_snapshot / page_text, which work in web tabs as on our pages.",
    inputSchema: { type: "object", properties: { tab: TAB_ARG }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args, ctx) {
      const t = await webTab(ctx, args.tab);
      const s = await status(t.id);
      // displayTitle: what the person sees on the tab ("Exowatt-PhysicalAI/omega-star · GitHub"); title stays the stored one.
      return { tab: t.id, url: t.page.params?.url ?? null, title: t.title, displayTitle: tabTitleFor(t).title, live: !!s.live, liveUrl: (s as { url?: string }).url ?? null, loading: !!s.loading };
    },
  },
  {
    name: "web_navigate",
    description:
      "The web tab's toolbar: action back, forward, reload or stop, or url to go to an address in the same tab (url: an http(s) URL; a bare host gets https://). " +
      "The tab is shown first (a sleeping one wakes). Returns web_info's answer a moment later. A new tab for a site: omega_web_open.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        action: { type: "string", enum: ACTIONS, description: "back | forward | reload | stop | url" },
        url: { type: "string", description: "action url: where to go." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const action = args.action as NavAction;
      if (!ACTIONS.includes(action)) throw new Error(`action must be one of ${ACTIONS.join(", ")}`);
      const t = await webTab(ctx, args.tab);
      if (action === "url") {
        const next = typeof args.url === "string" ? normalizeUrl(args.url) : null;
        if (!next || !/^https?:/i.test(next)) throw new Error("url must be an http(s) address");
        // The page follows its params: a live webview navigates, a sleeping one wakes there.
        await omega.call("tab_update", { id: t.id, params: { url: next } });
        if (isDesktop) await wake(ctx, t.id).catch(() => null);
      } else {
        if (!isDesktop) throw new Error(`${action} needs the desktop app (a plain browser shows sites in a frame)`);
        await wake(ctx, t.id);
        await webtabs.nav(t.id, action);
      }
      await sleep(400);
      const s = await status(t.id);
      const after = (await ctx.session()).tabsById[t.id];
      return { tab: t.id, action, url: after?.page.params?.url ?? null, title: after?.title ?? null, live: !!s.live, liveUrl: (s as { url?: string }).url ?? null, loading: !!s.loading };
    },
  },
];
