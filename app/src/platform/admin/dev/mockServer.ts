// An in-memory `/api/v1/platform/*` for the admin portal's harness and tests, following CONTRACT §3 (slugs, ensure,
// directory, sync, history) and the overlay, grant, plugin and preview routes. Dev and tests only.
import { ConnectError, type Method } from "../../../omega/connect";
import { builtinBase, baseFile } from "../../layout/base";
import { resolve } from "../../layout/resolve";
import type { Layout, LayoutInputs, LayoutOp } from "../../layout/types";
import type { Overlay, OverlayPut, OverlayRevision, PlatformMe, PluginDetail, Role } from "../../types";
import { layersFor, pluginLayers, type Who } from "../visibility/model";
import type { AdminAudience, BingoStatus, DirectoryPerson, HistoryItem } from "../types";
import { DEPARTMENTS, overlay, sampleHistory, samplePeople, samplePlugins } from "./sample";

export interface Call {
  method: Method;
  path: string;
  body?: unknown;
}

export interface MockServer {
  calls: Call[];
  me: PlatformMe;
  people: DirectoryPerson[];
  entries: AdminAudience[];
  plugins: PluginDetail[];
  history: HistoryItem[];
  bingo: BingoStatus;
  /** A person's own Customize ops, by email: what `?as=` adds after the admin layers. */
  own: Record<string, LayoutOp[]>;
  handle(method: Method, path: string, body?: unknown): Promise<unknown>;
}

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const hex6 = (s: string) => {
  let h = 0x811c9dc5;
  for (const c of s.toLowerCase()) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0").slice(0, 6);
};
export const deptSlug = (name: string) => `dept-${slugOf(name)}`.slice(0, 64);
export const personSlug = (email: string) => `user-${slugOf(email.split("@")[0])}-${hex6(email)}`;

const fail = (status: number, code: string, message: string) => new ConnectError({ status, code, message, hint: "" });
const navAt = (space: string, page: string) => (space === "global" ? `global/nav:${page}` : `space:${space}/nav:${page}`);

export function meOf(p: DirectoryPerson): PlatformMe {
  const admin = p.super_admin || p.roles.includes("admin");
  return {
    person: { id: p.id, email: p.email, name: p.name }, roles: p.roles, admin, super_admin: p.super_admin,
    can: { edit_org_layout: admin, publish_api: admin || p.roles.includes("author"), publish_plugin: admin || p.roles.includes("author"), flight_everyone: admin, manage_grants: admin, admin_portal: p.super_admin },
  };
}

function seedEntries(people: DirectoryPerson[]): AdminAudience[] {
  const collin = people.find((p) => p.email === "crijock@exowatt.com")!;
  const mfg = "Manufacturing & Supply Chain";
  const org = overlay("org", "Everyone at Exowatt", { scope: "org", audience: { everyone: true, people: [], departments: [] }, priority: 0,
    ops: [{ op: "hide", target: navAt("rnd", "orb.studio") }, { op: "hide", target: "space:dodo" }], revision: 3, revisions: 3 });
  const dept = overlay(deptSlug(mfg), mfg, { audience: { everyone: false, people: [], departments: [mfg] }, ops: [{ op: "show", target: navAt("rnd", "orb.studio") }, { op: "hide", target: navAt("deployment", "deploy.connections") }], revision: 2, revisions: 2 });
  const person = overlay(personSlug(collin.email), collin.name, { audience: { everyone: false, people: [collin.email], departments: [] }, priority: 200, ops: [{ op: "hide", target: navAt("deployment", "deploy.timeline") }] });
  return [
    { kind: "everyone", key: "org", overlay: org },
    { kind: "department", key: mfg, overlay: dept },
    { kind: "person", key: collin.email, overlay: person },
  ];
}

export function mockServer(opts: { me?: string; empty?: boolean } = {}): MockServer {
  const people = samplePeople();
  const entries = opts.empty ? [{ kind: "everyone" as const, key: "org", overlay: overlay("org", "Everyone at Exowatt", { scope: "org", priority: 0, audience: { everyone: true, people: [], departments: [] } }) }] : seedEntries(people);
  const byKind = (k: string) => entries.find((e) => e.kind === k)?.overlay.id ?? "";
  const s: MockServer = {
    calls: [],
    me: meOf(people.find((p) => p.email === (opts.me ?? "farce@exowatt.com"))!),
    people,
    entries,
    plugins: samplePlugins(),
    history: opts.empty ? [] : sampleHistory({ org: byKind("everyone"), dept: byKind("department"), collin: byKind("person") }),
    bingo: { last_run_at: new Date(Date.now() - 42 * 60_000).toISOString(), fetched: people.length, changed: 0, error: null, synced_at_max: null },
    own: opts.empty ? {} : { "crijock@exowatt.com": [{ op: "hide", target: navAt("procurement", "procurement.orders") }] },
    handle: (method, path, body) => {
      s.calls.push({ method, path, body });
      return Promise.resolve().then(() => route(s, method, path, body));
    },
  };
  return s;
}

// ---------- routes ----------

type Handler = (s: MockServer, m: RegExpMatchArray, body: unknown, q: URLSearchParams) => unknown;
const ROUTES: [Method, RegExp, Handler][] = [
  ["GET", /^\/me$/, (s) => s.me],
  ["GET", /^\/layout$/, (s) => inputs(s)],
  ["GET", /^\/layout\/resolved$/, (s, _m, _b, q) => resolvedAs(s, q.get("as") ?? "")],
  ["GET", /^\/admin\/audiences$/, (s) => (guard(s), { audiences: s.entries })],
  ["PUT", /^\/admin\/audiences\/department\/(.+)$/, (s, m) => (guard(s), ensureDept(s, decodeURIComponent(m[1])))],
  ["PUT", /^\/admin\/audiences\/person\/(.+)$/, (s, m) => (guard(s), ensurePerson(s, decodeURIComponent(m[1])))],
  ["GET", /^\/admin\/directory$/, (s) => (guard(s), directory(s))],
  ["POST", /^\/admin\/directory\/sync$/, (s) => (guard(s), sync(s))],
  ["GET", /^\/admin\/history$/, (s, _m, _b, q) => (guard(s), { items: page(s.history, q) })],
  ["GET", /^\/overlays\/([^/]+)$/, (s, m) => overlayOf(s, decodeURIComponent(m[1])).overlay],
  ["PUT", /^\/overlays\/([^/]+)$/, (s, m, b) => putOverlay(s, decodeURIComponent(m[1]), b as OverlayPut)],
  ["POST", /^\/overlays\/([^/]+)\/ops$/, (s, m, b) => appendOps(s, decodeURIComponent(m[1]), (b as { ops: LayoutOp[] }).ops)],
  ["GET", /^\/overlays\/([^/]+)\/revisions$/, (s, m) => revisionsOf(s, decodeURIComponent(m[1]))],
  ["POST", /^\/overlays\/([^/]+)\/revert$/, (s, m, b) => revert(s, decodeURIComponent(m[1]), (b as { revision: number }).revision)],
  ["PUT", /^\/grants\/([^/]+)\/(admin|author)$/, (s, m) => grant(s, decodeURIComponent(m[1]), m[2] as Role, true)],
  ["DELETE", /^\/grants\/([^/]+)\/(admin|author)$/, (s, m) => grant(s, decodeURIComponent(m[1]), m[2] as Role, false)],
  ["GET", /^\/plugins$/, (s) => s.plugins],
  ["GET", /^\/plugins\/([^/]+)$/, (s, m) => pluginOf(s, decodeURIComponent(m[1]))],
  ["PATCH", /^\/plugins\/([^/]+)$/, (s, m, b) => Object.assign(pluginOf(s, decodeURIComponent(m[1])), b)],
];

function route(s: MockServer, method: Method, path: string, body: unknown): unknown {
  const [p, qs] = path.replace(/^\/api\/v1\/platform/, "").split("?");
  for (const [m, re, fn] of ROUTES) {
    const hit = m === method ? p.match(re) : null;
    if (hit) return structuredClone(fn(s, hit, body, new URLSearchParams(qs ?? "")));
  }
  throw fail(404, "not_found", `no mock for ${method} ${p}`);
}

function guard(s: MockServer) {
  if (!s.me.can.admin_portal) throw fail(403, "forbidden", "only super admins can use the admin portal");
}

function inputs(s: MockServer): LayoutInputs {
  const org = s.entries.find((e) => e.overlay.scope === "org")!.overlay;
  return { revision: `mock-${org.revision}`, base_version: baseFile.version, overlays: [{ slug: "org", scope: "org", revision: org.revision, ops: org.ops }], plugins: [] };
}

function resolvedAs(s: MockServer, email: string): Layout {
  const person = s.people.find((p) => p.email.toLowerCase() === email.toLowerCase());
  if (!person) throw fail(404, "not_found", `nobody is ${email}`);
  const who: Who = { kind: "person", person };
  const layers = layersFor(s.entries, who).map((o) => ({ overlay: o.slug, ops: o.ops }));
  const own = { overlay: `person-${person.id}`, ops: s.own[person.email] ?? [] };
  return resolve(builtinBase(), [...pluginLayers(s.plugins, who), ...layers, own]).layout;
}

function ensure(s: MockServer, e: AdminAudience): AdminAudience {
  const have = s.entries.find((x) => x.overlay.slug === e.overlay.slug);
  if (have) return have;
  s.entries.push(e);
  return e;
}

function ensureDept(s: MockServer, name: string): AdminAudience {
  if (!s.people.some((p) => p.active && p.department === name)) throw fail(404, "not_found", `no one is in ${name}`);
  const o = overlay(deptSlug(name), name, { audience: { everyone: false, people: [], departments: [name] }, revision: 0, revisions: 0 });
  return ensure(s, { kind: "department", key: name, overlay: o });
}

function ensurePerson(s: MockServer, email: string): AdminAudience {
  const p = s.people.find((x) => x.email.toLowerCase() === email.toLowerCase());
  if (!p) throw fail(404, "not_found", `nobody is ${email}`);
  const o = overlay(personSlug(p.email), p.name, { audience: { everyone: false, people: [p.email], departments: [] }, priority: 200, revision: 0, revisions: 0 });
  return ensure(s, { kind: "person", key: p.email, overlay: o });
}

function directory(s: MockServer) {
  const active = s.people.filter((p) => p.active);
  const departments = DEPARTMENTS.map((name) => ({ name, people: active.filter((p) => p.department === name).length })).filter((d) => d.people > 0);
  const teams = [...new Set(active.map((p) => p.team).filter((t): t is string => !!t))].map((name) => ({ name, department: active.find((p) => p.team === name)?.department ?? null, people: active.filter((p) => p.team === name).length }));
  return { people: s.people, departments: departments.sort((a, b) => a.name.localeCompare(b.name)), teams, bingo: s.bingo };
}

function sync(s: MockServer) {
  s.bingo = { ...s.bingo, last_run_at: new Date().toISOString(), fetched: s.people.length, changed: 2, error: null };
  return { fetched: s.people.length, changed: 2, bingo: s.bingo };
}

function page(items: HistoryItem[], q: URLSearchParams): HistoryItem[] {
  const before = q.get("before");
  const from = before ? items.filter((i) => i.seq < Number(before)) : items;
  return from.slice(0, Number(q.get("limit") ?? 50));
}

// ---------- overlays ----------

const revs = new WeakMap<Overlay, OverlayRevision[]>();

function overlayOf(s: MockServer, slug: string): AdminAudience {
  const e = s.entries.find((x) => x.overlay.slug === slug);
  if (!e) throw fail(404, "not_found", `no overlay ${slug}`);
  return e;
}

function write(s: MockServer, e: AdminAudience, next: Partial<Overlay>): Overlay {
  const kept = revs.get(e.overlay) ?? [];
  const o: Overlay = { ...e.overlay, ...next, revision: e.overlay.revision + 1, updated_at: new Date().toISOString(), revisions: kept.length + 1 };
  revs.set(o, [...kept, { revision: o.revision, ops: o.ops, actor_person_id: s.me.person.id, actor_agent_id: null, note: null, created_at: o.updated_at }]);
  e.overlay = o;
  return o;
}

/** What the server's PUT, POST …/ops and revert answer (`Written`): the overlay and the caller's inputs revision. */
const written = (overlay: Overlay) => ({ overlay, revision: `mock-${overlay.slug}-${overlay.revision}` });

function putOverlay(s: MockServer, slug: string, b: OverlayPut) {
  if (slug === "org" && !s.entries.some((e) => e.overlay.slug === "org")) s.entries.push({ kind: "everyone", key: "org", overlay: overlay("org", b.name, { scope: "org", revision: 0 }) });
  const e = overlayOf(s, slug);
  return written(write(s, e, { ops: b.ops, ...(b.locked === undefined ? {} : { locked: b.locked }), ...(b.audience ? { audience: b.audience } : {}) }));
}

function appendOps(s: MockServer, slug: string, ops: LayoutOp[]) {
  const e = overlayOf(s, slug);
  return written(write(s, e, { ops: [...e.overlay.ops, ...ops] }));
}

function revisionsOf(s: MockServer, slug: string): OverlayRevision[] {
  const o = overlayOf(s, slug).overlay;
  const kept = revs.get(o) ?? [];
  const seed = Array.from({ length: Math.max(0, o.revision - kept.length) }, (_, i): OverlayRevision => ({
    revision: i + 1, ops: o.ops.slice(0, i), actor_person_id: s.me.person.id, actor_agent_id: null, note: null, created_at: new Date(Date.parse(o.created_at) + i * 3_600_000).toISOString(),
  }));
  return [...seed, ...kept].reverse();
}

function revert(s: MockServer, slug: string, revision: number) {
  const r = revisionsOf(s, slug).find((x) => x.revision === revision);
  if (!r) throw fail(404, "not_found", `no revision ${revision}`);
  return written(write(s, overlayOf(s, slug), { ops: r.ops }));
}

// ---------- grants and plugins ----------

function grant(s: MockServer, email: string, role: Role, on: boolean) {
  const p = s.people.find((x) => x.email === email);
  if (!p) throw fail(404, "not_found", `nobody is ${email}`);
  p.roles = on ? [...new Set([...p.roles, role])] : p.roles.filter((r) => r !== role);
  p.admin = p.super_admin || p.roles.includes("admin");
  return on ? { person_id: p.id, email, role, granted_by: s.me.person.id, created_at: new Date().toISOString() } : null;
}

function pluginOf(s: MockServer, id: string): PluginDetail {
  const p = s.plugins.find((x) => x.id === id);
  if (!p) throw fail(404, "not_found", `no plugin ${id}`);
  return p;
}
