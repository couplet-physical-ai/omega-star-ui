// Two people on one computer (threads/docs-app-storage.md): who Docs thinks the person is, online and offline, and
// what it lets go of when another person signs in or the computer signs out.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personKey, personOf, setDocsOwner, setDocsWho } from "../../shell/docsHost";
import { checkDocsOwner, docsOwnerSeen, resetDocsOwner, watchDocsOwner } from "./person";
import { FakeDocsServer } from "./fake";
import { acquireLiveDoc, liveDocCount } from "./liveDoc";
import { cache, setDocsTransport } from "./store";
import { lastDocsSpace, rememberDocsSpace } from "../shell/nav";
import { loadExpanded, saveExpanded } from "../shell/sidebar/tree/expanded";
import { act, renderHook } from "@testing-library/react";
import { useMe } from "./hooks";
import { paths } from "./client";

vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: class {
    whenSynced = Promise.resolve();
    clearData = () => Promise.resolve();
    destroy = () => Promise.resolve();
  },
  clearDocument: () => Promise.resolve(),
}));

const status = (signedIn: boolean, online: boolean, personId: string | null = "p-alice") => ({ signedIn, online, account: signedIn ? { personId } : null });

describe("who the person is", () => {
  it("the platform's answer; offline, the desktop app and the web build fall back to the account they keep", () => {
    for (const desktop of [true, false]) {
      expect(personOf("p-bob", status(true, true), desktop)).toBe("p-bob");
      expect(personOf("p-bob", status(true, false), desktop)).toBe("p-bob");
      // Online and /platform/me not in yet (or failing): nobody, never a guess.
      expect(personOf(null, status(true, true), desktop)).toBeNull();
      expect(personOf(null, status(false, false), desktop)).toBeNull();
      expect(personOf(null, status(true, false, null), desktop)).toBeNull();
    }
    expect(personOf(undefined, status(true, false), true)).toBe("p-alice");
    // A browser that keeps no account (dev:web): a /me that failed means nobody.
    expect(personOf(undefined, status(true, false), false)).toBeNull();
    // Signed out (the session ended) is nobody even with a kept account.
    expect(personOf(undefined, status(false, false), true)).toBeNull();
  });
});

describe("another person, or a sign-out", () => {
  let who: string | null = null;
  let s: FakeDocsServer;
  beforeEach(() => {
    resetDocsOwner();
    localStorage.clear();
    who = null;
    setDocsOwner(() => who);
    s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    setDocsTransport(s);
  });
  afterEach(() => {
    resetDocsOwner();
    setDocsTransport(null);
  });

  it("a person becoming known keeps what Docs holds; another person or a sign-out drops caches and live docs", () => {
    who = "p-alice";
    cache.set("/pages/x", { title: "Alice's page" });
    checkDocsOwner();
    expect(docsOwnerSeen()).toBe("p-alice");
    expect(cache.peek("/pages/x")).toBeTruthy();
    // A blip (the platform's /me failing for a moment) changes nothing.
    who = null;
    checkDocsOwner();
    expect(docsOwnerSeen()).toBe("p-alice");
    expect(cache.peek("/pages/x")).toBeTruthy();

    const page = s.addPage("ENG", "Doc").id;
    const l = acquireLiveDoc(page, { connect: s.socket, readOnly: false, owner: "p-alice" });
    expect(liveDocCount()).toBe(1);
    who = "p-bob";
    checkDocsOwner();
    expect(docsOwnerSeen()).toBe("p-bob");
    expect(cache.peek("/pages/x")).toBeUndefined();
    expect(liveDocCount()).toBe(0);
    expect(l.doc.isDestroyed).toBe(true);

    cache.set("/pages/y", { title: "Bob's page" });
    checkDocsOwner(true);
    expect(docsOwnerSeen()).toBeNull();
    expect(cache.peek("/pages/y")).toBeUndefined();
  });

  it("Docs watches the shell's answer: signed in then out drops what it held; not known yet changes nothing", () => {
    let signedIn: boolean | null = null;
    let fire = () => {};
    resetDocsOwner();
    setDocsWho({ person: () => who, signedIn: () => signedIn, watch: (fn) => ((fire = fn), () => (fire = () => {})) });
    localStorage.setItem("omega-star.docs.last.v1", JSON.stringify({ kind: "docs.page", params: { ds: "OPS" } }));
    watchDocsOwner();
    expect(localStorage.getItem("omega-star.docs.last.v1")).toBeNull();
    who = "p-alice";
    signedIn = true;
    fire();
    expect(docsOwnerSeen()).toBe("p-alice");
    cache.set("/pages/x", { title: "Alice's page" });
    signedIn = null;
    fire();
    expect(cache.peek("/pages/x")).toBeTruthy();
    signedIn = false;
    fire();
    expect(docsOwnerSeen()).toBeNull();
    expect(cache.peek("/pages/x")).toBeUndefined();
  });

  it("the last space and the open tree rows are per person; nothing is kept while nobody is known", () => {
    localStorage.setItem("omega-star.docs.space.v1", "HR");
    localStorage.setItem("omega-star.docs.tree-open.v1.ENG", JSON.stringify(["shared"]));
    who = "p-alice";
    expect(personKey("k.")).toBe("k.p-alice");
    rememberDocsSpace("HR");
    saveExpanded("ENG", new Set(["a1"]));
    expect(localStorage.getItem("omega-star.docs.space.v1")).toBeNull();
    expect(localStorage.getItem("omega-star.docs.tree-open.v1.ENG")).toBeNull();
    who = "p-bob";
    expect(lastDocsSpace()).toBeNull();
    expect([...loadExpanded("ENG")]).toEqual([]);
    who = null;
    expect(personKey("k.")).toBeNull();
    rememberDocsSpace("OPS");
    saveExpanded("ENG", new Set(["n1"]));
    expect(lastDocsSpace()).toBeNull();
    who = "p-alice";
    expect(lastDocsSpace()).toBe("HR");
    expect([...loadExpanded("ENG")]).toEqual(["a1"]);
    expect(Object.keys(localStorage).sort()).toEqual(["omega-star.docs.space.v2.p-alice", "omega-star.docs.tree-open.v2.p-alice.ENG"]);
  });

  it("an offline start learns the person late: the per-person disk cache is read then", () => {
    const hydrate = vi.spyOn(cache, "hydrate");
    renderHook(() => useMe());
    expect(hydrate).not.toHaveBeenCalled();
    who = "p-alice";
    act(() => checkDocsOwner());
    expect(hydrate).toHaveBeenCalledWith(paths.me());
    hydrate.mockRestore();
  });
});
