// Runs tests/fixtures/ops/*.json against ops.ts. crates/omega-core/tests/parity.rs runs the
// same files against the Rust ops, so the browser fallback and the desktop app can't drift.
// The fixture format (refs like "$0", "@space.pinned.1", "@space.bookmarks.0"; "$absent") is
// described at the top of parity.rs.

import { describe, expect, it } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, CLOSED_LIMIT, initialSession, migrate } from "./ops";
import type { Catalog, Op, Session, Space } from "./types";

const catalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  pinnedSites: spacesJson.pinnedSites as Catalog["pinnedSites"],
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
  initial: "catalog";
  expectInitial?: unknown;
  steps: Step[];
}

const fixtures = import.meta.glob("../../../tests/fixtures/ops/*.json", { eager: true, import: "default" }) as Record<
  string,
  Fixture
>;

const ABSENT = "$absent";
type J = unknown;
const isObj = (v: J): v is Record<string, J> => typeof v === "object" && v !== null && !Array.isArray(v);

function resolver(made: Map<string, string>, initial: Session) {
  const str = (s: string): string => {
    if (s === ABSENT) return s;
    if (s.startsWith("$")) {
      const v = made.get(s.slice(1));
      if (v === undefined) throw new Error(`unknown ref ${s}`);
      return v;
    }
    if (s.startsWith("@")) {
      const parts = s.slice(1).split(".");
      const index = Number(parts.pop());
      const list = parts.pop() as "pinned" | "tabs" | "bookmarks";
      const sp = initial.spaces.find((x) => x.id === parts.join("."));
      const id = list === "bookmarks" ? sp?.bookmarks[index]?.id : sp?.[list][index];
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
  const bookmarks = new Set<string>();
  for (const sp of s.spaces)
    for (const b of sp.bookmarks) {
      if (bookmarks.has(b.id)) out.push(`bookmark ${b.id} appears twice`);
      bookmarks.add(b.id);
    }
  for (const [k, t] of Object.entries(s.tabsById)) if (t.bookmark && !bookmarks.has(t.bookmark)) out.push(`tab ${k} is from a bookmark ${t.bookmark} that is gone`);
  return out;
}

function run(fx: Fixture): void {
  expect(fx.initial).toBe("catalog");
  let session = initialSession(catalog);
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
    if (step.op === "bookmark_add") {
      const old = new Set(session.spaces.flatMap((x) => x.bookmarks.map((b) => b.id)));
      const id = next.spaces.flatMap((x) => x.bookmarks.map((b) => b.id)).find((b) => !old.has(b));
      if (id) made.set(String(i), id);
    } else {
      const id = Object.keys(next.tabsById).find((k) => !(k in session.tabsById));
      if (id) made.set(String(i), id);
    }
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
  it("a stored session is reconciled with the catalog on load (migrate)", () => {
    // Before bookmarks and the R&D space: no `bookmarks` keys, no rnd, plus a space someone made
    // back when that was possible, with a tab in it.
    const fresh = initialSession(catalog);
    const raw = structuredClone(fresh) as Session;
    for (const id of fresh.spaces.find((x) => x.id === "rnd")!.pinned) delete raw.tabsById[id];
    raw.spaces = raw.spaces.filter((x) => x.id !== "rnd").map((x) => {
      const { bookmarks: _b, ...rest } = x;
      void _b;
      return { ...rest, name: `My ${x.id}`, ...(x.id === "manufacturing" ? { custom: ["name" as const] } : {}) } as Space;
    });
    const lab = { ...structuredClone(raw.spaces[0]), id: "s-lab", name: "Lab", pinned: [], tabs: [] as string[], activeTab: null };
    const t = structuredClone(Object.values(raw.tabsById)[0]);
    t.id = "t-lab";
    raw.tabsById["t-lab"] = t;
    lab.tabs = ["t-lab"];
    raw.spaces.push(lab as Space);
    raw.activeSpace = "s-lab";
    const s = migrate(catalog, raw);
    expect(s.spaces.map((x) => x.id)).toEqual(catalog.spaces.map((x) => x.id));
    expect(s.spaces[0].name).toBe("Procurement & Inventory"); // a name not marked as the person's follows the catalog
    expect(s.spaces[1].name).toBe("My manufacturing"); // theirs stays
    expect(s.spaces[0].tabs).toEqual(["t-lab"]); // the lost space's tab lives on in the first space
    expect(s.activeSpace).toBe("procurement");
    const rnd = s.spaces.find((x) => x.id === "rnd")!;
    expect(rnd.name).toBe("R&D");
    expect(rnd.pinned).toHaveLength(1 + catalog.pinnedSites.length);
    expect(rnd.bookmarks.length).toBeGreaterThan(4);
    expect(s.spaces[0].bookmarks.length).toBeGreaterThan(4); // seeded
    expect(problems(s)).toEqual([]);
    // A second pass changes nothing.
    expect(JSON.stringify(migrate(catalog, s))).toBe(JSON.stringify(s));
  });

  it("session_sweep archives today's tabs by lastSeen, never pinned or what's on screen", () => {
    let s = initialSession(catalog);
    const sp = s.spaces[0].id;
    s = apply(catalog, s, "tab_open", { page: { kind: "canvas" }, space: sp });
    const old = s.spaces[0].activeTab!;
    s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url: "https://example.com/" } }, space: sp });
    const newer = s.spaces[0].activeTab!;
    // The tab in front is exempt whatever its age, so point the front at a pinned page first.
    s = apply(catalog, s, "tab_select", { id: s.spaces[0].pinned[0] });
    s.tabsById[old].lastSeen = "2026-10-01T00:00:00.000Z";
    s.tabsById[newer].lastSeen = "2026-10-14T00:00:00.000Z";
    const a = apply(catalog, s, "session_sweep", { maxAgeHours: 24, now: "2026-10-15T12:00:00.000Z" });
    expect(a.spaces[0].tabs).toEqual([]);
    expect(a.closed.map((c) => c.tab.id)).toEqual([newer, old]); // newest first in the reopen list
    const b = apply(catalog, s, "session_sweep", { maxAgeHours: 48, now: "2026-10-15T12:00:00.000Z" });
    expect(b.spaces[0].tabs).toEqual([newer]);
    expect(apply(catalog, s, "session_sweep", { maxAgeHours: 0, now: "2026-10-15T12:00:00.000Z" }).spaces[0].tabs).toHaveLength(2);
    expect(a.spaces[0].pinned).toEqual(s.spaces[0].pinned);
  });

  it("keeps at most 25 closed tabs", () => {
    let s = initialSession(catalog);
    for (let i = 0; i < 30; i++) {
      s = apply(catalog, s, "tab_open", { page: { kind: "canvas" } });
      s = apply(catalog, s, "tab_close", { id: s.spaces[0].activeTab! });
    }
    expect(s.closed.length).toBe(CLOSED_LIMIT);
  });
});
