// Renders the page against a fake host: no server, no Omega Star, just the SDK contract.
import { describe, expect, it, vi } from "vitest";
import { createFakeHost, renderWithHost } from "@exowatt/omegastar-sdk/testing";
import Page, { API } from "./Page";

const props = {
  params: {},
  setParams: () => {},
  setTitle: () => {},
  open: () => {},
  visible: true,
  space: { id: "procurement", title: "Procurement" },
  node: { id: "main", title: "Purchase requests" },
};

describe("Page", () => {
  it("lists the notes from the config API", async () => {
    const host = createFakeHost({
      actor: { personId: "0190f1a0-0000-7000-8000-000000000001", email: "ana@exowatt.com", name: "Ana", roles: [], admin: false },
      apis: { [API]: { notes: [{ id: "0190f1a0-0000-7000-8000-0000000000aa", created_at: "2026-10-30T12:00:00Z", title: "First note" }] } },
    });
    const { container, unmount } = renderWithHost(<Page {...props} />, host);
    await vi.waitFor(() => expect(container.textContent).toContain("First note"));
    expect(container.textContent).toContain("Purchase requests");
    unmount();
  });
});
