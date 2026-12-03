import { describe, expect, it } from "vitest";
import { createDemoDocsServer } from "./docsSeed";

const content = (text: string) => ({ type: "doc", content: [{ type: "paragraph", attrs: { blockId: "editdemo01", textAlign: null, indent: 0 }, content: [{ type: "text", text }] }] });

describe("demo Folio seed", () => {
  it("serves a seeded workspace locally and accepts temporary page edits", async () => {
    const server = createDemoDocsServer();
    const me = await server.request<{ person: { name: string; email: string } }>("GET", "/me");
    const spaces = await server.request<{ items: { key: string }[] }>("GET", "/spaces");
    const pages = [...server.pages.values()];
    const checklist = pages.find((page) => page.meta.title === "P3 site commissioning checklist");
    expect(me.person).toMatchObject({ name: "Demo Reviewer", email: "demo@exowatt.com" });
    expect(spaces.items.map((space) => space.key)).toContain("P3");
    expect(pages.map((page) => page.meta.title)).toEqual(expect.arrayContaining([
      "P3 thermal battery · pilot specification", "Field review · Marfa sample", "P3 site commissioning checklist",
    ]));
    expect(checklist).toBeDefined();
    await server.request("PUT", `/pages/${checklist!.meta.id}/content`, { base_rev: 1, content: content("Local edit") });
    const updated = await server.request<{ content: { content: { text: string }[] } }>("GET", `/pages/${checklist!.meta.id}`);
    expect(JSON.stringify(updated.content)).toContain("Local edit");
    expect(server.calls.every((call) => !call.startsWith("FETCH "))).toBe(true);
  });
});
