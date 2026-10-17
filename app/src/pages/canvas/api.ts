// The Omegastar canvas REST API (server src/canvas/*, /api/v1/canvases…), through Rust
// (omega/connect.ts → omegastar_request) so the sign-in's key stays in the keychain.

import { request, type Method } from "../../omega/connect";
import { errorText } from "../../ui/human";

export interface UserRef {
  id: string;
  email: string;
  display_name: string;
}

export interface CanvasInfo {
  id: string;
  name: string;
  kind: "personal" | "shared";
  /** The caller's role. */
  role: "owner" | "editor";
  owner: UserRef;
  member_count: number;
  created_at: string;
  updated_at: string;
  /** https://<server>/c/<id>: opens the canvas in Omega Star. */
  app_url: string;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface Member {
  user_id: string;
  email: string;
  display_name: string;
  role: "owner" | "editor";
  added_at: string;
}

export interface Invite {
  id: string;
  canvas_id: string;
  canvas_name: string;
  email: string;
  status: "pending" | "accepted" | "declined" | "revoked";
  invited_by: UserRef | null;
  invitee: UserRef | null;
  created_at: string;
  nudged_at: string | null;
}

export interface InviteSent extends Invite {
  /** True when an invite that was already pending got re-sent as a reminder. */
  nudged: boolean;
}

export interface ShareLink {
  id: string;
  role: string;
  created_by: string | null;
  created_at: string;
  uses: number;
}

/** A new share link: `token` and `app_url` come only in this answer. */
export interface CreatedLink {
  id: string;
  token: string;
  canvas_id: string;
  role: string;
  created_at: string;
  app_url: string;
}

export interface LinkPreview {
  canvas_id: string;
  name: string;
  owner: { id: string; display_name: string };
  role: string;
  /** The caller is already a member. */
  member: boolean;
  app_url: string;
}

/** Someone who has signed in to Omegastar, with Bingo's name, title, department and photo. */
export interface Person {
  person_id: string;
  email: string;
  name: string;
  title: string | null;
  department: string | null;
  photo_url: string | null;
  last_sso_at: string;
}

export interface Mention {
  id: string;
  canvas: { id: string; name: string };
  from: UserRef;
  message_id: string;
  excerpt: string;
  created_at: string;
  read_at: string | null;
}

export interface MentionList extends Page<Mention> {
  unread: number;
}

/** One call: resolves with the answer's JSON body, rejects with a ConnectError. */
export type Transport = (method: Method, path: string, body?: unknown) => Promise<unknown>;

export const omegastarTransport: Transport = async (method, path, body) => (await request("omegastar", method, path, body)).body;

const BASE = "/api/v1/canvases";
const seg = (s: string) => encodeURIComponent(s);

/** `?a=1&b=2` from the set values, or "". */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${seg(k)}=${seg(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function canvasApi(t: Transport = omegastarTransport) {
  const get = <T>(path: string) => t("GET", path) as Promise<T>;
  const send = <T>(method: Method, path: string, body?: unknown) => t(method, path, body) as Promise<T>;
  const one = (id: string) => `${BASE}/${seg(id)}`;
  return {
    list: (cursor?: string | null, limit = 50) => get<Page<CanvasInfo>>(`${BASE}${qs({ limit, cursor })}`),
    create: (name: string) => send<CanvasInfo>("POST", BASE, { name }),
    get: (id: string) => get<CanvasInfo>(one(id)),
    rename: (id: string, name: string) => send<CanvasInfo>("PATCH", one(id), { name }),
    remove: (id: string) => send<{ ok: boolean }>("DELETE", one(id)),
    /** Shapes, agents and the latest chat in the agent read format. */
    read: (id: string) => get<unknown>(`${one(id)}/read`),
    members: (id: string, cursor?: string | null) => get<Page<Member>>(`${one(id)}/members${qs({ limit: 200, cursor })}`),
    removeMember: (id: string, personId: string) => send<{ ok: boolean }>("DELETE", `${one(id)}/members/${seg(personId)}`),
    invites: (id: string) => get<Page<Invite>>(`${one(id)}/invites${qs({ limit: 200 })}`),
    invite: (id: string, who: { person_id: string } | { email: string }) => send<InviteSent>("POST", `${one(id)}/invites`, who),
    revokeInvite: (id: string, inviteId: string) => send<unknown>("DELETE", `${one(id)}/invites/${seg(inviteId)}`),
    myInvites: () => get<Page<Invite>>(`${BASE}/invites${qs({ limit: 50 })}`),
    acceptInvite: (inviteId: string) => send<CanvasInfo>("POST", `${BASE}/invites/${seg(inviteId)}/accept`),
    declineInvite: (inviteId: string) => send<{ ok: boolean }>("POST", `${BASE}/invites/${seg(inviteId)}/decline`),
    links: (id: string) => get<Page<ShareLink>>(`${one(id)}/links${qs({ limit: 50 })}`),
    createLink: (id: string) => send<CreatedLink>("POST", `${one(id)}/links`, { role: "editor" }),
    revokeLink: (id: string, linkId: string) => send<unknown>("DELETE", `${one(id)}/links/${seg(linkId)}`),
    revokeAllLinks: (id: string) => send<unknown>("DELETE", `${one(id)}/links`),
    preview: (token: string) => get<LinkPreview>(`${BASE}/links/${seg(token)}`),
    join: (token: string) => send<CanvasInfo>("POST", `${BASE}/links/${seg(token)}/join`),
    people: (q: string, cursor?: string | null) => get<Page<Person>>(`${BASE}/people${qs({ q: q.trim(), limit: 20, cursor })}`),
    mentions: (unread = true) => get<MentionList>(`${BASE}/mentions${qs({ unread: unread ? 1 : undefined, limit: 50 })}`),
    markRead: (by: { ids: string[] } | { canvas_id: string }) => send<{ ok: boolean; updated: number }>("POST", `${BASE}/mentions/read`, by),
    mention: (id: string, b: { message_id: string; user_ids: string[]; excerpt: string }) =>
      send<{ notified: string[]; skipped: string[] }>("POST", `${one(id)}/mentions`, b),
  };
}

export type CanvasApi = ReturnType<typeof canvasApi>;

/** Every page of a list, up to `max` items. */
export async function all<T>(page: (cursor: string | null) => Promise<Page<T>>, max = 1000): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const p: Page<T> = await page(cursor);
    out.push(...p.items);
    cursor = p.next_cursor;
  } while (cursor && out.length < max);
  return out;
}

/** The canvases split the way the list shows them: mine (I own them) and shared with me. */
export function splitCanvases(items: CanvasInfo[]): { mine: CanvasInfo[]; shared: CanvasInfo[] } {
  return { mine: items.filter((c) => c.role === "owner"), shared: items.filter((c) => c.role !== "owner") };
}

/** A failed call in words: a headline, what to do, and the raw answer for Details. */
export interface CanvasProblem {
  title: string;
  line: string;
  details: string;
  /** What the problem calls for: try again, sign in, or nothing to do here. */
  action: "retry" | "sign-in" | null;
}

/**
 * What a failed canvas call says to a person. Never the server's `hint` (it is written for agents:
 * "Resolve the identifier with GET /api/v1/resolve?q= first"); the raw message goes in `details`.
 * `what` names the thing ("This canvas", "This link").
 */
export function canvasError(e: unknown, what = "This canvas"): CanvasProblem {
  const err = (e && typeof e === "object" ? e : { message: String(e ?? "") }) as { status?: number; code?: string; message?: string };
  const status = Number(err.status) || 0;
  const code = String(err.code ?? "").toLowerCase();
  const msg = String(err.message ?? "");
  const details = [status || "", code && code !== "error" ? code : "", msg].filter(Boolean).join(" · ");
  const say = (title: string, line: string, action: CanvasProblem["action"] = null): CanvasProblem => ({ title, line, details, action });
  if (code === "canvas_sso_required" || status === 401) return say("Sign in to Omega Star to open shared canvases.", "Use your Exowatt account.", "sign-in");
  if (code === "canvas_owner_only") return say("Only the canvas's owner can do that.", "Ask them to do it for you.");
  if (code === "canvas_agent_scope") return say("Agents can only read and draw on canvases.", "Do this yourself in Omega Star.");
  if (code === "invitee_not_signed_in") return say("They haven't signed in to Omega Star yet.", "Ask them to sign in once, then invite them again.");
  if (code === "link_not_found") return say("This link doesn't work any more.", "It was turned off or copied wrong. Ask someone on the canvas for a new link.");
  if (code === "rate_limited" || status === 429) return say("Too many at once.", "Wait a few seconds, then try again.", "retry");
  if (status === 404 || code === "not_found") return say(`${what} was deleted, or you were removed from it.`, "Ask its owner to invite you again.");
  if (status === 403) return say(`You don't have access to ${what.charAt(0).toLowerCase()}${what.slice(1)}.`, "Ask its owner to invite you.");
  if (status === 400 || status === 422) return say("That didn't work.", msg ? `${msg.charAt(0).toUpperCase()}${msg.slice(1)}.`.replace(/\.\.$/, ".") : "Check it and try again.");
  const w = errorText(e);
  // Our own refusals ("That board is empty: there is nothing to move.") are already sentences.
  if (w.kind === "unknown" && !status && e instanceof Error && /^[A-Z].*[.!?]$/.test(msg)) return say(msg, "");
  return say(w.title, w.fix, w.action === "retry" || w.action === "wait" ? "retry" : w.action === "sign-in" ? "sign-in" : null);
}

/** What a failed call says to a person, in one line (toasts, inline errors). Never the agent hint. */
export function failure(e: unknown, what?: string): string {
  const p = canvasError(e, what);
  return `${p.title} ${p.line}`.trim();
}

/** What a failed call says to an agent (page tools): the server's message, then its hint. */
export function agentFailure(e: unknown): string {
  const o = (e && typeof e === "object" ? e : {}) as { message?: unknown; hint?: unknown };
  const msg = typeof o.message === "string" && o.message ? o.message : e instanceof Error ? e.message : String(e);
  const hint = typeof o.hint === "string" && o.hint.trim() ? o.hint.trim() : "";
  return hint ? `${msg.replace(/\.$/, "")}. ${hint}` : msg;
}
