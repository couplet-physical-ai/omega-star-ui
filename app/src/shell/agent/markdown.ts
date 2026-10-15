// The model's markdown, drawn: headings, lists, bold, `code`, code blocks, quotes, tables, links.
// Two guards, so nothing the model (or a page it read) writes can run in the window:
//   1. marked's `html` renderer escapes raw HTML, so `<script>` arrives as text;
//   2. the produced HTML is walked against an allowlist of tags and attributes; anything else is
//      unwrapped to its text, links keep only http(s)/mailto targets, and images become links.
// Only the sanitized result is ever put into the DOM.

import { Marked } from "marked";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html(token) {
      return escapeHtml(token.text);
    },
  },
});

const TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "del", "s", "code", "pre", "ul", "ol", "li", "blockquote",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr", "a", "table", "thead", "tbody", "tr", "th", "td", "span", "input",
]);
const ATTRS: Record<string, string[]> = {
  a: ["href", "title"],
  ol: ["start"],
  th: ["align"],
  td: ["align"],
  input: ["type", "checked", "disabled"], // GFM task lists
};
const SAFE_HREF = /^(https?:|mailto:)/i;

function clean(node: Node, doc: Document) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) continue;
    if (child.nodeType !== Node.ELEMENT_NODE) {
      child.remove();
      continue;
    }
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "img") {
      // No remote images in the transcript: say what it was and link to it.
      const src = el.getAttribute("src") ?? "";
      const label = el.getAttribute("alt") || "image";
      if (SAFE_HREF.test(src)) {
        const a = doc.createElement("a");
        a.setAttribute("href", src);
        a.textContent = label;
        el.replaceWith(a);
      } else el.replaceWith(doc.createTextNode(label));
      continue;
    }
    if (!TAGS.has(tag) || (tag === "input" && el.getAttribute("type") !== "checkbox")) {
      // Unknown element: keep its words, drop the element.
      clean(el, doc);
      el.replaceWith(...el.childNodes);
      continue;
    }
    const allowed = ATTRS[tag] ?? [];
    for (const attr of [...el.attributes]) {
      if (!allowed.includes(attr.name)) el.removeAttribute(attr.name);
    }
    if (tag === "a") {
      const href = el.getAttribute("href") ?? "";
      if (!SAFE_HREF.test(href)) el.removeAttribute("href");
      else {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    }
    if (tag === "input") el.setAttribute("disabled", "");
    clean(el, doc);
  }
}

/** Allowlist sanitizer over HTML (exported for tests). */
export function sanitize(html: string): string {
  const doc = document.implementation.createHTMLDocument("");
  const box = doc.createElement("div");
  box.innerHTML = html; // an inert document: nothing here loads or runs
  clean(box, doc);
  return box.innerHTML;
}

/** Markdown → sanitized HTML. */
export function renderMarkdown(text: string): string {
  return sanitize(md.parse(text ?? "", { async: false }) as string);
}
