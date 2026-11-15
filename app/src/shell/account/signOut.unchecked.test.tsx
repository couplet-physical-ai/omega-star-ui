// The sign-out dialog when Docs' check can't load (a chunk that fails): it says so plainly, and removes nothing.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import { setDocsOwner } from "../docsHost";
import { DOCS_UNCHECKED } from "../docsLeave";
import { useSignOut } from "./SignOut";

vi.mock("../../docs/data/signOut", () => {
  throw new Error("chunk failed to load");
});

const log: string[] = [];
function Harness() {
  const { ask, dialog } = useSignOut();
  return (
    <>
      <button type="button" onClick={ask}>Account sign out</button>
      {dialog}
    </>
  );
}

beforeEach(() => {
  log.length = 0;
  mirror.dispose();
  const fake = fakeData({ status: signedInStatus() });
  fake.signOut = async () => void log.push("signed out");
  setDataBackend(fake);
  vi.stubGlobal("indexedDB", { deleteDatabase: (n: string) => (log.push(`delete ${n}`), {}) });
  localStorage.setItem("omega-docs-copies:alice", JSON.stringify(["C"]));
  localStorage.setItem("omega-docs-saved:alice:C", "1");
  setDocsOwner(() => "alice");
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  setDocsOwner(() => null);
  vi.unstubAllGlobals();
});

it("says Docs couldn't check, and a sign-out then removes nothing", async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Account sign out" }));
  const ask = screen.getByRole("alertdialog", { name: "Sign out?" });
  expect(await within(ask).findByText(DOCS_UNCHECKED)).toBeTruthy();
  await act(async () => fireEvent.click(within(ask).getByRole("button", { name: "Sign out" })));
  await vi.waitFor(() => expect(log).toContain("signed out"));
  expect(log).toEqual(["signed out"]);
  expect(localStorage.getItem("omega-docs-saved:alice:C")).toBe("1");
});
