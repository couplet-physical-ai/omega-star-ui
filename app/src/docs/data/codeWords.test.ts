import { describe, expect, it } from "vitest";
import { ConnectError } from "../../omega/connect";
import { codeWords, sayError } from "./codeWords";
import { whyNot } from "../shell/sidebar/tree/model";

const err = (code: string, status = 409, message = "server words") => new ConnectError({ status, code, message, hint: "" });

describe("refusal words", () => {
  it("known codes in our words, others the server's message; Object.prototype names are not codes", () => {
    expect(codeWords(err("docs_page_cut"))).toMatch(/^This page is larger than Docs can read whole/);
    expect(codeWords(err("docs_tree_too_deep", 422))).toMatch(/^That would put pages deeper than Docs allows/);
    expect(sayError(err("table_too_large", 422, "table has 20001 cells"), "fallback")).toBe("Tables can have up to 20,000 cells, so nothing was changed.");
    for (const code of ["constructor", "__proto__", "toString"]) expect(codeWords(err(code))).toBeNull();
    expect(sayError(err("docs_whatever"), "fallback")).toBe("server words");
    expect(whyNot(err("docs_tree_too_deep", 422))).toMatch(/^That would put pages deeper/);
    expect(whyNot(err("constructor", 500, "Boom"))).toBe("Boom");
  });
});
