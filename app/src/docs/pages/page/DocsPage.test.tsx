// docs.page put together: the action row, rail, comments, share and a link's thread, against the fake server.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeDocsServer } from "../../data/fake";
import { setDocsTransport } from "../../data/store";
import { viewProps } from "../home/viewTesting";
import { installCommentRoutes, seedComment } from "./comments/fakeComments";
import { installPageRoutes } from "./rail/fakePage";
import { resetRailState } from "./rail";
import { installShareRoutes } from "../../shell/share/fakeShare";
import DocsPage from "./DocsPage";

let s: FakeDocsServer;
let pageId: string;

beforeEach(() => {
  resetRailState();
  s = new FakeDocsServer();
  installPageRoutes(s);
  installCommentRoutes(s);
  installShareRoutes(s);
  s.addSpace("ENG", "Engineering", "edit");
  pageId = s.addPage("ENG", "Pump spec").id;
  setDocsTransport(s);
});
afterEach(() => {
  cleanup();
  setDocsTransport(null);
});

const show = (params: Record<string, string>) => render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId, ...params })} />);

describe("docs.page", () => {
  it("shows the title with the action row, opens Share, and toggles the rail", async () => {
    show({});
    expect(((await screen.findByLabelText("Page title")) as HTMLTextAreaElement).value).toBe("Pump spec");
    fireEvent.click(screen.getByRole("button", { name: /^Share/ }));
    const dialog = await screen.findByRole("dialog", { name: /Share Pump spec/ });
    expect(dialog).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: /close/i })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^Comments/ }));
    expect(await screen.findByRole("complementary")).toBeTruthy();
  });

  it("a link naming a comment thread opens the rail on Comments with that thread", async () => {
    const c = seedComment(s, pageId, { text: "Is 40 bar right?" });
    show({ t: c.thread_id ?? c.id });
    expect(await screen.findByText("Is 40 bar right?")).toBeTruthy();
    await act(async () => {});
    expect(screen.getByRole("complementary")).toBeTruthy();
  });
});
