import { describe, expect, it } from "vitest";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { createDemoDocsServer } from "./docsSeed";

type SeedNode = { type: string; attrs?: { level?: number }; text?: string; content?: SeedNode[] };
const nodeText = (node: SeedNode): string => node.text ?? node.content?.map(nodeText).join("") ?? "";
const pageBlocks = (page: { doc: { getXmlFragment(name: string): Y.XmlFragment } }) =>
  (yXmlFragmentToProsemirrorJSON(page.doc.getXmlFragment("default")) as unknown as { content: SeedNode[] }).content;
const content = (text: string) => ({ type: "doc", content: [{ type: "paragraph", attrs: { blockId: "editdemo01", textAlign: null, indent: 0 }, content: [{ type: "text", text }] }] });

describe("demo Folio seed", () => {
  it("keeps titles in page chrome and splits specification metadata into separate paragraphs", () => {
    const server = createDemoDocsServer();
    const pages = [...server.pages.values()];

    for (const page of pages) {
      const headings = pageBlocks(page).filter((node) => node.type === "heading" && node.attrs?.level === 1);
      expect(headings, page.meta.title).toEqual([]);
    }

    const specification = pages.find((page) => page.meta.title === "P3 thermal battery · pilot specification");
    expect(specification).toBeDefined();
    const metadata = pageBlocks(specification!)
      .filter((node) => node.type === "paragraph")
      .map(nodeText)
      .filter((text) => /^(Unit family|Build site|Traceability|Field locations):/.test(text));
    expect(metadata).toEqual([
      "Unit family: P3 pilot",
      "Build site: Austin line 1",
      "Traceability: serialized assemblies and supplier lots",
      "Field locations: Marfa and Alpine sample sites",
    ]);
  });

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
