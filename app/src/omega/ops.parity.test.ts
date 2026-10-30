// Runs tests/fixtures/ops/*.json against ops.ts. crates/omega-core/tests/parity.rs runs the
// same files against the Rust ops, so the browser fallback and the desktop app can't drift.
// The fixture format (refs like "$0", "@space.tabs.1"; "$absent", "$any"; an `initial` that is "catalog" or a
// stored session; an optional `catalog` in place of the built-in one) is described at the top of parity.rs.

import { describe, expect, it } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, CLOSED_LIMIT, initialSession, migrate, normalize, RECORD_TAB_LIMIT } from "./ops";
import type { Catalog, Op, Session, Space } from "./types";

const builtin: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  global: spacesJson.global as Catalog["global"],
  retiredPinnedSites: spacesJson.retiredPinnedSites as string[],
};

interface Step {
  op: string;
  args?: unknown;
  expect?: unknown;
  error?: boolean;
}
interface Fixture {
  description?: string;
  initial: "catalog" | Session;
  /** The catalog the fixture runs against (an effective catalog, CONTRACT §6.2); the built-in one when absent. */
  catalog?: Catalog;
  expectInitial?: unknown;
  steps: Step[];
}

const fixtures = import.meta.glob("../../../tests/fixtures/ops/*.json", { eager: true, import: "default" }) as Record<
  string,
  Fixture
>;

const ABSENT = "$absent";
const ANY = "$any";
type J = unknown;
const isObj = (v: J): v is Record<string, J> => typeof v === "object" && v !== null && !Array.isArray(v);

function resolver(made: Map<string, string>, initial: Session) {
  const str = (s: string): string => {
    if (s === ABSENT || s === ANY) return s;
    if (s.startsWith("$")) {
      const v = made.get(s.slice(1));
      if (v === undefined) throw new Error(`unknown ref ${s}`);
      return v;
    }
    if (s.startsWith("@")) {
      const parts = s.slice(1).split(".");
      const index = Number(parts.pop());
      const list = parts.pop() as "pinned" | "tabs";
      const sp = initial.spaces.find((x) => x.id === parts.join("."));
      const id = sp?.[list][index];
      if (!id) throw new Error(`no ${s}`);
      return id;
    }
    return s;
  };
  const any = (v: J): J => {
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map(any);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [str(k), any(x)]));
    return v;
  };
  return any;
}

function match(e: J, a: J, path: string): string | null {
  if (e === ANY) return null;
  if (isObj(e) && (isObj(a) || Array.isArray(a))) {
    for (const [k, ev] of Object.entries(e)) {
      let p: string, av: J, present: boolean;
      if (Array.isArray(a)) {
        p = `${path}[id=${k}]`;
        av = a.find((x) => isObj(x) && x.id === k);
        present = av !== undefined;
      } else {
        p = `${path}.${k}`;
        present = Object.hasOwn(a, k);
        av = a[k];
      }
      if (ev === ABSENT) {
        if (present) return `${p}: expected absent`;
        continue;
      }
      if (!present) return `${p}: missing`;
      const r = match(ev, av, p);
      if (r) return r;
    }
    return null;
  }
  if (Array.isArray(e) && Array.isArray(a)) {
    if (e.length !== a.length) return `${path}: expected ${e.length} items, got ${a.length} (${JSON.stringify(a)})`;
    for (let i = 0; i < e.length; i++) {
      const r = match(e[i], a[i], `${path}[${i}]`);
      if (r) return r;
    }
    return null;
  }
  return JSON.stringify(e) === JSON.stringify(a) ? null : `${path}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`;
}

/** The invariants crates/omega-core/src/validate.rs checks. */
function problems(s: Session): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (s.spaces.length === 0) out.push("no spaces");
  for (const sp of s.spaces) {
    const mine = new Set([...sp.pinned, ...sp.tabs]);
    for (const id of [...sp.pinned, ...sp.tabs]) {
      if (seen.has(id)) out.push(`tab ${id} is listed twice`);
      seen.add(id);
      if (!s.tabsById[id]) out.push(`tab ${id} in space ${sp.id} is not in tabsById`);
    }
    if (sp.activeTab !== null && !mine.has(sp.activeTab)) out.push(`space ${sp.id} activeTab is not one of its tabs`);
    if (sp.split && (sp.split.left === sp.split.right || !mine.has(sp.split.left) || !mine.has(sp.split.right)))
      out.push(`space ${sp.id} has an invalid split`);
  }
  for (const [k, t] of Object.entries(s.tabsById)) {
    if (!seen.has(k)) out.push(`tab ${k} is in no space`);
    if (t.id !== k) out.push(`tabsById key ${k} holds tab ${t.id}`);
  }
  if (!s.spaces.some((x) => x.id === s.activeSpace)) out.push(`activeSpace ${s.activeSpace} is not a space`);
  if (s.closed.length > CLOSED_LIMIT) out.push("too many closed tabs");
  return out;
}

function run(fx: Fixture): void {
  const catalog = fx.catalog ?? builtin;
  // A stored session is read as Rust's serde reads it (legacy keys dropped), not reconciled yet.
  let session = fx.initial === "catalog" ? initialSession(catalog) : normalize(fx.initial);
  const made = new Map<string, string>();
  const resolve = resolver(made, structuredClone(session));
  if (fx.expectInitial !== undefined) expect(match(resolve(fx.expectInitial), session, "initial")).toBeNull();
  fx.steps.forEach((step, i) => {
    const at = `step ${i} (${step.op})`;
    const args = resolve(step.args ?? {});
    const before = JSON.stringify(session);
    if (step.error) {
      expect(() => apply(catalog, session, step.op as Op, args as never), `${at}: expected an error`).toThrow();
      expect(JSON.stringify(session), `${at}: an error must not change the session`).toBe(before);
      return;
    }
    const next = apply(catalog, session, step.op as Op, args as never);
    expect(JSON.stringify(session), `${at}: the input session must not change`).toBe(before);
    const id = Object.keys(next.tabsById).find((k) => !(k in session.tabsById));
    if (id) made.set(String(i), id);
    expect(problems(next), `${at}: invariants`).toEqual([]);
    if (step.expect !== undefined) expect(match(resolve(step.expect), next, at)).toBeNull();
    session = next;
  });
}

describe("ops parity fixtures (tests/fixtures/ops)", () => {
  const names = Object.keys(fixtures).sort();
  it("has at least 8 fixtures", () => expect(names.length).toBeGreaterThanOrEqual(8));
  for (const name of names) it(name.split("/").pop()!, () => run(fixtures[name]));
});

describe("ops extras", () => {
  const catalog = builtin;
  const kinds = (s: Session, sp: Space) => sp.tabs.map((id) => s.tabsById[id].page.kind);

  it("a fresh session shows each space's Dashboard, nothing pinned, no bookmarks", () => {
    const s = initialSession(catalog);
    expect(s.spaces.map((x) => x.id)).toEqual(["procurement", "manufacturing", "deployment", "operations", "rnd", "dodo"]);
    for (const sp of s.spaces) {
      expect(kinds(s, sp)).toEqual(["space.home"]);
      expect(sp.activeTab).toBe(sp.tabs[0]);
      expect(sp.pinned).toEqual([]);
      expect(sp).not.toHaveProperty("bookmarks");
    }
  });

  it("a stored session from the browser-like build is reconciled on load (migrate): pins folded, seeded sites and bookmarks dropped", () => {
    const fresh = initialSession(catalog);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the old build's shape, on purpose
    const raw = structuredClone(fresh) as any;
    // No rnd yet; every space's Dashboard pinned; Slack seeded into procurement; bookmarks everywhere;
    // a tab opened from a bookmark; the top-tabs layout; a space someone made back when that was possible.
    for (const id of fresh.spaces.find((x) => x.id === "rnd")!.tabs) delete raw.tabsById[id];
    raw.spaces = raw.spaces.filter((x: Space) => x.id !== "rnd").map((x: Space) => ({
      ...x, name: `My ${x.id}`, pinned: x.tabs, tabs: [],
      bookmarks: [{ id: `b-${x.id}`, title: "Gate", page: { kind: "web", params: { url: "https://gate.apps.exowatt.com/" } } }],
      ...(x.id === "manufacturing" ? { custom: ["name" as const] } : {}),
    }));
    const tab = (id: string, kind: string, url?: string) => ({
      id, title: id, parent: null, createdAt: "2026-10-01T00:00:00.000Z", lastSeen: "2026-10-01T00:00:00.000Z",
      page: { kind, params: url ? { url } : {} }, bookmark: "b-procurement",
    });
    raw.tabsById["t-slack"] = tab("t-slack", "web", catalog.retiredPinnedSites[0]);
    raw.tabsById["t-mine"] = tab("t-mine", "inventory.sheet");
    raw.spaces[0].pinned.push("t-slack", "t-mine");
    raw.tabsById["t-lab"] = tab("t-lab", "canvas");
    raw.spaces.push({ ...structuredClone(raw.spaces[0]), id: "s-lab", name: "Lab", pinned: [], tabs: ["t-lab"], activeTab: null });
    raw.closed = [{ tab: tab("t-gone", "canvas") as never, space: "procurement", pinned: true, index: 0 }];
    raw.activeSpace = "s-lab";
    raw.layout = "row";
    const s = migrate(catalog, raw);
    expect(s.spaces.map((x) => x.id)).toEqual(catalog.spaces.map((x) => x.id));
    expect(s.spaces[0].name).toBe("Procurement"); // a name not marked as the person's follows the catalog
    expect(s.spaces[1].name).toBe("My manufacturing"); // theirs stays
    // The Dashboard and the person's own pin are tabs now, in order; the seeded site is gone; the
    // lost space's Canvas, a nav page of Simulations, lives on there (it had none).
    expect(kinds(s, s.spaces[0])).toEqual(["space.home", "inventory.sheet"]);
    expect(kinds(s, s.spaces.find((x) => x.id === "dodo")!)).toEqual(["space.home", "canvas"]);
    expect(s.tabsById["t-slack"]).toBeUndefined();
    expect(s.spaces.every((x) => x.pinned.length === 0)).toBe(true);
    expect(s.closed[0].pinned).toBe(false);
    expect(s.layout).toBe("column");
    expect(s.activeSpace).toBe("procurement");
    expect(kinds(s, s.spaces.find((x) => x.id === "rnd")!)).toEqual(["space.home"]);
    expect(JSON.stringify(s)).not.toContain("bookmark");
    expect(problems(s)).toEqual([]);
    // A second pass changes nothing.
    expect(JSON.stringify(migrate(catalog, s))).toBe(JSON.stringify(s));
  });

  it("session_sweep archives record tabs by lastSeen, never a nav page or what's on screen", () => {
    let s = initialSession(catalog);
    const sp = s.spaces[0].id;
    const dashboard = s.spaces[0].tabs[0];
    s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: { type: "lot", id: "L1" } }, space: sp });
    const old = s.spaces[0].activeTab!;
    s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url: "https://example.com/" } }, space: sp });
    const newer = s.spaces[0].activeTab!;
    s = apply(catalog, s, "tab_open", { page: { kind: "inventory.sheet" }, space: sp });
    const inventory = s.spaces[0].activeTab!;
    // The tab in front is exempt whatever its age, so look at another space; the Dashboard and
    // Inventory, as old as the lot, stay all the same: they're nav pages.
    s = apply(catalog, s, "tab_select", { id: dashboard });
    s = apply(catalog, s, "space_select", { id: "manufacturing" });
    for (const id of [dashboard, old, inventory]) s.tabsById[id].lastSeen = "2026-10-01T00:00:00.000Z";
    s.tabsById[newer].lastSeen = "2026-10-14T00:00:00.000Z";
    const a = apply(catalog, s, "session_sweep", { maxAgeHours: 24, now: "2026-10-15T12:00:00.000Z" });
    expect(a.spaces[0].tabs).toEqual([dashboard, inventory]);
    expect(a.closed.map((c) => c.tab.id)).toEqual([newer, old]); // newest first in the reopen list
    const b = apply(catalog, s, "session_sweep", { maxAgeHours: 48, now: "2026-10-15T12:00:00.000Z" });
    expect(b.spaces[0].tabs).toEqual([dashboard, newer, inventory]);
  });

  it(`keeps at most ${RECORD_TAB_LIMIT} record tabs per space; nav pages don't count`, () => {
    let s = initialSession(catalog);
    for (let i = 0; i < RECORD_TAB_LIMIT + 3; i++) s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: { type: "lot", id: `c${i}` } } });
    s = apply(catalog, s, "tab_open", { page: { kind: "procurement.orders" } });
    const sp = s.spaces[0];
    expect(kinds(s, sp).filter((k) => k === "os.entity")).toHaveLength(RECORD_TAB_LIMIT);
    expect(kinds(s, sp)[0]).toBe("space.home");
    expect(sp.tabs.map((id) => s.tabsById[id].page.params?.id).filter(Boolean)).toEqual(["c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"]);
    expect(s.closed.map((c) => c.tab.page.params?.id)).toEqual(["c2", "c1", "c0"]);
    // Other spaces are untouched.
    expect(s.spaces[1].tabs).toHaveLength(1);
  });

  it("a nav page has one tab, where its nav lists it: opened again (from anywhere, with params) it is shown, never added to Recent", () => {
    let s = initialSession(catalog);
    const deployment = () => s.spaces.find((x) => x.id === "deployment")!;
    s = apply(catalog, s, "tab_open", { page: { kind: "deploy.timeline" }, space: "procurement" });
    expect(s.activeSpace).toBe("deployment");
    const timeline = deployment().activeTab!;
    expect(kinds(s, deployment())).toEqual(["space.home", "deploy.timeline"]);
    expect(s.tabsById[timeline].parent).toBeNull();
    s = apply(catalog, s, "space_select", { id: "procurement" });
    const from = s.spaces[0].tabs[0];
    for (const params of [undefined, { stage: "install" }, { site: "S1" }] as (Record<string, string> | undefined)[]) {
      s = apply(catalog, s, "tab_open", { page: { kind: "deploy.timeline", params }, space: "procurement", parent: from });
      expect(kinds(s, deployment())).toEqual(["space.home", "deploy.timeline"]);
      expect(deployment().activeTab).toBe(timeline);
      expect(s.activeSpace).toBe("deployment");
    }
    // Each open with params showed exactly that view (the last: the site, the stage gone).
    expect(s.tabsById[timeline].page.params).toEqual({ site: "S1" });
    expect(kinds(s, s.spaces[0])).toEqual(["space.home"]); // nothing landed in Procurement's Recent
    // Home / Activity are global: one per space, in the space asked for.
    s = apply(catalog, s, "tab_open", { page: { kind: "changewatch" }, space: "procurement" });
    s = apply(catalog, s, "tab_open", { page: { kind: "changewatch" }, space: "procurement" });
    expect(kinds(s, s.spaces[0])).toEqual(["space.home", "changewatch"]);
    // Closing a nav page and reopening it while it's open again shows that one tab.
    const close = s.spaces[0].activeTab!;
    s = apply(catalog, s, "tab_close", { id: close });
    s = apply(catalog, s, "tab_open", { page: { kind: "changewatch" }, space: "procurement" });
    s = apply(catalog, s, "tab_reopen", {});
    expect(kinds(s, s.spaces[0])).toEqual(["space.home", "changewatch"]);
    expect(problems(s)).toEqual([]);
  });

  it("keeps at most 25 closed tabs", () => {
    let s = initialSession(catalog);
    for (let i = 0; i < 30; i++) {
      s = apply(catalog, s, "tab_open", { page: { kind: "deploy.unit", params: { serial: `P3-${i}` } } });
      s = apply(catalog, s, "tab_close", { id: s.spaces[0].activeTab! });
    }
    expect(s.closed.length).toBe(CLOSED_LIMIT);
  });
});
