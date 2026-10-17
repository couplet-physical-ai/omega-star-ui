// Page tools for Omegastar's canvases (the server's /api/v1/canvases, pages/canvas/api.ts): what
// the Canvas tab's list, its share panel, invitations and mentions let a person do. A canvas tab
// signed in shows the list (no params), one canvas (params.canvas = its id) or a join link; draw
// on an open canvas with canvas_read / canvas_apply and its tab. Easels (easel_*, omega_easel_*)
// are the boards kept only on this machine.

import { data } from "../../omega/data";
import { omega } from "../../omega";
import { store } from "../../omega/store";
import type { Tab } from "../../omega/types";
import type { PageTool, ToolContext } from "../toolTypes";
import { agentFailure, all, canvasApi, splitCanvases, type CanvasInfo } from "./api";
import { localBoards, startMigration } from "./migrate";

const kinds = ["canvas"];
const api = canvasApi();
const CANVAS_ID = { type: "string", description: "The canvas id (from canvas_list)." };
const SPACE = { type: "string", description: "The space to open it in (default: the active one)." };

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Canvases live in Omegastar: sign in from Settings › Account first (omegastar_sign_in). Boards on this machine only: easel_list.");
}

/** Runs a server call and turns its error into the server's message, then its hint (for the agent). */
async function server<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    throw new Error(agentFailure(e));
  }
}

function idArg(v: unknown, name = "id"): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${name} is required (see canvas_list)`);
  return v.trim();
}

const tabsShowing = (tabs: Tab[], id: string) => tabs.filter((t) => t.page.kind === "canvas" && t.page.params?.canvas === id);

/** Show the canvas's tab in the space, or open one there. */
async function openCanvasTab(ctx: ToolContext, id: string, opts: { space?: unknown; title?: string } = {}) {
  const s = await ctx.session();
  const space = typeof opts.space === "string" && opts.space ? opts.space : s.activeSpace;
  const sp = s.spaces.find((x) => x.id === space);
  if (!sp) throw new Error(`no space ${space} (see omega_session)`);
  const here = tabsShowing([...sp.pinned, ...sp.tabs].map((t) => s.tabsById[t]).filter(Boolean), id)[0];
  if (here) {
    await omega.call("tab_select", { id: here.id });
    return { tab: here.id, created: false };
  }
  const tab = await ctx.open({ kind: "canvas", params: { canvas: id } }, { space, activate: true, title: opts.title });
  return { tab: tab.id, created: true };
}

const brief = (c: CanvasInfo, tabs: Tab[]) => ({
  id: c.id, name: c.name, kind: c.kind, role: c.role, owner: c.owner?.email ?? null, members: c.member_count, updatedAt: c.updated_at, url: c.app_url,
  tabs: tabsShowing(tabs, c.id).map((t) => t.id),
});

export const canvasServerTools: PageTool[] = [
  {
    name: "canvas_list",
    description:
      "The Canvas list: my canvases (I own them), canvases shared with me, invitations waiting for me (accept with canvas_invite_respond), and boards still only on this device (upload with canvas_upload). " +
      "Each canvas: {id, name, kind: personal | shared, role, owner, members, updatedAt, url, tabs (open tabs showing it)}.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds,
    async run(_args, ctx) {
      await signedIn();
      const tabs = Object.values((await ctx.session()).tabsById);
      const [items, invites, boards] = await Promise.all([
        server(all((c) => api.list(c))),
        api.myInvites().then((p) => p.items.filter((i) => i.status === "pending"), () => []),
        localBoards(store).catch(() => []),
      ]);
      const { mine, shared } = splitCanvases(items);
      return {
        mine: mine.map((c) => brief(c, tabs)),
        shared: shared.map((c) => brief(c, tabs)),
        invitations: invites.map((i) => ({ id: i.id, canvas: i.canvas_id, name: i.canvas_name, from: i.invited_by?.email ?? null, at: i.created_at })),
        onThisDevice: boards.filter((b) => !b.doc.migratedTo).map((b) => ({ key: b.key })),
      };
    },
  },
  {
    name: "canvas_open",
    description: "Show a canvas in a tab (an open tab of it in the space is shown instead of a second one). Then draw with canvas_read / canvas_apply on that tab. Returns {tab, created}.",
    inputSchema: { type: "object", properties: { id: CANVAS_ID, space: SPACE }, required: ["id"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const info = await server(api.get(idArg(args.id)));
      return { ...(await openCanvasTab(ctx, info.id, { space: args.space, title: info.name })), canvas: info.id, name: info.name };
    },
  },
  {
    name: "canvas_create",
    description: "A new canvas in Omegastar (the list's New canvas), owned by me and private until shared; opened in a tab unless open: false. Returns {canvas, name, tab?}.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Its name (≤ 200 characters)." }, space: SPACE, open: { type: "boolean", description: "Open it in a tab (default true)." } },
      required: ["name"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const name = typeof args.name === "string" ? args.name.trim().slice(0, 200) : "";
      if (!name) throw new Error("name is required");
      const c = await server(api.create(name));
      if (args.open === false) return { canvas: c.id, name: c.name, url: c.app_url };
      return { canvas: c.id, name: c.name, url: c.app_url, ...(await openCanvasTab(ctx, c.id, { space: args.space, title: c.name })) };
    },
  },
  {
    name: "canvas_rename",
    description: "Rename a canvas I own or edit (its header's name); open tabs of it follow.",
    inputSchema: { type: "object", properties: { id: CANVAS_ID, name: { type: "string" } }, required: ["id", "name"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const name = typeof args.name === "string" ? args.name.trim().slice(0, 200) : "";
      if (!name) throw new Error("name is required");
      const c = await server(api.rename(idArg(args.id), name));
      for (const t of tabsShowing(Object.values((await ctx.session()).tabsById), c.id)) await omega.call("tab_update", { id: t.id, title: c.name });
      return { canvas: c.id, name: c.name };
    },
  },
  {
    name: "canvas_delete",
    description: "Delete a canvas I own, for everyone it is shared with, and close its tabs. Only when the person asked for that.",
    inputSchema: { type: "object", properties: { id: CANVAS_ID }, required: ["id"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const id = idArg(args.id);
      await server(api.remove(id));
      const closed = tabsShowing(Object.values((await ctx.session()).tabsById), id);
      for (const t of closed) await omega.call("tab_close", { id: t.id });
      return { deleted: id, closedTabs: closed.map((t) => t.id) };
    },
  },
  {
    name: "canvas_members",
    description: "Who a canvas is shared with (its Share panel): members with roles, pending invitations, and its share links (ids, uses; never the token).",
    inputSchema: { type: "object", properties: { id: CANVAS_ID }, required: ["id"], additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await signedIn();
      const id = idArg(args.id);
      const [members, invites, links] = await Promise.all([
        server(all((c) => api.members(id, c))),
        api.invites(id).then((p) => p.items, () => []),
        api.links(id).then((p) => p.items, () => []),
      ]);
      return {
        canvas: id,
        members: members.map((m) => ({ personId: m.user_id, email: m.email, name: m.display_name, role: m.role, since: m.added_at })),
        invitations: invites.map((i) => ({ id: i.id, email: i.email, status: i.status, at: i.created_at })),
        links: links.map((l) => ({ id: l.id, role: l.role, uses: l.uses, at: l.created_at })),
      };
    },
  },
  {
    name: "canvas_invite",
    description: "Share a canvas with someone (the Share panel's invite): by email, or personId from canvas_people. Inviting someone already invited sends a reminder (nudged).",
    inputSchema: {
      type: "object",
      properties: { id: CANVAS_ID, email: { type: "string" }, personId: { type: "string", description: "From canvas_people." } },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args) {
      await signedIn();
      const id = idArg(args.id);
      const who = typeof args.personId === "string" && args.personId ? { person_id: args.personId } : typeof args.email === "string" && args.email.trim() ? { email: args.email.trim() } : null;
      if (!who) throw new Error("give email or personId");
      const i = await server(api.invite(id, who));
      return { invite: i.id, email: i.email, status: i.status, nudged: i.nudged };
    },
  },
  {
    name: "canvas_invite_revoke",
    description: "Take back a pending invitation to a canvas (invite id from canvas_members).",
    inputSchema: { type: "object", properties: { id: CANVAS_ID, invite: { type: "string" } }, required: ["id", "invite"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args) {
      await signedIn();
      await server(api.revokeInvite(idArg(args.id), idArg(args.invite, "invite")));
      return { revoked: args.invite };
    },
  },
  {
    name: "canvas_member_remove",
    description: "Remove someone from a canvas I own (personId from canvas_members). Only when asked.",
    inputSchema: { type: "object", properties: { id: CANVAS_ID, personId: { type: "string" } }, required: ["id", "personId"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args) {
      await signedIn();
      await server(api.removeMember(idArg(args.id), idArg(args.personId, "personId")));
      return { removed: args.personId };
    },
  },
  {
    name: "canvas_share_link",
    description:
      "A canvas's share links (the Share panel's Copy link): action create makes an editor link and returns its url (anyone signed in with it can join; the token is only in this answer); revoke {link} turns one off; revoke_all turns them all off.",
    inputSchema: {
      type: "object",
      properties: {
        id: CANVAS_ID,
        action: { type: "string", enum: ["create", "revoke", "revoke_all"] },
        link: { type: "string", description: "revoke: the link's id (canvas_members)." },
      },
      required: ["id", "action"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args) {
      await signedIn();
      const id = idArg(args.id);
      if (args.action === "create") {
        const l = await server(api.createLink(id));
        return { link: l.id, url: l.app_url, role: l.role };
      }
      if (args.action === "revoke") {
        await server(api.revokeLink(id, idArg(args.link, "link")));
        return { revoked: args.link };
      }
      if (args.action === "revoke_all") {
        await server(api.revokeAllLinks(id));
        return { revoked: "all" };
      }
      throw new Error("action is create, revoke or revoke_all");
    },
  },
  {
    name: "canvas_join",
    description:
      "Join a canvas from a share link (omegastar://canvas/join/<token>, <server>/c/join/<token>, or the bare token) and open it. preview: true only says what it is (name, owner, whether I'm already a member) without joining.",
    inputSchema: {
      type: "object",
      properties: { link: { type: "string", description: "The share link or its token." }, preview: { type: "boolean" }, space: SPACE },
      required: ["link"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const raw = typeof args.link === "string" ? args.link.trim() : "";
      const token = /([A-Za-z0-9_-]{43})\/?(?:[?#].*)?$/.exec(raw)?.[1];
      if (!token) throw new Error("link must be a canvas share link or its 43-character token");
      if (args.preview === true) return server(api.preview(token));
      const c = await server(api.join(token));
      return { canvas: c.id, name: c.name, role: c.role, ...(await openCanvasTab(ctx, c.id, { space: args.space, title: c.name })) };
    },
  },
  {
    name: "canvas_invite_respond",
    description: "Accept (and open) or decline an invitation waiting for me (invite id from canvas_list's invitations).",
    inputSchema: {
      type: "object",
      properties: { invite: { type: "string" }, accept: { type: "boolean" }, space: SPACE },
      required: ["invite", "accept"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const invite = idArg(args.invite, "invite");
      if (args.accept !== true) {
        await server(api.declineInvite(invite));
        return { declined: invite };
      }
      const c = await server(api.acceptInvite(invite));
      return { canvas: c.id, name: c.name, ...(await openCanvasTab(ctx, c.id, { space: args.space, title: c.name })) };
    },
  },
  {
    name: "canvas_people",
    description: "People to share with (the Share panel's search): everyone who has signed in to Omegastar, with name, title, department. Returns personId for canvas_invite.",
    inputSchema: { type: "object", properties: { q: { type: "string", description: "A name or email (may be empty for the first page)." } }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await signedIn();
      const p = await server(api.people(typeof args.q === "string" ? args.q : ""));
      return { people: p.items.map((x) => ({ personId: x.person_id, email: x.email, name: x.name, title: x.title, department: x.department })) };
    },
  },
  {
    name: "canvas_mentions",
    description: "Where someone @mentioned me in a canvas chat (the canvas bell): {unread, mentions: [{id, canvas, from, excerpt, at, read}]}. unread: false includes read ones.",
    inputSchema: { type: "object", properties: { unread: { type: "boolean", description: "Only unread (default true)." } }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await signedIn();
      const m = await server(api.mentions(args.unread !== false));
      return {
        unread: m.unread,
        mentions: m.items.map((x) => ({ id: x.id, canvas: x.canvas.id, canvasName: x.canvas.name, from: x.from.email, excerpt: x.excerpt, at: x.created_at, read: !!x.read_at })),
      };
    },
  },
  {
    name: "canvas_mentions_read",
    description: "Mark mentions read: ids (from canvas_mentions), or every mention in one canvas.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } }, canvas: { type: "string", description: "A canvas id: all its mentions." } },
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args) {
      await signedIn();
      const ids = Array.isArray(args.ids) ? args.ids.filter((x): x is string => typeof x === "string") : [];
      if (!ids.length && typeof args.canvas !== "string") throw new Error("give ids or canvas");
      return server(api.markRead(ids.length ? { ids } : { canvas_id: args.canvas as string }));
    },
  },
  {
    name: "canvas_upload",
    description:
      "Upload a board that lives only on this device to Omegastar (Upload to Omegastar): makes a canvas with its shapes and opens it; the local copy is kept and marked once the server has every shape. key: from canvas_list's onThisDevice.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string", description: "The local board (canvas/<id>)." }, name: { type: "string", description: "The new canvas's name." }, space: SPACE },
      required: ["key"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      await signedIn();
      const key = idArg(args.key, "key");
      const name = typeof args.name === "string" && args.name.trim() ? args.name : "Canvas";
      const c = await server(startMigration(api, store, key, name));
      return { canvas: c.id, name: c.name, ...(await openCanvasTab(ctx, c.id, { space: args.space, title: c.name })) };
    },
  },
];
