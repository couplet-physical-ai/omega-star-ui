// DocStatic must paint the same DOM as the live editor, so the takeover causes no layout shift.
import "../testing/setup";
import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { DocStatic } from "../DocStatic";
import DocEditorImpl from "../impl/DocEditorImpl";
import { pmSchema } from "../../schema/pm";
import every from "../../schema/fixtures/every-node.json";
import type { DocServices } from "../types";

vi.mock("mermaid", () => ({
  default: { initialize: () => {}, render: async () => ({ svg: "<svg data-test=\"diagram\"></svg>" }) },
}));

const services = {
  resolvePage: async () => ({ title: "Docs launch plan", space: "ENG", icon: null }),
  fileUrl: () => "https://files.example/x.png",
} as unknown as DocServices;

const styleKey = (css: string) =>
  css
    .split(";")
    .map((d) => d.trim().replace(/\s*:\s*/, ": "))
    .filter(Boolean)
    .sort()
    .join("; ");

/** Same element tree with attributes sorted, styles canonical, and editor-only attributes removed. */
function canonical(el: Element): string {
  const attrs = [...el.attributes]
    .map((a) => [a.name, a.name === "style" ? styleKey(a.value) : a.value] as const)
    .filter(([k, v]) => !(k === "style" && !v))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => ` ${k}="${v}"`)
    .join("");
  const kids = [...el.childNodes].map((c) => (c.nodeType === 3 ? c.textContent : c.nodeType === 1 ? canonical(c as Element) : "")).join("");
  return `<${el.tagName.toLowerCase()}${attrs}>${kids}</${el.tagName.toLowerCase()}>`;
}

/** Editor-only attributes that do not affect layout. */
function normalize(html: string): string {
  const box = document.createElement("div");
  box.innerHTML = html;
  // Code colour spans arrive when the grammar loads (live: a decoration; inline, no box change): compare the text.
  for (const span of box.querySelectorAll('span[class^="hljs-"]')) span.replaceWith(...span.childNodes);
  box.normalize();
  for (const el of box.querySelectorAll("*")) {
    el.removeAttribute("contenteditable");
    el.removeAttribute("draggable");
    el.removeAttribute("spellcheck");
    el.removeAttribute("aria-hidden");
    el.removeAttribute("readonly");
    el.removeAttribute("placeholder");
    el.classList.remove("ProseMirror-selectednode", "is-editor-empty", "has-focus");
    if (el.getAttribute("class") === "") el.removeAttribute("class");
    if (el instanceof HTMLInputElement) el.removeAttribute("checked");
  }
  return canonical(box);
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise((r) => setTimeout(r, 0)));
};

describe("DocStatic ↔ live editor DOM parity", () => {
  it("paints the every-node fixture identically", async () => {
    await import("../views/katex");
    await import("../views/mermaid");
    const s = render(<DocStatic doc={every} width="narrow" services={services} />);
    await flush();
    const staticHtml = normalize(s.container.querySelector(".ProseMirror")!.innerHTML);
    s.unmount();

    const ydoc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(pmSchema(), every, ydoc.getXmlFragment("default"));
    const awareness = new Awareness(ydoc);
    const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };
    const l = render(
      <DocEditorImpl ydoc={ydoc} awareness={awareness} pageId="p" readOnly={false} visible synced user={user} width="narrow" services={services} toolbarEl={null} onMounted={() => {}} />,
    );
    await flush();
    const liveHtml = normalize(l.container.querySelector(".ProseMirror")!.innerHTML);
    l.unmount();
    expect(staticHtml).toBe(liveHtml);
  });
});
