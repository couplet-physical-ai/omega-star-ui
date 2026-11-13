// Golden static HTML of the every-node fixture: docs-model tests the server's to_html against this file.
// Regenerate after a deliberate DOM change: UPDATE_GOLDEN=1 npx vitest run src/docs/editor/static/golden.test.tsx
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DocStatic } from "../DocStatic";
import every from "../../schema/fixtures/every-node.json";

vi.mock("mermaid", () => ({ default: { initialize: () => {}, render: async () => ({ svg: "" }) } }));

const FILE = resolve(process.cwd(), "src/docs/schema/fixtures/every-node.static.html");
const toLocaleDate = Date.prototype.toLocaleDateString;
// Dates render in the viewer's locale; the golden pins en-US so it is the same on every machine.
const pinned = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, _l, o) {
  return toLocaleDate.call(this, "en-US", o);
});
afterAll(() => pinned.mockRestore());

describe("every-node.static.html", () => {
  it("is renderToStaticMarkup(<DocStatic>) of the every-node fixture (no services, narrow)", () => {
    const html = renderToStaticMarkup(<DocStatic doc={every} width="narrow" />);
    if (process.env.UPDATE_GOLDEN) writeFileSync(FILE, html);
    expect(html).toBe(readFileSync(FILE, "utf8"));
  });
});
