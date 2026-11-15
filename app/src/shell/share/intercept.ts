// Omega Star links met inside Omega Star open as their own tab, not as a site: a web or app tab about
// to open one (⌘T, the palette, a page's open), and a clicked <a> (agent replies, notes). The desktop
// app takes every such click; the web app leaves ⌘/Ctrl/Shift/middle clicks to the browser.

import type { Op, OpArgs, PageRef, Session } from "../../omega/types";
import { openDeepLink, parseDeepLink, type DeepLink } from "../deepLink";

/** The link a web/app tab would show, when it is one of ours. */
export function ourLinkIn(page: PageRef | undefined): DeepLink | null {
  if (!page || (page.kind !== "web" && page.kind !== "app")) return null;
  const l = parseDeepLink(page.params?.url);
  return l && l.kind !== "canvasJoin" ? l : null;
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<Session | null>;

/** `call`, with tab_open of a site that is really one of our links opening that tab instead. */
export function withOurLinks(call: Call, session: () => Session | null): Call {
  return (async (op: Op, args: OpArgs[Op]) => {
    const l = op === "tab_open" ? ourLinkIn((args as OpArgs["tab_open"]).page) : null;
    const s = l && session();
    if (!l || !s) return call(op as "tab_open", args as OpArgs["tab_open"]);
    await openDeepLink(s, call, l);
    return session();
  }) as Call;
}

export interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** The anchor's target (`_blank`: the page asked for a new browser tab). */
  target?: string;
}

/** The link a click should open here, or null to leave the click alone. */
export function clickedLink(href: string | null | undefined, e: ClickLike, opts: { desktop: boolean }): DeepLink | null {
  if (!href || e.defaultPrevented || e.button !== 0) return null;
  const l = parseDeepLink(href);
  if (!l) return null;
  // In a browser a modified click, a new-tab link and an omegastar:// link stay the browser's.
  const browserOwns = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.target === "_blank" || /^omegastar:/i.test(href);
  if (!opts.desktop && browserOwns) return null;
  return l;
}

const pick = (e: MouseEvent): ClickLike => ({
  button: e.button,
  metaKey: e.metaKey,
  ctrlKey: e.ctrlKey,
  shiftKey: e.shiftKey,
  altKey: e.altKey,
  defaultPrevented: e.defaultPrevented,
});

/** Window-level, capture phase: before a page's own handler opens the link elsewhere. Returns stop. */
export function interceptLinkClicks(open: (l: DeepLink) => void, opts: { desktop: boolean }): () => void {
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    // data-own-click: the anchor opens itself on a plain click (Docs' tree, lists, menus); modified clicks come here.
    if (a?.hasAttribute("data-own-click") && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    const l = a && clickedLink(a.href, { ...pick(e), target: a.target }, opts);
    if (!l) return;
    e.preventDefault();
    e.stopPropagation();
    open(l);
  };
  addEventListener("click", onClick, true);
  return () => removeEventListener("click", onClick, true);
}
