// Runs tests/fixtures/ops/*.json against ops.ts. crates/omega-core/tests/parity.rs runs the
// same files against the Rust ops, so the browser fallback and the desktop app can't drift.
// The fixture format (refs like "$0", "$0.home", "@space.pinned.1"; "$absent") is described
// at the top of parity.rs.

import { describe, expect, it } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, CLOSED_LIMIT, initialSession } from "./ops";
import type { Catalog, Op, Session } from "./types";

const catalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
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
    if (step.op === "space_create") {
      const sp = next.spaces.find((x) => !session.spaces.some((o) => o.id === x.id));
      if (!sp) throw new Error(`${at}: made no space`);
      made.set(String(i), sp.id);
      if (sp.pinned[0]) made.set(`${i}.home`, sp.pinned[0]);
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
  it("keeps at most 25 closed tabs", () => {
    let s = initialSession(catalog);
    for (let i = 0; i < 30; i++) {
      s = apply(catalog, s, "tab_open", { page: { kind: "canvas" } });
      s = apply(catalog, s, "tab_close", { id: s.spaces[0].activeTab! });
    }
    expect(s.closed.length).toBe(CLOSED_LIMIT);
  });
});
