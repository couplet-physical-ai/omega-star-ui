// The page's disk copy goes when the room says the edits in it can't be kept (CONTRACT §6): a cold open below edit,
// a level dropping to view/comment, 4403/4404. Edits the room never took live for this tab only.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocsServer } from "./fake";
import { acquireLiveDoc, dropLiveDoc, liveDocCount, releaseAllLiveDocs } from "./liveDoc";

const idb = vi.hoisted(() => ({ opened: [] as string[], cleared: [] as string[], deleted: [] as string[] }));
vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: class {
    whenSynced = Promise.resolve();
    constructor(readonly name: string) {
      idb.opened.push(name);
    }
    clearData() {
      idb.cleared.push(this.name);
      return Promise.resolve();
    }
    destroy() {
      return Promise.resolve();
    }
  },
  clearDocument: (name: string) => (idb.deleted.push(name), Promise.resolve()),
}));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the page's disk copy", () => {
  let s: FakeDocsServer;
  let pageId: string;
  beforeEach(() => {
    vi.stubGlobal("indexedDB", {});
    idb.opened.length = idb.cleared.length = idb.deleted.length = 0;
    s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    pageId = s.addPage("ENG", "Doc").id;
  });
  afterEach(() => {
    releaseAllLiveDocs();
    vi.unstubAllGlobals();
  });

  it("a cold open below edit never loads it and deletes it: the page starts from the room's state", () => {
    acquireLiveDoc(pageId, { connect: s.socket, readOnly: true, owner: "me" });
    expect(idb.opened).toEqual([]);
    expect(idb.deleted).toEqual([`omega-docs:me:${pageId}`]);
  });

  it("is kept at edit level and dropped once the room shuts with 4403", async () => {
    acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    await flush();
    expect(idb.opened).toEqual([`omega-docs:me:${pageId}`]);
    expect(idb.cleared).toEqual([]);
    s.kick(pageId, 4403);
    expect(idb.cleared).toEqual([`omega-docs:me:${pageId}`]);
  });

  it("is dropped when the level falls to view while open", async () => {
    const l = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    await flush();
    l.provider.setReadOnly(true);
    expect(idb.cleared).toEqual([`omega-docs:me:${pageId}`]);
  });

  it("dropLiveDoc lets the doc go now, whoever holds it; a later release doesn't touch a newer one", async () => {
    const a = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    await flush();
    dropLiveDoc(pageId);
    expect(a.doc.isDestroyed).toBe(true);
    expect(liveDocCount()).toBe(0);
    const b = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    a.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(b.doc.isDestroyed).toBe(false);
    expect(liveDocCount()).toBe(1);
  });
});
