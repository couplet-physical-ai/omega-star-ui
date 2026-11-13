// Page tools for Docs (local MCP, the desktop's 127.0.0.1 server): the doc open in a tab (outline, selection,
// insert at the cursor, its link) and opening Docs' views. Reading and writing any page by id is the Omegastar
// MCP server's docs_* tools (server side, access-checked); these work on what this window shows.

import { TAB_ARG, type PageTool, type ToolContext } from "../../pages/toolTypes";
import { docsRef } from "../shell/nav";
import { docsWebLink, docsWebLinkFor } from "../shell/links";
// Static on purpose: an import() of a first-load module would split it into its own chunk.
import { writeClipboard } from "../../shell/share/copy";

const DOCS_KINDS = ["docs.home", "docs.space", "docs.page", "docs.search", "docs.trash", "docs.templates"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^([A-Z][A-Z0-9]{1,15}|~[a-z0-9._+-]{1,64})$/;
const ANCHOR = /^[hb]-[A-Za-z0-9_-]{6,64}$/;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function pageTab(ctx: ToolContext, tab: unknown) {
  const t = await ctx.findTab("docs.page", str(tab) || undefined);
  if (!t) throw new Error("No doc page is open. Open one with docs_view_open {page_id}, or read pages by id with the Omegastar MCP docs tools.");
  return t;
}

const read: PageTool = {
  name: "docs_view_read",
  description:
    "The doc page open in a tab, as the person sees it: page_id, space_key, title, link (https), your level (view|comment|edit|admin), live (connecting|live|offline|gone), outline [{id (block id; #h-<id> links to it), level, text}] and the selection {text, empty, blockIds} or null. Read the page's full content with the Omegastar MCP docs tools (docs page read by page_id).",
  inputSchema: { type: "object", properties: { tab: TAB_ARG }, additionalProperties: false },
  acts: false,
  kinds: ["docs.page"],
  async run(args, ctx) {
    const t = await pageTab(ctx, args.tab);
    return ctx.call(t.id, "docs.read");
  },
};

const insert: PageTool = {
  name: "docs_view_insert",
  description:
    "Insert content into the doc page open in a tab, live, as the person: at the cursor (default) or at the end. format markdown (default), text or json (ProseMirror JSON of the Docs schema). Needs edit access; the person sees it appear and can undo it. For edits by block id or whole-page replace, use the Omegastar MCP docs tools.",
  inputSchema: {
    type: "object",
    properties: {
      tab: TAB_ARG,
      content: { description: "Markdown or text (a string), or ProseMirror JSON (an object) when format is json." },
      format: { type: "string", enum: ["markdown", "text", "json"] },
      at: { type: "string", enum: ["cursor", "end"] },
    },
    required: ["content"],
    additionalProperties: false,
  },
  acts: true,
  kinds: ["docs.page"],
  async run(args, ctx) {
    const t = await pageTab(ctx, args.tab);
    if (args.content === undefined || args.content === "") throw new Error("Give content to insert.");
    return ctx.call(t.id, "docs.insert", { content: args.content, format: str(args.format) || "markdown", at: str(args.at) || "cursor" });
  },
};

const link: PageTool = {
  name: "docs_view_link",
  description:
    "The https link to the doc page open in a tab, or to a heading/block in it (anchor h-<blockId> or b-<blockId>; block ids from docs_view_read). copy: true also puts it on the clipboard. Returns {link, short} (short = /d/{id}, survives moves).",
  inputSchema: { type: "object", properties: { tab: TAB_ARG, anchor: { type: "string" }, copy: { type: "boolean" } }, additionalProperties: false },
  acts: false,
  kinds: ["docs.page"],
  async run(args, ctx) {
    const t = await pageTab(ctx, args.tab);
    const { ds, pg } = t.page.params ?? {};
    if (!pg) throw new Error("That tab isn't showing a page yet.");
    const anchor = str(args.anchor);
    if (anchor && !ANCHOR.test(anchor)) throw new Error("anchor is h-<blockId> (a heading) or b-<blockId> (any block).");
    const url = docsWebLink(ds || "_", pg, anchor || null);
    if (args.copy === true) {
      await writeClipboard(url);
    }
    return { link: url, short: `${url.split("/app/")[0]}/d/${pg}` };
  },
};

const VIEWS = ["home", "space", "page", "search", "trash", "templates"] as const;

const open: PageTool = {
  name: "docs_view_open",
  description:
    "Open a Docs view in Omega Star for the person: view home | space (space_key) | page (page_id; anchor h-/b-<blockId> scrolls there) | search (q, optional space_key) | trash | templates. page_id alone implies view page. Shows it unless show is false. Returns the tab and the view's link.",
  inputSchema: {
    type: "object",
    properties: {
      view: { type: "string", enum: [...VIEWS] },
      page_id: { type: "string" },
      space_key: { type: "string", description: "ENG for a team space, ~name for a personal one." },
      anchor: { type: "string" },
      q: { type: "string" },
      show: { type: "boolean" },
    },
    additionalProperties: false,
  },
  acts: true,
  kinds: DOCS_KINDS,
  async run(args, ctx) {
    const ref = viewRef(args);
    const tab = await ctx.open(ref, { activate: args.show !== false });
    return { tab: tab.id, link: docsWebLinkFor(ref) };
  },
};

function viewRef(args: Record<string, unknown>) {
  const pageId = str(args.page_id);
  const view = str(args.view) || (pageId ? "page" : "home");
  const key = str(args.space_key);
  if (key && !KEY.test(key)) throw new Error("space_key is a team key like ENG or a personal key like ~ada.");
  if (view === "page") {
    if (!UUID.test(pageId)) throw new Error("page_id is a page's UUID (from search or docs_view_list).");
    const anchor = str(args.anchor);
    return docsRef.page(key || "_", pageId.toLowerCase(), ANCHOR.test(anchor) ? anchor : null);
  }
  if (view === "space") {
    if (!key) throw new Error("Give space_key for view space.");
    return docsRef.space(key);
  }
  if (view === "search") return docsRef.search(str(args.q), key || null);
  if (view === "trash") return docsRef.trash(key || null);
  if (view === "templates") return docsRef.templates(key || null);
  if (view !== "home") throw new Error(`view is one of ${VIEWS.join(", ")}.`);
  return docsRef.home();
}

const list: PageTool = {
  name: "docs_view_list",
  description:
    "What a Docs view lists, from Omegastar with the person's access: home → {recent, starred, spaces}; space (space_key) → {space, pages: tree rows [{id, parent_id, title, child_count, restricted}]}; search (q) → hits; trash (space_key optional) → trashed pages; templates (space_key optional) → templates. Defaults to the view open in the tab.",
  inputSchema: {
    type: "object",
    properties: { tab: TAB_ARG, view: { type: "string", enum: ["home", "space", "search", "trash", "templates"] }, space_key: { type: "string" }, q: { type: "string" } },
    additionalProperties: false,
  },
  acts: false,
  kinds: ["docs.home", "docs.space", "docs.search", "docs.trash", "docs.templates"],
  async run(args, ctx) {
    const t = str(args.view) ? null : await ctx.findTab(["docs.home", "docs.space", "docs.search", "docs.trash", "docs.templates"], str(args.tab) || undefined);
    const view = str(args.view) || (t ? t.page.kind.slice(5) : "home");
    const key = str(args.space_key) || t?.page.params?.ds || "";
    return listView(view, key, str(args.q) || t?.page.params?.q || "");
  },
};

async function listView(view: string, key: string, q: string) {
  // The data layer loads only when an agent asks (it isn't part of the app's first load).
  const api = (await import("../data/store")).docs();
  if (view === "home") {
    const [recent, starred, spaces] = await Promise.all([api.recent(), api.starred(), api.spaces()]);
    return { recent: recent.items.slice(0, 20), starred: starred.items, spaces: spaces.items.map((s) => ({ key: s.key, name: s.name, kind: s.kind, my_level: s.my_level, page_count: s.page_count })) };
  }
  if (view === "space") {
    if (!key) throw new Error("Give space_key.");
    const t = await api.tree(key);
    return { space: t.space, pages: t.nodes };
  }
  if (view === "search") {
    if (!q) throw new Error("Give q, the words to search for.");
    return (await api.search({ q, ...(key ? { space: key } : {}) })).items;
  }
  if (view === "trash") return (await api.trash(key || undefined)).items;
  if (view === "templates") return (await api.templates(key || undefined)).items;
  throw new Error("view is home, space, search, trash or templates.");
}

export const docsTools: PageTool[] = [read, insert, link, open, list];
