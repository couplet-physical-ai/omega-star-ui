import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { buildExtensions } from "./extensions";

// jsdom has no ClipboardEvent; ProseMirror's pasteText builds one.
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {
  clipboardData = null;
};
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));
const make = () => {
  const e = new Editor({ element: document.createElement("div"), extensions: buildExtensions(), content: "<p></p>" });
  editors.push(e);
  return e;
};
const type = (e: Editor, text: string) => {
  for (const ch of text) e.view.dispatch(e.state.tr.insertText(ch));
};
const links = (e: Editor) => {
  const out: string[] = [];
  e.state.doc.descendants((n) => {
    const l = n.marks.find((m) => m.type.name === "link");
    if (n.isText && l) out.push(`${n.text}→${l.attrs.href}`);
  });
  return out;
};

describe("link mark (own autolink, Tuesday's explicit-scheme rule)", () => {
  it("links a typed http(s) URL on the following space, keeping sentence punctuation out", () => {
    const e = make();
    type(e, "see https://example.com/a. ");
    expect(links(e)).toEqual(["https://example.com/a→https://example.com/a"]);
  });
  it("links inside () or [] but never a bare domain or a javascript: URL", () => {
    const e = make();
    type(e, "(https://x.example/y) example.com javascript:alert(1) ");
    expect(links(e)).toEqual(["https://x.example/y→https://x.example/y"]);
  });
  it("does not link inside inline code", () => {
    const e = make();
    e.commands.setMark("code");
    type(e, "https://example.com/c ");
    expect(links(e)).toEqual([]);
  });
  it("pasting one URL over a selection links the selection", () => {
    const e = make();
    type(e, "the docs");
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 5, 9)));
    e.view.pasteText("https://docs.example.com/x");
    expect(links(e)).toEqual(["docs→https://docs.example.com/x"]);
  });
  it("parses only allowed hrefs from HTML", () => {
    const e = make();
    e.commands.setContent('<p><a href="https://ok.example/">ok</a> <a href="javascript:alert(1)">bad</a></p>');
    expect(links(e)).toEqual(["ok→https://ok.example/"]);
  });
});
