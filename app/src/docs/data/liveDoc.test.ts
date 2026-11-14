// The page's disk copy goes when the room says the edits in it can't be kept (CONTRACT §6): a cold open below edit,
// a level dropping to view/comment, 4403/4404. Edits the room never took live for this tab only.

import * as Y from "yjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocsServer } from "./fake";
import { acquireLiveDoc, dropLiveDoc, liveDocCount, releaseAllLiveDocs } from "./liveDoc";

const idb = vi.hoisted(() => ({ opened: [] as string[], cleared: [] as string[], deleted: [] as string[], disk: new Map<string, Uint8Array[]>() }));
// A disk that keeps what it is given per name and loads it into the doc on open, as y-indexeddb does.
vi.mock("y-indexeddb", async () => {
  const Yjs = await import("yjs");
  return {
  IndexeddbPersistence: class {
    whenSynced = Promise.resolve();
    constructor(readonly name: string, doc?: Y.Doc) {
      idb.opened.push(name);
      for (const u of idb.disk.get(name) ?? []) Yjs.applyUpdate(doc!, u, this);
      doc?.on("update", this._storeUpdate);
    }
    _storeUpdate = (u: Uint8Array, origin: unknown) => {
      if (origin !== this) idb.disk.set(this.name, [...(idb.disk.get(this.name) ?? []), u]);
    };
    clearData() {
      idb.cleared.push(this.name);
      return Promise.resolve();
    }
    destroy() {
      return Promise.resolve();
    }
  },
  clearDocument: (name: string) => (idb.deleted.push(name), Promise.resolve()),
  };
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the page's disk copy", () => {
  let s: FakeDocsServer;
  let pageId: string;
  beforeEach(() => {
    vi.stubGlobal("indexedDB", {});
    idb.opened.length = idb.cleared.length = idb.deleted.length = 0;
    idb.disk.clear();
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

  it("two people on one computer: a doc started for one is never handed to the next, nor one started before /me", async () => {
    const a = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "alice" });
    await flush();
    s.dropWrites = 1;
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText("alice's words the room dropped")]);
    a.doc.getXmlFragment("default").push([p]);
    await flush();
    a.release();
    // Bob signs in on the same computer and opens the page within the release grace: a doc of his own.
    const b = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "bob" });
    await flush();
    await flush();
    expect(b.doc).not.toBe(a.doc);
    expect(b.doc.getXmlFragment("default").toString()).not.toContain("alice's words");
    expect(idb.opened).toEqual([`omega-docs:alice:${pageId}`, `omega-docs:bob:${pageId}`]);
    b.release();

    // Opened before the person was known (no disk copy), then known: the person's own copy is loaded.
    releaseAllLiveDocs();
    idb.opened.length = 0;
    const anon = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "anonymous", noLocal: true });
    anon.release();
    const known = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "alice" });
    await flush();
    await flush();
    expect(known.doc).not.toBe(anon.doc);
    expect(idb.opened).toEqual([`omega-docs:alice:${pageId}`]);
    expect(known.doc.getXmlFragment("default").toString()).toContain("alice's words the room dropped");
  });

  it("a tab closed with an edit the room dropped: the disk has it, and the page's next open sends it", async () => {
    const a = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    await flush();
    s.dropWrites = 1;
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText("typed just before closing")]);
    a.doc.getXmlFragment("default").push([p]);
    await flush();
    const room = () => s.docOf(pageId)!.getXmlFragment("default").toString();
    expect(room()).not.toContain("typed just before closing");
    // The tab goes: no release, no flush, nothing more on the wire.
    a.provider.destroy();
    releaseAllLiveDocs();
    await flush();
    const b = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me" });
    await flush();
    await flush();
    expect(b.doc.getXmlFragment("default").toString()).toContain("typed just before closing");
    expect(room()).toContain("typed just before closing");
  });
});

describe("a refused update (1008)", () => {
  it("drops the disk copy: a later open never sends the refused part again", async () => {
    vi.stubGlobal("indexedDB", {});
    idb.cleared.length = 0;
    const s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    const pageId = s.addPage("ENG", "Doc").id;
    const l = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "alice" });
    await flush();
    s.dropWrites = 1;
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText("refused words")]);
    l.doc.getXmlFragment("default").push([p]);
    await flush();
    s.kick(pageId, 1008, "room_update_unsupported");
    await flush();
    expect(l.provider.current).toMatchObject({ refused: "room_update_unsupported", readOnly: true });
    expect(idb.cleared).toContain(`omega-docs:alice:${pageId}`);
    releaseAllLiveDocs();
    vi.unstubAllGlobals();
  });
});
