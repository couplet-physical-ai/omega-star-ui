// The account menu's sign-out on the web with Docs in use (overseer ruling, Nov 14): the dialog says how many pages
// have unsent changes; a sign-out then removes only the person's confirmed copies; a check that fails or takes past
// 2 s says so plainly and removes nothing. The desktop asks nothing of Docs.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import { setDocsOwner } from "../docsHost";
import { DOCS_UNCHECKED, docsForget, docsLeaving } from "../docsLeave";
import { listCopy, markSaved, toB64, writeKept } from "../../docs/data/keptRecord";
import { useSignOut } from "./SignOut";

const log: string[] = [];
function stubIdb() {
  vi.stubGlobal("indexedDB", {
    deleteDatabase(name: string) {
      const req: { onsuccess?: () => void } = {};
      queueMicrotask(() => (log.push(`delete ${name}`), req.onsuccess?.()));
      return req;
    },
    open: () => {
      throw new Error("no kv here");
    },
  });
}
function Harness() {
  const { ask, dialog } = useSignOut();
  return (
    <>
      <button type="button" onClick={ask}>Account sign out</button>
      {dialog}
    </>
  );
}
const SV = toB64(Y.encodeStateVector(new Y.Doc()));

beforeEach(() => {
  log.length = 0;
  localStorage.clear();
  mirror.dispose();
  const fake = fakeData({ status: signedInStatus() });
  const out = fake.signOut.bind(fake);
  fake.signOut = async () => (log.push("signed out"), out());
  setDataBackend(fake);
  stubIdb();
  setDocsOwner(() => "alice");
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  setDocsOwner(() => null);
  vi.unstubAllGlobals();
});

describe("signing out of the web app with Docs copies on this computer", () => {
  it("says how many pages have unsent changes; Sign out removes only confirmed copies, then signs out", async () => {
    writeKept("alice", "A", { sv: SV });
    writeKept("alice", "B", { sv: SV });
    listCopy("alice", "A");
    listCopy("alice", "C");
    markSaved("alice", "C");
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Account sign out" }));
    const ask = screen.getByRole("alertdialog", { name: "Sign out?" });
    expect(await within(ask).findByText(/^2 pages in Docs have changes that aren't saved yet\. Cancel to stay signed in and send them\./)).toBeTruthy();
    await act(async () => fireEvent.click(within(ask).getByRole("button", { name: "Sign out" })));
    await vi.waitFor(() => expect(log).toContain("signed out"));
    expect(log).toEqual(["delete omega-docs:alice:C", "signed out"]);
  });

  it("Cancel keeps everything and stays signed in", async () => {
    listCopy("alice", "C");
    markSaved("alice", "C");
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Account sign out" }));
    const ask = screen.getByRole("alertdialog", { name: "Sign out?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(log).toEqual([]);
  });

  it("the check fails to load, or takes past 2 s: nothing is removed", async () => {
    listCopy("alice", "C");
    markSaved("alice", "C");
    const failed = docsLeaving(false, () => Promise.reject(new Error("chunk failed")));
    expect(await failed!.mod).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = docsLeaving(false, () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await slow!.mod).toBeNull();
    vi.useRealTimers();
    await docsForget(failed);
    await docsForget(slow);
    expect(log).toEqual([]);
    expect(DOCS_UNCHECKED).toMatch(/^Docs couldn't check for unsaved changes/);
  });

  it("the desktop, or nobody known: Docs isn't asked", () => {
    expect(docsLeaving(true)).toBeNull();
    setDocsOwner(() => null);
    expect(docsLeaving(false)).toBeNull();
  });
});
